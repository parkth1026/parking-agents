#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { discoverRepoSkills, repoRoot } from "./skill-links.mjs";
import { resolveAllUniqueLocations } from "./agent-registry.mjs";
import { inspect, installSkill, linkBackup, planInstall, recover, resolveSkillDir, retireLink, STATE_DIR } from "./skill-install-copy.mjs";
import { isPathUnderRepoSources } from "./skill-routing.mjs";

const retirement = "da6cf930302e73743afd4e34742be0a1f54ccbaf";
const json = file => JSON.parse(readFileSync(file, "utf8"));

function retiredOwners() {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[key];
  const show = object => execFileSync("git", ["show", object], {
    env, cwd: repoRoot, encoding: "utf8", windowsHide: true, maxBuffer: 32 * 1024 * 1024,
  });
  const lock = ":config/upstream-skills.lock.json";
  if (json(join(repoRoot, lock.slice(1))).sources.pstack || JSON.parse(show(retirement + lock)).sources.pstack)
    throw Error("retirement not confirmed");
  const { files } = JSON.parse(show(retirement + "^" + lock)).sources.pstack;
  const owners = new Map();
  for (const path of Object.keys(files)) {
    const match = /^skills\/third-party\/pstack\/([^/]+)\/SKILL\.md$/.exec(path);
    if (!match) continue;
    const dir = path.slice(0, -9);
    const alias = dir + "/.install-name";
    const name = files[alias] ? show(retirement + "^:" + alias).trim() : match[1];
    owners.set(name, resolve(repoRoot, dir));
  }
  return owners;
}

export async function planMigration(approved = {}) {
  const { scanBaseline } = await import("./skill-install-copy.mjs");
  const all = discoverRepoSkills();
  const locations = resolveAllUniqueLocations();
  const cache = new Map(), rows = [];
  let retired;
  for (const loc of await scanBaseline()) {
    const targetRoot = locations.find(t => t.locationIds.includes(loc.locationIds[0])).path;
    for (const e of loc.entries.filter(e => e.repo)) {
      const { name } = e;
      const link = readlinkSync(join(targetRoot, name));
      const dir = resolve(targetRoot, link);
      const row = { location: loc.id, targetRoot, name, link, action: "preserve" };
      rows.push(row);
      if (!isPathUnderRepoSources(dir)) continue;
      if (e.dangling) {
        if (!isPathUnderRepoSources(dir, [join(repoRoot, "skills/third-party/pstack")])) continue;
        retired ??= retiredOwners();
        if (retired.has(name) && !relative(retired.get(name), dir))
          Object.assign(row, { action: "retire", retirement });
        continue;
      }
      const matches = all.filter(s => s.name === name);
      if (matches.length !== 1 || relative(dir, matches[0].dir)) continue;
      const skill = resolveSkillDir(dir, { includeUntracked: approved[name]?.include, excludeUntracked: approved[name]?.exclude });
      const plan = planInstall({ targetRoot, skill, mode: "migrate", cache });
      const pub = plan.status.publication;
      Object.assign(row, { action: plan.action, tier: skill.tier, preview: plan.preview, artifact: plan.artifact,
        pending: pub.pending, included: pub.included, excluded: pub.excluded, reasons: plan.reasons,
        bytes: pub.files?.reduce((sum, f) => sum + f.size, 0) });
    }
  }
  return { schema: 1, approved, rows };
}

async function apply(file) {
  const saved = json(file);
  for (const loc of resolveAllUniqueLocations()) {
    if (!saved.rows.some(row => row.targetRoot === loc.path)) continue;
    const recovery = recover({ targetRoot: loc.path });
    if (recovery.pending.length) throw Error("recovery pending: " + recovery.pending.join(", "));
  }
  const current = await planMigration(saved.approved);
  const key = r => JSON.stringify([r.location, r.name]);
  const expected = new Map(saved.rows.map(row => [key(row), row]));
  for (const row of current.rows) {
    if (JSON.stringify(row) !== JSON.stringify(expected.get(key(row)))) throw Error("preview changed: " + row.name);
  }
  const counts = {};
  for (const row of current.rows) {
    const { name, targetRoot, link, action } = row;
    let result;
    try {
      if (action === "migrate") {
        const skill = resolveSkillDir(resolve(targetRoot, link), { includeUntracked: row.included, excludeUntracked: row.excluded });
        result = installSkill({ targetRoot, skill, host: row.location, mode: "migrate", expectedPreview: row.preview });
      } else if (action === "retire") {
        result = retireLink({ targetRoot, name, link });
      } else {
        result = { action, reasons: row.reasons };
      }
    } catch (err) {
      result = { action: "failed", reasons: [err.message] };
    }
    counts[result.action] = (counts[result.action] ?? 0) + 1;
    appendFileSync(file + ".jsonl", JSON.stringify({ name, targetRoot, link, ...result }) + "\n");
    if (!["migrated", "retired"].includes(result.action)) console.error(name, result);
  }
  console.log(counts);
  await verify(file, true);
}

