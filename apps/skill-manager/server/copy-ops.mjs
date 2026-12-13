import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveLocationPath, findSkillLocation, resolveLocationReaders, normalizeLocationKey } from "../../../scripts/agent-registry.mjs";
import { discoverRepoSkills } from "../../../scripts/skill-links.mjs";
import { inspect, installSkill, resolveSkillDir, RECEIPT_FILE, STATE_DIR } from "../../../scripts/skill-install-copy.mjs";
import { regular } from "../../../scripts/skill-install-publication.mjs";

const conflict = message => Object.assign(new Error(message), { status: 409, code: "conflict" });

function changedFiles(st) {
  const files = new Map();
  for (const [side, changes] of [["source", st.sourceChanges], ["local", st.localChanges]]) {
    for (const [kind, paths] of Object.entries(changes ?? {})) {
      for (const path of paths) {
        if (!files.has(path)) files.set(path, { path });
        files.get(path)[side] = kind;
      }
    }
  }
  return [...files.values()];
}

export function scanCopies(targetRoot, entries, skills, cache) {
  const byName = new Map(entries.map(e => [e.name, e]));
  const history = existsSync(join(targetRoot, STATE_DIR, "log.jsonl"));
  const copies = [];
  const readers = resolveLocationReaders(normalizeLocationKey(targetRoot)).map(r => r.agentName);
  const sources = new Map(skills.map(s => [s.name, resolveSkillDir(s.dir, { name: s.name })]));
  for (const e of entries) {
    if (!sources.has(e.name) && /^[a-z0-9][a-z0-9._-]*[a-z0-9_-]$/i.test(e.name) &&
        !e.linkTarget && existsSync(join(e.path, RECEIPT_FILE))) sources.set(e.name, null);
  }
  for (const [name, skill] of sources) {
    const entry = byName.get(name);
    if (!entry && !history) continue;
    const st = inspect(targetRoot, name, skill, cache);
    if (st.kind === "absent" && !st.previousInstall) continue;
    if (entry && st.kind === "managed") entry.status = "managed";
    const { state, sourceDir, installDir, preview, allowedActions, receipt, publication, versionChanged } = st;
    copies.push({ name, state, sourceDir, installDir, preview, allowedActions, readers, versionChanged,
      installedAt: receipt?.installedAt ?? st.previousInstall?.at, installedRef: receipt?.sourceRef,
      sourceRef: publication.sourceRef, tag: publication.tag, rules: publication.rulesHash,
      installedRules: receipt?.hashes.rules, dirty: publication.dirty, pending: publication.pending,
      reason: st.error || st.foreignReason || publication.error || (st.sourceMismatch && receipt?.source) ||
        (st.busy.length ? `占用中 ${st.busy.join(", ")}` : null),
      changes: changedFiles(st), unknown: st.unknown.filter(p => !st.localChanges?.added.includes(p)) });
  }
  return copies;
}

function current({ locationId, name, preview }) {
  const location = findSkillLocation(locationId);
  const repo = discoverRepoSkills().find(s => s.name === name);
  if (!location || !repo) throw conflict("来源或目录未登记");
  const targetRoot = resolveLocationPath(location);
  const skill = resolveSkillDir(repo.dir, { name });
  const st = inspect(targetRoot, name, skill);
  if (!preview || st.preview !== preview) throw conflict("预览已变化，请刷新后重试");
  return { targetRoot, skill, st };
}

export function readCopyDiff(input) {
  const { st } = current(input);
  const path = input.path;
  if (st.kind !== "managed" || st.sourceMismatch || !changedFiles(st).some(f => f.path === path))
    throw conflict("仅可查看已核对的变更文件");
  function side(root, files) {
    const file = files?.find(f => f.path === path);
    if (!file) return null;
    if (file.size > 256 * 1024) return file;
    if (lstatSync(root).isSymbolicLink() || !regular(root, path, false)) throw conflict("路径已变化");
    const bytes = readFileSync(join(root, path));
    if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) throw conflict("文件已变化");
    if (bytes.includes(0)) return file;
    try { return { ...file, text: new TextDecoder("utf8", { fatal: true }).decode(bytes) }; }
    catch { return file; }
  }
  return { path, base: st.receipt.files.find(f => f.path === path),
    source: side(st.sourceDir, st.publication.files), local: side(st.installDir, st.installedFiles) };
}

export function applyCopyAction(input) {
  const { targetRoot, skill, st } = current(input);
  const force = input.action === "replace";
  const mode = force ? "repair" : input.action;
  if (force ? input.confirm !== skill.name || !["local-changed", "both-changed"].includes(st.state)
    : !["repair", "refresh", "restore", "update"].includes(mode) || !st.allowedActions.includes(mode))
    throw conflict("当前状态不允许此操作");
  const result = installSkill({ targetRoot, skill, mode, force, expectedPreview: st.preview });
  if (["blocked", "deferred"].includes(result.action)) throw conflict(result.reasons.join(", "));
  return result;
}
