#!/usr/bin/env node
/**
 * Zero-dependency bridge between Desktop RDM (SQLite Shared passphrase v2) and Devolutions CLI (`devo`).
 *
 * Subcommands:
 *   doctor   [--rdm-dir <dir>] [--json]
 *   sync     [--rdm-dir <dir>] [--force] [--switch-workspace] [--no-devo] [--json]
 *   list     [--rdm-dir <dir>] [--search <q>] [--group <g>] [--probe] [--no-sync] [--json]
 *   resolve  --query <name|ip|id> [--rdm-dir <dir>] [--ssh-config <path>] [--probe] [--no-sync] [--json]
 *   ssh-exec --query <name|ip|id> --cmd <command> [--accept-host-key <SHA256:...>] [--trust-host-key <SHA256:...>] [--timeout <sec>] [--rdm-dir <dir>] [--json]
 *
 * Security invariant: NEVER reads or prints plaintext passwords or .passphrase contents to stdout/stderr.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { execFileSync, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const AGENT_DEVO_DBID = "de700000-0000-4000-8000-00000000de70";
const RDP_X224_CONNECTION_REQUEST = Buffer.from("030000130ee000000000000100080003000000", "hex");

function parseArgs(argv) {
	const flags = {};
	const positionals = [];
	const boolFlags = new Set(["json", "force", "switch-workspace", "no-devo", "probe", "no-sync", "help"]);
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "-h" || a === "--help") {
			flags.help = true;
			continue;
		}
		if (a.startsWith("--")) {
			const eq = a.indexOf("=");
			if (eq !== -1) {
				flags[a.slice(2, eq)] = a.slice(eq + 1);
			} else {
				const k = a.slice(2);
				if (boolFlags.has(k) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
					flags[k] = true;
				} else {
					flags[k] = argv[++i];
				}
			}
		} else {
			positionals.push(a);
		}
	}
	return { command: positionals[0] || "help", positionals: positionals.slice(1), flags };
}

export function defaultRdmDir() {
	if (process.env.DEVO_RDM_DIR) return path.resolve(process.env.DEVO_RDM_DIR);
	if (process.platform === "win32") {
		const base = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
		return path.join(base, "Devolutions", "RemoteDesktopManager");
	}
	if (process.platform === "darwin") {
		return path.join(os.homedir(), "Library", "Application Support", "com.devolutions.remotedesktopmanager");
	}
	const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
	return path.join(base, "Devolutions", "RemoteDesktopManager");
}

/**
 * Convert 16-byte .NET Guid.ToByteArray() mixed-endian BLOB into canonical lowercase RFC 4122 string.
 */
export function blobToDotNetGuid(u8) {
	const hex = Array.from(u8, (b) => b.toString(16).padStart(2, "0"));
	return (
		`${hex[3]}${hex[2]}${hex[1]}${hex[0]}-` +
		`${hex[5]}${hex[4]}-` +
		`${hex[7]}${hex[6]}-` +
		`${hex[8]}${hex[9]}-` +
		`${hex[10]}${hex[11]}${hex[12]}${hex[13]}${hex[14]}${hex[15]}`
	).toLowerCase();
}

function runDevo(args, opts = {}) {
	const fullArgs = opts.raw ? args : [...args, "--non-interactive"];
	const res = spawnSync("devo", fullArgs, {
		encoding: "utf8",
		windowsHide: true,
		timeout: opts.timeoutMs ?? 30000,
	});
	return {
		status: res.status ?? 1,
		stdout: res.stdout || "",
		stderr: res.stderr || "",
		error: res.error ? String(res.error.message || res.error) : null,
	};
}

function maxSourceMtimeMs(srcDb) {
	let max = fs.statSync(srcDb).mtimeMs;
	for (const ext of ["-wal", "-shm"]) {
		if (fs.existsSync(srcDb + ext)) {
			const m = fs.statSync(srcDb + ext).mtimeMs;
			if (m > max) max = m;
		}
	}
	return max;
}

function lockPassphraseAclWindows(filePath) {
	if (process.platform !== "win32" || !fs.existsSync(filePath)) return;
	const domain = process.env.USERDOMAIN;
	const user = process.env.USERNAME || os.userInfo().username;
	const principal = domain ? `${domain}\\${user}` : user;
	spawnSync("icacls", [filePath, "/inheritance:r", "/grant:r", `${principal}:(F)`], {
		windowsHide: true,
		stdio: "ignore",
	});
}