function readRecords(file) {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
}

function verifyBackup(row, records, logs, resumeFile) {
  const { targetRoot, name, link, artifact } = row;
  const action = row.action === "migrate" ? "migrated" : "retired";
  const recorded = records.findLast(r => r.targetRoot === targetRoot && r.name === name && r.action === action);
  let backup = recorded?.backup;
  if (recorded) {
    if (recorded.link !== link || recorded.artifact !== artifact) return false;
  } else {
    if (!logs.has(targetRoot)) logs.set(targetRoot, readRecords(join(targetRoot, STATE_DIR, "log.jsonl")));
    const tx = logs.get(targetRoot).findLast(r => r.name === name && r.op === row.action &&
      (r.op === "migrate" ? r.artifact === artifact : r.source === link));
    if (!tx) return false;
    backup = linkBackup(targetRoot, basename(tx.tx));
  }
  if (!backup || !basename(backup).startsWith(name + "-") || linkBackup(targetRoot, basename(backup)) !== backup ||
      !lstatSync(backup, { throwIfNoEntry: false })?.isSymbolicLink() || readlinkSync(backup) !== link) return false;
  if (!recorded && resumeFile) {
    appendFileSync(resumeFile, JSON.stringify({ name, targetRoot, link, action, artifact, backup, recovered: true }) + "\n");
  }
  return true;
}

async function verify(file, resume = false) {
  const saved = json(file);
  const locations = resolveAllUniqueLocations();
  const cache = new Map(), issues = [];
  const log = readRecords(file + ".jsonl");
  const logs = new Map();
  let verified = 0, bytes = 0, retired = 0, updatedSince = 0;
  for (const row of saved.rows) {
    const { name, targetRoot, link } = row;
    if (!locations.some(t => t.path === targetRoot) || !/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw Error("invalid plan");
    const path = join(targetRoot, name);
    if (["migrate", "retire"].includes(row.action) && !verifyBackup(row, log, logs, resume && file + ".jsonl")) {
      issues.push([path, "missing or mismatched link backup"]);
      continue;
    }
    if (row.action === "retire" && !lstatSync(path, { throwIfNoEntry: false })) { retired++; continue; }
    const src = resolve(targetRoot, link);
    if (row.action !== "migrate" || !isPathUnderRepoSources(src) || !existsSync(src)) { issues.push(path); continue; }
    const st = inspect(targetRoot, name, resolveSkillDir(src), cache);
    if (st.state !== "synced") { issues.push([path, st.state]); continue; }
    if (st.receipt.hashes.artifact !== row.artifact) {
      updatedSince++;
    }
    verified++;
    bytes += st.receipt.files.reduce((sum, f) => sum + f.size, 0);
  }
  const remaining = (await planMigration()).rows.length;
  console.log(JSON.stringify({ verified, bytes, retired, updatedSince, remaining, issues }, null, 2));
  if (issues.length || remaining) process.exitCode = 1;
}

async function main([action, file, include]) {
  if (action === "plan" && file) {
    const plan = await planMigration(include ? json(include) : {});
    writeFileSync(file, JSON.stringify(plan, null, 2) + "\n", { flag: "wx" });
    for (const key of ["migrate", "retire", "blocked", "preserve"]) {
      const matching = plan.rows.filter(row => row.action === key);
      console.log(key, matching.length, matching.reduce((n, r) => n + (r.bytes ?? 0), 0));
    }
  } else if (action === "apply" && file) await apply(file);
  else if (action === "verify" && file) await verify(file);
  else throw Error("usage: node scripts/migrate-skill-links.mjs plan|apply|verify <plan.json> [approved.json]");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main(process.argv.slice(2));
