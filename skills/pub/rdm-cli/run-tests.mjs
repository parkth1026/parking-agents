#!/usr/bin/env node
/**
 * Deterministic zero-dependency regression suite for `skills/pub/rdm-cli`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import {
	blobToDotNetGuid,
	decideRoute,
	defaultRdmDir,
	parseSshConfigAliases,
	probeRdpX224,
	probeSshBanner,
} from "./scripts/rdm-bridge.mjs";

const skillDir = path.dirname(fileURLToPath(import.meta.url));
const bridgeScript = path.join(skillDir, "scripts", "rdm-bridge.mjs");

const DENIED_TOOL_NAMES = [
	"read_file",
	"create_file",
	"replace_string_in_file",
	"multi_replace_string_in_file",
	"run_in_terminal",
	"grep_search",
	"file_search",
	"list_dir",
	"manage_todo_list",
	"runSubagent",
	"vscode_askQuestions",
	"fetch_webpage",
	"get_errors",
	"TodoWrite",
	"TodoRead",
	"MultiEdit",
	"subagent_type",
	"Agent tool",
	"Task tool",
	"Skill tool",
	"AskUserQuestion",
	"WebFetch",
	"WebSearch",
	"read_many_files",
	"run_shell_command",
	"list_directory",
	"google_web_search",
	"activate_skill",
	"invoke_agent",
	"write_todos",
	"spawn_agent",
	"invoke_subagent",
	"apply_patch",
	"todowrite",
	"webfetch",
	"write_to_file",
	"replace_file_content",
];

function collectMarkdown(dir) {
	const out = [];
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, ent.name);
		if (ent.isDirectory()) out.push(...collectMarkdown(p));
		else if (ent.name.endsWith(".md")) out.push(p);
	}
	return out;
}

function testSkillStructureAndActionLanguage() {
	const skillMd = fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8");
	assert.match(skillMd, /^---\r?\nname:\s*rdm-cli\r?\ndescription:\s*.+\r?\n---\r?\n/);

	for (const mdFile of collectMarkdown(skillDir)) {
		const body = fs.readFileSync(mdFile, "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
		for (const tool of DENIED_TOOL_NAMES) {
			const escaped = tool.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			const re = new RegExp(`(^|[^\\w-])${escaped}([^\\w-]|$)`);
			assert.equal(re.test(body), false, `${path.relative(skillDir, mdFile)} must not name tool '${tool}'`);
		}
	}
}

function testGuidConversionAndIsolatedSqliteSync() {
	const sampleBlob = Buffer.from("D8C00E3E7EF40D48BA543B9ABDD351F3", "hex");
	assert.equal(blobToDotNetGuid(sampleBlob), "3e0ec0d8-f47e-480d-ba54-3b9abdd351f3");

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "devo-skill-test-"));
	const canary = "CANARY_PASSPHRASE_DO_NOT_LEAK_998877";
	try {
		const vaultDbPath = path.join(tmpDir, "AgentVault.db");
		fs.writeFileSync(path.join(tmpDir, "AgentVault.db.passphrase"), canary, "utf8");

		const db = new DatabaseSync(vaultDbPath);
		db.exec(`
			CREATE TABLE DatabaseInfo (DatabaseVersion INT PRIMARY KEY, Settings TEXT);
			CREATE TABLE Connections (
				ID GUID PRIMARY KEY,
				ParentID GUID NULL,
				DataSourceID GUID NOT NULL,
				Name VARCHAR NULL,
				GroupName VARCHAR NULL,
				ConnectionType INT NULL,
				DATA TEXT NULL
			);
		`);
		db.prepare("INSERT INTO DatabaseInfo (DatabaseVersion, Settings) VALUES (?, ?)").run(
			156,
			"<DataSourceSettings><DBID>11111111-2222-3333-4444-555555555555</DBID><SecurityProviderName>Shared passphrase (v2)</SecurityProviderName></DataSourceSettings>"
		);

		const zeroDs = Buffer.alloc(16, 0);
		const groupBlob = Buffer.from("E9CEF84A79C14C479686FD6BD2FEDC31", "hex");
		const dupBlob = Buffer.from("EA54E19995F7244CAF2C0E781D2CBBA2", "hex");

		const ins = db.prepare(
			"INSERT INTO Connections (ID, ParentID, DataSourceID, Name, GroupName, ConnectionType, DATA) VALUES (?, ?, ?, ?, ?, ?, ?)"
		);
		ins.run(groupBlob, null, zeroDs, "AntAgent", "AntAgent", 25, "GROUP_PAYLOAD");
		ins.run(sampleBlob, groupBlob, zeroDs, "192.0.2.40 jenkins server", "AntAgent", 1, "OLD_PAYLOAD");
		ins.run(dupBlob, groupBlob, zeroDs, "192.0.2.40 jenkins server", "AntAgent", 1, "NEW_PAYLOAD");
		db.close();

		const sync1 = spawnSync(
			process.execPath,
			[bridgeScript, "sync", "--rdm-dir", tmpDir, "--no-devo", "--json"],
			{ encoding: "utf8" }
		);
		assert.equal(sync1.status, 0, sync1.stderr || sync1.stdout);
		assert.equal(sync1.stdout.includes(canary), false, "stdout leaked passphrase canary");
		assert.equal(sync1.stderr.includes(canary), false, "stderr leaked passphrase canary");

		const j1 = JSON.parse(sync1.stdout);
		assert.equal(j1.ok, true);
		assert.equal(j1.skipped, false);
		assert.equal(j1.convertedConnections, 3);
		assert.equal(j1.removedDuplicates, 1);

		const mirror = new DatabaseSync(path.join(tmpDir, "AgentDevo.db"), { readOnly: true });
		const info = mirror.prepare("SELECT Settings FROM DatabaseInfo LIMIT 1").get();
		assert.match(String(info.Settings), /<DBID>de700000-0000-4000-8000-00000000de70<\/DBID>/);

		const rows = mirror
			.prepare("SELECT typeof(ID) AS idType, ID, ParentID, Name, DATA FROM Connections ORDER BY ConnectionType DESC")
			.all();
		assert.equal(rows.length, 2);
		assert.equal(rows[0].idType, "text");
		assert.equal(rows[1].idType, "text");
		assert.equal(rows[1].ID, "99e154ea-f795-4c24-af2c-0e781d2cbba2");
		assert.equal(rows[1].ParentID, "4af8cee9-c179-474c-9686-fd6bd2fedc31");
		assert.equal(rows[1].DATA, "NEW_PAYLOAD");
		mirror.close();

		// Incremental mtime check must skip cleanly
		const sync2 = spawnSync(
			process.execPath,
			[bridgeScript, "sync", "--rdm-dir", tmpDir, "--no-devo", "--json"],
			{ encoding: "utf8" }
		);
		assert.equal(sync2.status, 0);
		const j2 = JSON.parse(sync2.stdout);
		assert.equal(j2.ok, true);
		assert.equal(j2.skipped, true);
		assert.equal(j2.reason, "up_to_date");
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}

function listenEphemeral(onConn) {
	return new Promise((resolve) => {
		const srv = net.createServer(onConn);
		srv.listen(0, "127.0.0.1", () => {
			resolve({ server: srv, port: srv.address().port });
		});
	});
}

async function testApplicationLayerProbesAndRouting() {
	// 1. Fake proxy TCP server (accepts TCP, immediately closes without SSH banner or X.224)
	const fakeProxy = await listenEphemeral((sock) => {
		sock.end();
	});
	// 2. Real SSH banner server
	const realSsh = await listenEphemeral((sock) => {
		sock.write("SSH-2.0-OpenSSH_10.4\r\n");
		sock.end();
	});
	// 3. Real RDP X.224 Connection Confirm server
	const realRdp = await listenEphemeral((sock) => {
		sock.once("data", () => {
			sock.write(Buffer.from("030000130ed00000123400021f080002000000", "hex"));
			sock.end();
		});
	});

	try {
		const fakeSshRes = await probeSshBanner("127.0.0.1", fakeProxy.port, 500);
		assert.equal(fakeSshRes.open, false);

		const realSshRes = await probeSshBanner("127.0.0.1", realSsh.port, 500);
		assert.equal(realSshRes.open, true);
		assert.equal(realSshRes.banner, "SSH-2.0-OpenSSH_10.4");

		const fakeRdpRes = await probeRdpX224("127.0.0.1", fakeProxy.port, 500);
		assert.equal(fakeRdpRes.open, false);

		const realRdpRes = await probeRdpX224("127.0.0.1", realRdp.port, 500);
		assert.equal(realRdpRes.open, true);
		assert.equal(realRdpRes.protocol, "rdp-x224");
	} finally {
		fakeProxy.server.close();
		realSsh.server.close();
		realRdp.server.close();
	}

	const parsedCfg = parseSshConfigAliases(`
# BEGIN WINDOWS-SSH-LINK worker005
Host worker005
    HostName 203.0.113.252
    User admin
Host *
# END
Host devbox
    HostName 203.0.113.220
`);
	assert.equal(parsedCfg.length, 2);
	assert.deepEqual(parsedCfg[0].aliases, ["worker005"]);
	assert.equal(parsedCfg[0].hostName, "203.0.113.252");

	assert.equal(
		decideRoute({
			secretReady: true,
			localSshAliases: ["worker005"],
			probes: { ssh22: { open: true }, rdp3389: { open: true } },
		}),
		"native-ssh"
	);
	assert.equal(
		decideRoute({
			secretReady: true,
			localSshAliases: [],
			probes: { ssh22: { open: true }, rdp3389: { open: true } },
		}),
		"devo-ssh-exec"
	);
	assert.equal(
		decideRoute({
			secretReady: true,
			localSshAliases: [],
			probes: { ssh22: { open: false }, rdp3389: { open: true } },
		}),
		"windows-ssh-link-bootstrap"
	);
}

function testLiveDoctorZeroSecretLeakIfInstalled() {
	const ver = spawnSync("devo", ["--version"], { encoding: "utf8", windowsHide: true });
	if (ver.status !== 0) return { liveSkipped: true };

	const doc = spawnSync(process.execPath, [bridgeScript, "doctor", "--json"], {
		encoding: "utf8",
		windowsHide: true,
	});
	assert.equal(doc.status, 0, doc.stderr || doc.stdout);

	const rdmDir = defaultRdmDir();
	const passFile = path.join(rdmDir, "AgentVault.db.passphrase");
	if (fs.existsSync(passFile)) {
		const secret = fs.readFileSync(passFile, "utf8").trim();
		if (secret) {
			assert.equal(doc.stdout.includes(secret), false, "doctor leaked real passphrase");
			assert.equal(doc.stderr.includes(secret), false, "doctor stderr leaked real passphrase");
		}
	}
	const parsed = JSON.parse(doc.stdout);
	assert.equal(parsed.SchemaVersion, 1);
	assert.equal(parsed.configRootIsFileBug, false);
	return { liveSkipped: false, devoVersion: parsed.devoVersion };
}

async function main() {
	testSkillStructureAndActionLanguage();
	testGuidConversionAndIsolatedSqliteSync();
	await testApplicationLayerProbesAndRouting();
	const live = testLiveDoctorZeroSecretLeakIfInstalled();
	console.log(
		JSON.stringify(
			{
				ok: true,
				suite: "rdm-cli-skill",
				checks: [
					"structure-and-no-tool-names",
					"guid-conversion-and-sqlite-sync",
					"app-layer-probes-and-routing",
					"live-doctor-zero-secret-leak",
				],
				live,
			},
			null,
			2
		)
	);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