export function syncAgentDevo({ rdmDir, force = false, switchWorkspace = false, noDevo = false } = {}) {
	const dir = path.resolve(rdmDir || defaultRdmDir());
	const srcDb = path.join(dir, "AgentVault.db");
	const srcPass = path.join(dir, "AgentVault.db.passphrase");
	const dstDb = path.join(dir, "AgentDevo.db");
	const dstPass = path.join(dir, "AgentDevo.db.passphrase");
	const tmpDb = path.join(dir, `AgentDevo.db.${process.pid}.tmp`);

	if (!fs.existsSync(srcDb)) {
		return {
			ok: false,
			skipped: false,
			reason: "agent_vault_missing",
			detail: `AgentVault.db not found in ${dir}`,
		};
	}
	if (!fs.existsSync(srcPass)) {
		return {
			ok: false,
			skipped: false,
			reason: "passphrase_file_missing",
			detail: `AgentVault.db.passphrase not found in ${dir}`,
		};
	}

	const srcMtime = maxSourceMtimeMs(srcDb);
	if (!force && fs.existsSync(dstDb) && fs.existsSync(dstPass)) {
		const dstMtime = fs.statSync(dstDb).mtimeMs;
		if (dstMtime >= srcMtime) {
			if (switchWorkspace && !noDevo) {
				runDevo(["workspace", "use", "AgentDevo"]);
			}
			return { ok: true, skipped: true, reason: "up_to_date", dstDb };
		}
	}

	fs.copyFileSync(srcDb, tmpDb);
	for (const ext of ["-wal", "-shm"]) {
		if (fs.existsSync(srcDb + ext)) fs.copyFileSync(srcDb + ext, tmpDb + ext);
	}

	let convertedConnections = 0;
	let removedDuplicates = 0;
	try {
		const db = new DatabaseSync(tmpDb);
		db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
		db.exec("PRAGMA journal_mode=DELETE;");

		const info = db.prepare("SELECT DatabaseVersion, Settings FROM DatabaseInfo LIMIT 1").get();
		if (info?.Settings) {
			let settings = String(info.Settings);
			if (/<DBID>[^<]+<\/DBID>/i.test(settings)) {
				settings = settings.replace(/<DBID>[^<]+<\/DBID>/i, `<DBID>${AGENT_DEVO_DBID}</DBID>`);
			} else {
				settings = settings.replace("<DataSourceSettings>", `<DataSourceSettings><DBID>${AGENT_DEVO_DBID}</DBID>`);
			}
			db.prepare("UPDATE DatabaseInfo SET Settings = ?").run(settings);
		}

		for (const tbl of ["Connections", "GroupInfo", "Credential", "Repository"]) {
			const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(tbl);
			if (!exists) continue;
			const cols = db.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => c.name);
			const guidCols = cols.filter((c) => /ID$/i.test(c) && c !== "DataSourceID");
			if (!guidCols.length) continue;

			const rows = db.prepare(`SELECT rowid, ${guidCols.join(", ")} FROM ${tbl}`).all();
			const upd = db.prepare(`UPDATE ${tbl} SET ${guidCols.map((c) => `${c} = ?`).join(", ")} WHERE rowid = ?`);
			for (const r of rows) {
				let changed = false;
				const vals = [];
				for (const c of guidCols) {
					let v = r[c];
					if (v && v instanceof Uint8Array && v.length === 16) {
						v = blobToDotNetGuid(v);
						changed = true;
					}
					vals.push(v);
				}
				if (changed) {
					upd.run(...vals, r.rowid);
					if (tbl === "Connections") convertedConnections++;
				}
			}
		}

		const dupes = db
			.prepare(
				`SELECT rowid FROM Connections
				 WHERE COALESCE(ConnectionType, 0) != 25
				   AND rowid NOT IN (
				     SELECT MAX(rowid) FROM Connections
				     WHERE COALESCE(ConnectionType, 0) != 25
				     GROUP BY COALESCE(GroupName, ''), COALESCE(Name, ''), COALESCE(ConnectionType, 0)
				   )`
			)
			.all();
		for (const d of dupes) {
			db.prepare("DELETE FROM Connections WHERE rowid = ?").run(d.rowid);
			removedDuplicates++;
		}
		db.close();

		try {
			fs.renameSync(tmpDb, dstDb);
		} catch {
			if (!noDevo) runDevo(["daemon", "stop"]);
			if (fs.existsSync(dstDb)) fs.unlinkSync(dstDb);
			fs.renameSync(tmpDb, dstDb);
		}
	} finally {
		for (const ext of ["", "-wal", "-shm"]) {
			if (fs.existsSync(tmpDb + ext)) {
				try {
					fs.unlinkSync(tmpDb + ext);
				} catch {}
			}
		}
	}

	const needCopyPass =
		!fs.existsSync(dstPass) || fs.statSync(srcPass).mtimeMs > fs.statSync(dstPass).mtimeMs;
	if (needCopyPass) {
		fs.copyFileSync(srcPass, dstPass);
		lockPassphraseAclWindows(dstPass);
	}

	if (!noDevo) {
		runDevo(["runtime", "reload"]);
		if (switchWorkspace) {
			runDevo(["workspace", "use", "AgentDevo"]);
		}
	}

	return {
		ok: true,
		skipped: false,
		convertedConnections,
		removedDuplicates,
		dstDb,
	};
}

