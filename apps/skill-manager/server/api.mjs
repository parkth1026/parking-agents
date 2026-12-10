/**
 * 技能管理器的业务层：把 scripts/skill-links.mjs（安装核心，CLI 共用）与
 * scripts/agent-registry.mjs（Agent 登记表）组合成界面需要的快照与操作。
 * 不含任何 HTTP 细节，便于直接单测。
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
  copyFileSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  SETS,
  discoverRepoSkills,
  installSkills,
  repoRoot,
  repoSources,
  uninstallSkills,
} from "../../../scripts/skill-links.mjs";
import { declaredDescription, removeSkillEntries, scanSkillDir } from "./skill-ops.mjs";
import { AGENTS, SKILL_LOCATIONS, detectAgent, resolveInstructionPath, resolveLocationPath } from "../../../scripts/agent-registry.mjs";

const PROMPT_READ_LIMIT = 2 * 1024 * 1024;

const httpError = (status, message, code) => Object.assign(new Error(message), { status, code });
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** 备份根目录：可用环境变量重定向（测试用），默认 ~/.parking-agents/backups。 */
export const backupRoot = () => process.env.PARKING_AGENTS_BACKUP_DIR || join(homedir(), ".parking-agents", "backups");

function stamp() {
  const t = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
  return t;
}

function fileMeta(path) {
  const meta = { path, exists: false, isLink: false, realpath: null, size: null, mtime: null, sha256: null };
  try {
    const lst = lstatSync(path);
    meta.isLink = lst.isSymbolicLink();
    const st = statSync(path);
    if (!st.isFile()) return { ...meta, exists: true, error: "不是普通文件" };
    meta.exists = true;
    meta.realpath = realpathSync(path);
    meta.size = st.size;
    meta.mtime = st.mtime.toISOString();
    meta.sha256 = sha256(readFileSync(path));
  } catch (err) {
    if (err.code !== "ENOENT") meta.error = err.message;
    else if (meta.isLink) meta.error = "链接目标不存在";
  }
  return meta;
}

export function buildSnapshot() {
  const repoSkills = discoverRepoSkills().map((skill) => {
    let description = null;
    try {
      description = declaredDescription(readFileSync(join(skill.dir, "SKILL.md"), "utf8")) ?? null;
    } catch {
      // 读不到描述不影响清单
    }
    return { name: skill.name, category: skill.category, dir: skill.dir, description };
  });

  const locations = SKILL_LOCATIONS.map((loc) => {
    const path = resolveLocationPath(loc);
    const scan = scanSkillDir(path, { sources: repoSources });
    return { id: loc.id, label: loc.label, path, shared: Boolean(loc.shared), cliTarget: loc.cliTarget ?? null, ...scan };
  });

  const agents = AGENTS.map((agent) => {
    const detection = detectAgent(agent);
    return {
      id: agent.id,
      name: agent.name,
      detected: detection.detected,
      detectReason: detection.reason,
      skillLocations: agent.skillLocations,
      skillNote: agent.skillNote ?? null,
      promptNote: agent.promptNote ?? null,
      confidence: agent.confidence,
      evidence: agent.evidence ?? [],
      instructionFiles: agent.instructionFiles.map((file) => ({
        id: file.id,
        label: file.label,
        role: file.role ?? "primary",
        note: file.note ?? null,
        ...fileMeta(resolveInstructionPath(agent, file)),
      })),
    };
  });

  return {
    scannedAt: new Date().toISOString(),
    platform: process.platform,
    home: homedir(),
    repo: { root: repoRoot, skills: repoSkills },
    sets: Object.fromEntries(Object.entries(SETS).map(([k, v]) => [k, { excludes: v }])),
    locations,
    agents,
  };
}

function locationById(id) {
  const loc = SKILL_LOCATIONS.find((l) => l.id === id);
  if (!loc) throw httpError(400, `未知技能目录: ${id}`);
  return loc;
}

function captureLogs(fn) {
  const lines = [];
  const push = (...args) => lines.push(args.join(" "));
  const prev = { log: console.log, warn: console.warn, error: console.error };
  console.log = push;
  console.warn = push;
  console.error = push;
  try {
    return { result: fn(), lines };
  } finally {
    Object.assign(console, prev);
  }
}

/**
 * 把本仓技能装进一个或多个技能目录。
 *   skills 给定  → 外科手术式，只动选中项（与 CLI --skills 同义）
 *   skills 缺省  → 整档安装 set（默认 default），会收走套档外的本仓旧链接（与 CLI --set 同义）
 */