function inspectDbHeader(dbPath) {
	if (!fs.existsSync(dbPath)) return { exists: false };
	try {
		const db = new DatabaseSync(dbPath, { readOnly: true });
		const info = db.prepare("SELECT DatabaseVersion, Settings FROM DatabaseInfo LIMIT 1").get();
		const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM Connections").get();
		const blobRow = db.prepare("SELECT COUNT(*) AS cnt FROM Connections WHERE typeof(ID) = 'blob'").get();
		db.close();
		const sp = String(info?.Settings || "").match(/<SecurityProviderName>([^<]*)<\/SecurityProviderName>/i)?.[1] || null;
		return {
			exists: true,
			databaseVersion: info?.DatabaseVersion ?? null,
			securityProvider: sp,
			entryCount: Number(countRow?.cnt ?? 0),
			blobGuidCount: Number(blobRow?.cnt ?? 0),
		};
	} catch (err) {
		return { exists: true, error: String(err.message || err) };
	}
}

export function parseSshConfigAliases(sshConfigText) {
	const hosts = [];
	let currentAliases = [];
	let currentProps = {};

	const flush = () => {
		const realAliases = currentAliases.filter((a) => a && !a.includes("*") && !a.includes("?"));
		if (realAliases.length && currentProps.hostname) {
			hosts.push({
				aliases: realAliases,
				hostName: currentProps.hostname,
				user: currentProps.user || null,
				port: currentProps.port ? Number(currentProps.port) : 22,
				identityFile: currentProps.identityfile || null,
			});
		}
	};

	for (const rawLine of String(sshConfigText || "").split(/\r?\n/)) {
		const line = rawLine.replace(/#.*$/, "").trim();
		if (!line) continue;
		const m = line.match(/^([A-Za-z][A-Za-z0-9-]*)\s+(.+)$/);
		if (!m) continue;
		const key = m[1].toLowerCase();
		const val = m[2].trim().replace(/^"(.*)"$/, "$1");
		if (key === "host") {
			flush();
			currentAliases = val.split(/\s+/).filter(Boolean);
			currentProps = {};
		} else if (key === "match") {
			flush();
			currentAliases = [];
			currentProps = {};
		} else if (currentAliases.length && !(key in currentProps)) {
			currentProps[key] = val;
		}
	}
	flush();
	return hosts;
}

function findMatchingLocalSshAliases(host, sshConfigPath) {
	if (!host) return [];
	const cfgPath = sshConfigPath || path.join(os.homedir(), ".ssh", "config");
	if (!fs.existsSync(cfgPath)) return [];
	const entries = parseSshConfigAliases(fs.readFileSync(cfgPath, "utf8"));
	const targetHost = host.split(":")[0].trim().toLowerCase();
	const out = [];
	for (const e of entries) {
		if (e.hostName.toLowerCase() === targetHost) {
			for (const a of e.aliases) {
				if (!out.includes(a)) out.push(a);
			}
		}
	}
	return out;
}

/**
 * Application-layer SSH banner probe (immune to local transparent-proxy fake TCP ACKs).
 */
export function probeSshBanner(host, port = 22, timeoutMs = 1200) {
	return new Promise((resolve) => {
		if (!host) return resolve({ open: false, banner: null });
		const s = new net.Socket();
		let settled = false;
		let acc = "";
		const done = (res) => {
			if (!settled) {
				settled = true;
				s.destroy();
				resolve(res);
			}
		};
		const timer = setTimeout(() => done({ open: false, banner: null }), timeoutMs);
		s.on("data", (chunk) => {
			acc += chunk.toString("ascii");
			if (acc.startsWith("SSH-")) {
				clearTimeout(timer);
				const firstLine = acc.split(/\r?\n/)[0].trim();
				done({ open: true, banner: firstLine });
			} else if (acc.length > 64) {
				clearTimeout(timer);
				done({ open: false, banner: null });
			}
		});
		s.once("error", () => {
			clearTimeout(timer);
			done({ open: false, banner: null });
		});
		s.once("close", () => {
			clearTimeout(timer);
			done({ open: false, banner: null });
		});
		s.connect(port, host);
	});
}

/**
 * Application-layer RDP X.224 TPKT probe (immune to local transparent-proxy fake TCP ACKs).
 */
export function probeRdpX224(host, port = 3389, timeoutMs = 1200) {
	return new Promise((resolve) => {
		if (!host) return resolve({ open: false, protocol: null });
		const s = new net.Socket();
		let settled = false;
		const done = (res) => {
			if (!settled) {
				settled = true;
				s.destroy();
				resolve(res);
			}
		};
		const timer = setTimeout(() => done({ open: false, protocol: null }), timeoutMs);
		s.once("connect", () => {
			s.write(RDP_X224_CONNECTION_REQUEST);
		});
		s.once("data", (buf) => {
			clearTimeout(timer);
			// TPKT version 3 (0x03) + X.224 Connection Confirm (0xd0 in byte 5)
			if (buf.length >= 7 && buf[0] === 0x03 && (buf[5] & 0xf0) === 0xd0) {
				done({ open: true, protocol: "rdp-x224" });
			} else {
				done({ open: false, protocol: null });
			}
		});
		s.once("error", () => {
			clearTimeout(timer);
			done({ open: false, protocol: null });
		});
		s.once("close", () => {
			clearTimeout(timer);
			done({ open: false, protocol: null });
		});
		s.connect(port, host);
	});
}

function splitHostPort(rawHost) {
	if (!rawHost) return { host: "", port: null };
	const trimmed = String(rawHost).trim();
	const m = trimmed.match(/^([^:]+):(\d+)$/);
	if (m) return { host: m[1], port: Number(m[2]) };
	return { host: trimmed, port: null };
}

function loadEntriesFromDevo() {
	const listRes = runDevo(["entry", "list", "--json"]);
	if (listRes.status !== 0) {
		throw new Error(`devo entry list failed (exit ${listRes.status}): ${(listRes.stderr || listRes.stdout).trim()}`);
	}
	const parsed = JSON.parse(listRes.stdout);
	const rawItems = Array.isArray(parsed.data)
		? parsed.data
		: parsed.data?.entries || parsed.data?.items || [];
	return rawItems;
}

function enrichEntry(id) {
	const getRes = runDevo(["entry", "get", "--id", id, "--json"]);
	if (getRes.status !== 0) return null;
	const d = JSON.parse(getRes.stdout).data;
	if (!d) return null;
	const { host, port } = splitHostPort(d.host || d.properties?.Url || "");
	const refRes = runDevo(["entry", "references", "--id", id]);
	let passwordRef = null;
	if (refRes.status === 0) {
		for (const line of refRes.stdout.split(/\r?\n/)) {
			const m = line.match(/(devo:\/\/\S+\/field\/password)\b/);
			if (m) {
				passwordRef = m[1];
				break;
			}
		}
	}
	const secretReady = Boolean(passwordRef && d.properties?.ProtectedFields === "decrypted");
	return {
		id: d.id,
		name: d.name || "",
		group: d.group || "",
		entryType: d.entryType || "",
		host,
		port,
		username: d.username || d.properties?.UserName || "",
		projectionStatus: d.properties?.DataProjectionStatus || "default",
		protectedFields: d.properties?.ProtectedFields || "unprotected",
		secretReady,
		passwordRef,
	};
}

export function decideRoute({ secretReady, localSshAliases, probes }) {
	if (probes?.ssh22?.open && localSshAliases.length > 0) return "native-ssh";
	if (probes?.ssh22?.open && secretReady) return "devo-ssh-exec";
	if (!probes?.ssh22?.open && probes?.rdp3389?.open) return "windows-ssh-link-bootstrap";
	if (probes?.ssh22?.open) return "ssh-open-need-credentials";
	return "devo-rdp-only";
}

function cmdDoctor(flags) {
	const rdmDir = path.resolve(flags["rdm-dir"] || defaultRdmDir());
	const verRes = runDevo(["--version"], { raw: true });
	const statusRes = runDevo(["status"]);
	const wsRes = runDevo(["workspace", "list"]);

	let configRoot = null;
	let configRootIsFileBug = false;
	for (const line of statusRes.stdout.split(/\r?\n/)) {
		const m = line.match(/^Config root:\s*(.+)$/i);
		if (m) {
			configRoot = m[1].trim();
			if (fs.existsSync(configRoot) && fs.statSync(configRoot).isFile()) {
				configRootIsFileBug = true;
			}
		}
	}

	const report = {
		SchemaVersion: 1,
		ok: verRes.status === 0 && !configRootIsFileBug,
		devoInstalled: verRes.status === 0,
		devoVersion: verRes.stdout.trim() || null,
		rdmDir,
		rdmDirExists: fs.existsSync(rdmDir),
		currentContextConfigRoot: configRoot,
		configRootIsFileBug,
		workspacesRaw: wsRes.status === 0 ? wsRes.stdout.trim() : (wsRes.stderr || wsRes.stdout).trim(),
		databases: {
			Connections: inspectDbHeader(path.join(rdmDir, "Connections.db")),
			AgentVault: {
				...inspectDbHeader(path.join(rdmDir, "AgentVault.db")),
				passphraseFileExists: fs.existsSync(path.join(rdmDir, "AgentVault.db.passphrase")),
			},
			AgentDevo: {
				...inspectDbHeader(path.join(rdmDir, "AgentDevo.db")),
				passphraseFileExists: fs.existsSync(path.join(rdmDir, "AgentDevo.db.passphrase")),
			},
		},
	};
	return report;
}

async function cmdList(flags) {
	const rdmDir = path.resolve(flags["rdm-dir"] || defaultRdmDir());
	const syncRes = flags["no-sync"]
		? { ok: true, skipped: true, reason: "no_sync_flag" }
		: syncAgentDevo({ rdmDir, switchWorkspace: true });

	const rawItems = loadEntriesFromDevo().filter((e) => e.entryType !== "Group" && e.entryType !== "Root");
	const search = flags.search ? String(flags.search).toLowerCase() : null;
	const groupFilter = flags.group ? String(flags.group).toLowerCase() : null;

	const enriched = [];
	for (const item of rawItems) {
		if (groupFilter && !String(item.group || "").toLowerCase().includes(groupFilter)) continue;
		const full = enrichEntry(item.id);
		if (!full) continue;
		if (search) {
			const hay = `${full.name} ${full.group} ${full.host} ${full.username} ${full.id}`.toLowerCase();
			if (!hay.includes(search)) continue;
		}
		enriched.push(full);
	}

	if (flags.probe) {
		await Promise.all(
			enriched.map(async (e) => {
				const [ssh22, rdp3389] = await Promise.all([
					probeSshBanner(e.host, 22),
					probeRdpX224(e.host, e.port || 3389),
				]);
				e.localSshAliases = findMatchingLocalSshAliases(e.host, flags["ssh-config"]);
				e.probes = { ssh22, rdp3389 };
				e.recommendedRoute = decideRoute({
					secretReady: e.secretReady,
					localSshAliases: e.localSshAliases,
					probes: e.probes,
				});
			})
		);
	}

	return {
		SchemaVersion: 1,
		ok: true,
		sync: syncRes,
		count: enriched.length,
		entries: enriched,
	};
}

function scoreCandidate(entry, qLower) {
	const idL = entry.id.toLowerCase();
	const nameL = entry.name.toLowerCase();
	const hostL = entry.host.toLowerCase();
	if (idL === qLower) return 100;
	if (nameL === qLower) return 95;
	if (hostL === qLower) return 90;
	if (nameL.includes(qLower) && hostL.includes(qLower)) return 85;
	if (hostL.includes(qLower)) return 80;
	if (nameL.includes(qLower)) return 75;
	if (`${entry.group} ${entry.name}`.toLowerCase().includes(qLower)) return 65;
	return 0;
}

async function resolveTarget(query, flags) {
	if (!query) throw new Error("Missing required --query <name|ip|id>");
	const rdmDir = path.resolve(flags["rdm-dir"] || defaultRdmDir());
	const syncRes = flags["no-sync"]
		? { ok: true, skipped: true, reason: "no_sync_flag" }
		: syncAgentDevo({ rdmDir, switchWorkspace: true });

	const qLower = String(query).trim().toLowerCase();
	const rawItems = loadEntriesFromDevo().filter((e) => e.entryType !== "Group" && e.entryType !== "Root");

	const candidates = [];
	for (const item of rawItems) {
		const full = enrichEntry(item.id);
		if (!full) continue;
		const score = scoreCandidate(full, qLower);
		if (score > 0) candidates.push({ score, entry: full });
	}
	candidates.sort((a, b) => b.score - a.score);

	if (!candidates.length) {
		return {
			SchemaVersion: 1,
			ok: false,
			error: "entry_not_found",
			query,
			sync: syncRes,
		};
	}

	const target = candidates[0].entry;
	const localSshAliases = findMatchingLocalSshAliases(target.host, flags["ssh-config"]);
	let probes = null;
	if (flags.probe) {
		const [ssh22, rdp3389] = await Promise.all([
			probeSshBanner(target.host, 22),
			probeRdpX224(target.host, target.port || 3389),
		]);
		probes = { ssh22, rdp3389 };
	}

	return {
		SchemaVersion: 1,
		ok: true,
		sync: syncRes,
		target: {
			id: target.id,
			name: target.name,
			group: target.group,
			entryType: target.entryType,
			host: target.host,
			port: target.port,
			username: target.username,
			secretReady: target.secretReady,
			passwordRef: target.passwordRef,
		},
		alternateMatches: candidates.slice(1, 5).map((c) => ({
			id: c.entry.id,
			name: c.entry.name,
			host: c.entry.host,
			username: c.entry.username,
		})),
		localSshAliases,
		probes,
		recommendedRoute: probes
			? decideRoute({ secretReady: target.secretReady, localSshAliases, probes })
			: null,
	};
}

async function cmdSshExec(flags) {
	const query = flags.query;
	const remoteCmd = flags.cmd;
	if (!query || !remoteCmd) {
		throw new Error("ssh-exec requires --query <name|ip|id> and --cmd <command>");
	}
	const timeoutSec = Math.max(1, Number.parseInt(String(flags.timeout || "30"), 10) || 30);
	const resolved = await resolveTarget(query, { ...flags, probe: true });
	if (!resolved.ok) return resolved;

	const t = resolved.target;
	if (!t.host || !t.username) {
		return {
			SchemaVersion: 1,
			ok: false,
			error: "missing_host_or_username",
			detail: "Target entry has empty host or username (check AgentDevo sync / encryption).",
			target: t,
		};
	}
	if (!resolved.probes?.ssh22?.open) {
		return {
			SchemaVersion: 1,
			ok: false,
			error: "ssh_port_closed",
			detail: `${t.host}:22 did not return an SSH- banner. If sshd is not installed yet, use windows-ssh-link.`,
			target: t,
			probes: resolved.probes,
		};
	}
	if (!t.passwordRef) {
		return {
			SchemaVersion: 1,
			ok: false,
			error: "password_reference_unavailable",
			detail: "Entry has no decrypted password reference in AgentDevo.",
			target: t,
		};
	}

	const sessionName = `devo-exec-${process.pid}`;
	const connectArgs = [
		"secret",
		"run",
		"--env-ref",
		`SSH_PASSWORD=${t.passwordRef}`,
		"--",
		"devo",
		"session",
		"connect",
		"ssh",
		`${t.username}@${t.host}`,
		"-s",
		sessionName,
		"--replace",
		"--timeout",
		`${timeoutSec}s`,
	];
	if (flags["accept-host-key"]) {
		connectArgs.push("--accept-host-key", String(flags["accept-host-key"]));
	}
	if (flags["trust-host-key"]) {
		connectArgs.push("--trust-host-key", String(flags["trust-host-key"]));
	}

	let connected = false;
	try {
		const connRes = runDevo(connectArgs, { timeoutMs: (timeoutSec + 10) * 1000 });
		const combined = `${connRes.stdout}\n${connRes.stderr}`.trim();
		if (connRes.status !== 0) {
			const fpMatch = combined.match(/(SHA256:[A-Za-z0-9+/=]+)/);
			return {
				SchemaVersion: 1,
				ok: false,
				error: combined.includes("sshHostKeyUnknown")
					? "ssh_host_key_unknown"
					: combined.includes("sshHostKeyChanged")
						? "ssh_host_key_changed"
						: "ssh_connect_failed",
				hostKeyFingerprint: fpMatch ? fpMatch[1] : null,
				detail: combined,
				target: { id: t.id, name: t.name, host: t.host, username: t.username },
			};
		}
		connected = true;

		const execRes = runDevo(
			["session", "exec", "-s", sessionName, "--timeout", String(timeoutSec), remoteCmd],
			{ timeoutMs: (timeoutSec + 10) * 1000 }
		);
		return {
			SchemaVersion: 1,
			ok: execRes.status === 0,
			exitCode: execRes.status,
			stdout: execRes.stdout,
			stderr: execRes.stderr,
			target: { id: t.id, name: t.name, host: t.host, username: t.username },
		};
	} finally {
		if (connected) {
			runDevo(["session", "disconnect", "-s", sessionName]);
		}
	}
}

function printOutput(obj, asJson) {
	if (asJson) {
		process.stdout.write(JSON.stringify(obj, null, 2) + "\n");
		return;
	}
	process.stdout.write(JSON.stringify(obj, null, 2) + "\n");
}

function printUsage() {
	console.log(`rdm-bridge.mjs — Local RDM + Devolutions CLI (devo) Bridge (Zero Plaintext Exposure)

Commands:
  doctor   [--rdm-dir <dir>] [--json]
  sync     [--rdm-dir <dir>] [--force] [--switch-workspace] [--no-devo] [--json]
  list     [--rdm-dir <dir>] [--search <q>] [--group <g>] [--probe] [--no-sync] [--json]
  resolve  --query <name|ip|id> [--rdm-dir <dir>] [--probe] [--no-sync] [--json]
  ssh-exec --query <name|ip|id> --cmd <command> [--accept-host-key <SHA256:...>] [--trust-host-key <SHA256:...>] [--timeout <sec>] [--json]
`);
}

async function main() {
	const { command, flags } = parseArgs(process.argv.slice(2));
	if (flags.help || command === "help") {
		printUsage();
		process.exit(0);
	}

	let result;
	if (command === "doctor") {
		result = cmdDoctor(flags);
	} else if (command === "sync") {
		result = {
			SchemaVersion: 1,
			...syncAgentDevo({
				rdmDir: flags["rdm-dir"],
				force: Boolean(flags.force),
				switchWorkspace: Boolean(flags["switch-workspace"]),
				noDevo: Boolean(flags["no-devo"]),
			}),
		};
	} else if (command === "list") {
		result = await cmdList(flags);
	} else if (command === "resolve") {
		result = await resolveTarget(flags.query, flags);
	} else if (command === "ssh-exec") {
		result = await cmdSshExec(flags);
	} else {
		throw new Error(`Unknown command '${command}'. Run with --help for usage.`);
	}

	printOutput(result, Boolean(flags.json));
	process.exit(result.ok === false ? 1 : 0);
}

const isMain =
	process.argv[1] &&
	path.resolve(process.argv[1]).toLowerCase() ===
		path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).toLowerCase();

if (isMain) {
	main().catch((err) => {
		console.error(JSON.stringify({ SchemaVersion: 1, ok: false, error: "unhandled_error", detail: String(err.message || err) }));
		process.exit(1);
	});
}