export function installToLocations({ locations, skills = null, set = "default", dryRun = false } = {}) {
  if (!Array.isArray(locations) || locations.length === 0) throw httpError(400, "locations 不能为空");
  if (skills !== null && (!Array.isArray(skills) || skills.length === 0)) throw httpError(400, "skills 必须是非空数组或省略");
  if (!(set in SETS)) throw httpError(400, `未知套档: ${set}`);
  return {
    results: locations.map((id) => {
      const loc = locationById(id);
      const { result, lines } = captureLogs(() =>
        installSkills({
          sources: repoSources,
          target: resolveLocationPath(loc),
          labelBase: repoRoot,
          dryRun,
          skillNames: skills,
          excludeCategories: skills ? [] : SETS[set],
        }),
      );
      return { location: id, ...result, log: lines };
    }),
  };
}

/** 从一个技能目录移除指定条目（本仓或外来）；真实目录移到同级 skills-backup-<ts>/。 */
export function removeFromLocation({ location, names, dryRun = false } = {}) {
  if (!Array.isArray(names) || names.length === 0) throw httpError(400, "names 不能为空");
  const loc = locationById(location);
  return { location, ...removeSkillEntries({ target: resolveLocationPath(loc), names, dryRun }) };
}

/** 清掉指定技能目录里所有指向本仓 skills/ 的链接（与 CLI 卸载器同义）。 */
export function uninstallRepoFromLocations({ locations, dryRun = false } = {}) {
  if (!Array.isArray(locations) || locations.length === 0) throw httpError(400, "locations 不能为空");
  return {
    results: locations.map((id) => {
      const loc = locationById(id);
      const { result, lines } = captureLogs(() =>
        uninstallSkills({ sources: repoSources, target: resolveLocationPath(loc), dryRun }),
      );
      return { location: id, ...result, log: lines };
    }),
  };
}

function promptTarget(agentId, fileId) {
  const agent = AGENTS.find((a) => a.id === agentId);
  if (!agent) throw httpError(400, `未知 Agent: ${agentId}`);
  const file = agent.instructionFiles.find((f) => f.id === fileId);
  if (!file) throw httpError(400, `${agent.name} 没有登记文件 ${fileId}`);
  return { agent, file, path: resolveInstructionPath(agent, file) };
}

export function readPrompt({ agentId, fileId }) {
  const { path } = promptTarget(agentId, fileId);
  const meta = fileMeta(path);
  if (!meta.exists) return { ...meta, content: "" };
  if (meta.size > PROMPT_READ_LIMIT) throw httpError(413, `文件超过 ${PROMPT_READ_LIMIT} 字节，拒绝在界面中编辑`);
  return { ...meta, content: readFileSync(path, "utf8").replace(/^\uFEFF/, "") };
}

/**
 * 写入一个登记过的指令文件。
 * 不变量：
 *   - baseSha256 必须等于磁盘当前内容的 sha256（文件不存在时为 null），否则 409，不写入；
 *   - 覆盖前把旧内容复制到 <backupRoot>/prompts/<agentId>/<时间戳>-<文件名>；
 *   - 文件是链接时写到链接目标，链接本身保留；
 *   - 保留原文件的 BOM 与 CRLF 换行风格（浏览器文本框会把换行归一成 LF）；
 *   - 先写同目录临时文件再 rename，进程中断不会留下半截文件。
 */
export function writePrompt({ agentId, fileId, content, baseSha256 = null } = {}) {
  if (typeof content !== "string") throw httpError(400, "content 必须是字符串");
  const { path } = promptTarget(agentId, fileId);
  const before = fileMeta(path);
  if ((before.sha256 ?? null) !== (baseSha256 ?? null)) {
    throw httpError(409, "文件在你打开之后被其他程序改过，已拒绝覆盖。请重新加载后再保存。", "conflict");
  }
  const writePath = before.exists ? before.realpath : path;
  let text = content;
  let backup = null;
  if (before.exists) {
    const raw = readFileSync(writePath);
    const old = raw.toString("utf8");
    const hadBom = old.startsWith("\uFEFF");
    const crlf = /\r\n/.test(old);
    text = text.replace(/\r\n/g, "\n");
    if (crlf) text = text.replace(/\n/g, "\r\n");
    if (hadBom) text = "\uFEFF" + text;
    const dir = join(backupRoot(), "prompts", agentId);
    mkdirSync(dir, { recursive: true });
    backup = join(dir, `${stamp()}-${basename(path)}`);
    copyFileSync(writePath, backup);
  }
  mkdirSync(dirname(writePath), { recursive: true });
  const tmp = join(dirname(writePath), `.${basename(writePath)}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, text, "utf8");
    renameSync(tmp, writePath);
  } finally {
    if (existsSync(tmp)) rmSync(tmp, { force: true });
  }
  return { ...fileMeta(path), backup };
}
