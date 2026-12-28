import { readCopyDiff, applyCopyAction } from "../server/copy-ops.mjs";
import { createHash } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { request } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  AGENTS,
  SKILL_LOCATIONS,
  detectAgent,
  normalizeLocationKey,
  resolveInstructionPath,
  resolveLocationPath,
} from "../../../scripts/agent-registry.mjs";
import { discoverRepoSkills, repoRoot } from "../../../scripts/skill-links.mjs";
import { inspectForeign } from "../../../scripts/skill-install-copy.mjs";
import { isSafeDirEntryName, isValidManagedSkillName, normalizePathForCompare } from "../../../scripts/skill-paths.mjs";
import { Tier1IntegrityError, Tier1SourceError } from "../../../scripts/skill-tier1-fetch.mjs";
import { isPathUnderRepoSources } from "../../../scripts/skill-routing.mjs";
import { validateCatalogAssignments } from "../../../scripts/skill-registration.mjs";
import { removeSkillEntries, scanSkillDir } from "../server/skill-ops.mjs";
import { loadHistoryRecords } from "../server/history.mjs";
import {
  addExternalSourceApi,
  applyAgentSkills,
  applyPresetApi,
  buildSnapshot,
  fixDirectoryIssue,
  importProfileApi,
  inspectForeignEntry,
  installToLocations,
  planAgentSkills,
  previewExternalSourceApi,
  readPrompt,
  removeExternalSourceApi,
  removeForeignEntry,
  removeFromLocation,
  restoreHistoryEntry,
  revealInFileManager,
  savePresetApi,
  uninstallRepoFromLocations,
  updateExternalSourcesApi,
  writePrompt,
} from "../server/api.mjs";
import {
  DEFAULT_MANAGER_PORT,
  classifyServerError,
  probeLiveManagerInstance,
  runtimeStateFilePath,
  startServer,
} from "../server/server.mjs";

function withEnv(patch, fn) {
  const clearedHostEnv = { XDG_CONFIG_HOME: undefined };
  for (const loc of SKILL_LOCATIONS) {
    for (const k of [...(loc.root?.envVars ?? []), ...(loc.root?.envFileVars ?? [])]) {
      clearedHostEnv[k] = undefined;
    }
  }
  for (const agent of AGENTS) {
    for (const k of [...(agent.configRoot?.envVars ?? []), ...(agent.configRoot?.envFileVars ?? [])]) {
      clearedHostEnv[k] = undefined;
    }
  }
  patch = { ...clearedHostEnv, ...patch };
  const saved = {};
  for (const [k, v] of Object.entries(patch)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    const res = fn();
    if (res && typeof res.then === "function") return res.finally(restore);
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

test("agent-registry: 登记表引用完整且环境变量能覆盖根目录", () => {
  const locIds = new Set(SKILL_LOCATIONS.map((l) => l.id));
  for (const agent of AGENTS) {
    assert.ok(
      agent.instructionFiles.length <= 1,
      `${agent.id} 应最多只登记 1 个权威全局指令文件，实际 ${agent.instructionFiles.length}`,
    );
    for (const id of agent.skillLocations) {
      assert.ok(locIds.has(id), `${agent.id} 引用了不存在的 skillLocation: ${id}`);
    }
  }
  const root = mkdtempSync(join(tmpdir(), "sm-reg-"));
  try {
    const customCodex = join(root, "custom-codex");
    mkdirSync(customCodex, { recursive: true });
    withEnv({ PARKING_AGENTS_HOME: root, CODEX_HOME: customCodex }, () => {
      const codex = AGENTS.find((a) => a.id === "codex");
      const codexLoc = SKILL_LOCATIONS.find((l) => l.id === "codex");
      assert.equal(resolveLocationPath(codexLoc), join(customCodex, "skills"));
      assert.equal(resolveInstructionPath(codex, codex.instructionFiles[0]), join(customCodex, "AGENTS.md"));
      assert.equal(detectAgent(codex).detected, true);

      const geminiCli = AGENTS.find((a) => a.id === "gemini-cli");
      const agy = AGENTS.find((a) => a.id === "antigravity");
      assert.equal(
        resolveInstructionPath(geminiCli, geminiCli.instructionFiles[0]),
        resolveInstructionPath(agy, agy.instructionFiles[0]),
        "Gemini CLI 与 Antigravity 应收敛至同一公约数全局指令文件 ~/.gemini/GEMINI.md",
      );
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("skill-links: scanSkillDir 分类完整，removeSkillEntries 安全备份真实目录且不删链接源", () => {
  const root = mkdtempSync(join(tmpdir(), "sm-scan-"));
  try {
    const repoDir = join(root, "repo-skills");
    const repoSkill = join(repoDir, "pub", "my-skill");
    const foreignSkill = join(root, "foreign", "ext-skill");
    const target = join(root, "target", "skills");
    mkdirSync(repoSkill, { recursive: true });
    mkdirSync(foreignSkill, { recursive: true });
    mkdirSync(join(target, "real-skill"), { recursive: true });
    mkdirSync(join(target, "empty-dir"), { recursive: true });
    mkdirSync(join(target, ".trash"), { recursive: true });
    writeFileSync(join(repoSkill, "SKILL.md"), "---\nname: my-skill\ndescription: 本仓测试技能\n---\n");
    writeFileSync(join(foreignSkill, "SKILL.md"), "---\nname: ext-skill\ndescription: 外来测试技能\n---\n");
    writeFileSync(join(target, "real-skill", "SKILL.md"), "---\nname: real-skill\n---\n");
    writeFileSync(join(target, "loose.txt"), "hi");
    writeFileSync(join(target, "_bm_meta.json"), "{}");
    symlinkSync(repoSkill, join(target, "my-skill"), "junction");
    symlinkSync(foreignSkill, join(target, "ext-skill"), "junction");
    symlinkSync(join(root, "does-not-exist"), join(target, "dead-one"), "junction");

    const scan = scanSkillDir(target, { sources: [repoDir] });
    assert.equal(scan.exists, true);
    const byName = Object.fromEntries(scan.entries.map((e) => [e.name, e]));
    assert.equal(byName["my-skill"].kind, "repo-link");
    assert.equal(byName["my-skill"].description, "本仓测试技能");
    assert.equal(byName["ext-skill"].kind, "foreign-link");
    assert.equal(byName["dead-one"].kind, "dead-link");
    assert.equal(byName["real-skill"].kind, "skill-dir");
    assert.equal(byName["empty-dir"].kind, "no-skill-dir");
    assert.equal(byName["loose.txt"].kind, "loose-file");
    assert.equal(byName[".trash"], undefined, "宿主簿记目录不应出现");
    assert.equal(byName["_bm_meta.json"], undefined, "宿主簿记文件不应出现");

    const rmRes = removeSkillEntries({ target, names: ["ext-skill", "real-skill", ".trash", "../escape"] });
    assert.equal(rmRes.failures.length, 2, "宿主簿记条目和非法路径必须被拒绝");
    assert.equal(rmRes.removed.length, 2);
    assert.equal(existsSync(join(target, "ext-skill")), false);
    assert.equal(existsSync(join(foreignSkill, "SKILL.md")), true, "移除外部链接不能删除源目录");
    const backed = rmRes.removed.find((r) => r.name === "real-skill");
    assert.equal(backed.action, "backed-up");
    assert.equal(existsSync(join(backed.backup, "SKILL.md")), true, "真实目录必须完整移入备份");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("api: 技能安装/移除/卸载 与 System Prompt 读写、备份、冲突拦截、BOM/CRLF 保留", () => {
  const root = mkdtempSync(join(tmpdir(), "sm-api-"));
  const backupDir = join(root, "backups");
  try {
    withEnv({ PARKING_AGENTS_HOME: root, PARKING_AGENTS_BACKUP_DIR: backupDir, CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined }, () => {
      mkdirSync(join(root, ".codex"), { recursive: true });
      const snap0 = buildSnapshot();
      assert.ok(snap0.repo.skills.length > 0);
      assert.equal(typeof snap0.backupRootDisplay, "string");
      assert.ok(snap0.backupRootDisplay.length > 0);
      assert.equal(snap0.agents.find((a) => a.id === "codex").detected, true);
      const sampleSkill = snap0.repo.skills.find((s) => s.category && s.category !== "deprecated" && s.category !== "in-progress").name;

      // 单技能安装到共享目录 ~/.agents/skills
      const inst = installToLocations({ locations: ["agents"], skills: [sampleSkill] });
      assert.equal(inst.results[0].failures.length, 0);
      assert.equal(inst.results[0].created.length, 1);

      // 外来链接放入 ~/.agents/skills，验证 uninstallRepo 不误删它
      const foreignSrc = join(root, "ext");
      mkdirSync(foreignSrc, { recursive: true });
      writeFileSync(join(foreignSrc, "SKILL.md"), "---\nname: ext\n---\n");
      symlinkSync(foreignSrc, join(root, ".agents", "skills", "ext"), "junction");

      const uninst = uninstallRepoFromLocations({ locations: ["agents"] });
      assert.equal(uninst.results[0].removed.length, 1);
      assert.equal(existsSync(join(root, ".agents", "skills", "ext")), true);

      // 手动移除外来链接
      const rem = removeFromLocation({ location: "agents", names: ["ext"] });
      assert.equal(rem.failures.length, 0);
      assert.equal(existsSync(join(root, ".agents", "skills", "ext")), false);

      // Prompt: 新建 -> 覆盖（含 BOM + CRLF 保留与备份）-> 过期 sha 冲突 409
      const empty = readPrompt({ agentId: "codex", fileId: "agents-md" });
      assert.equal(empty.exists, false);
      assert.equal(empty.hasContent, false);
      assert.equal(empty.sha256, null);

      const blankSaved = writePrompt({ agentId: "codex", fileId: "agents-md", content: "   \n", baseSha256: null });
      assert.equal(blankSaved.exists, true);
      assert.equal(blankSaved.hasContent, false, "0 字节或纯空白文件不应判定为已有指令内容");
      const snapBlank = buildSnapshot();
      assert.equal(snapBlank.agents.find((a) => a.id === "codex").instructionFiles[0].hasContent, false);

      const created = writePrompt({ agentId: "codex", fileId: "agents-md", content: "第一行\n第二行\n", baseSha256: blankSaved.sha256 });
      assert.equal(created.exists, true);
      assert.equal(created.hasContent, true);
      const snapFilled = buildSnapshot();
      assert.equal(snapFilled.agents.find((a) => a.id === "codex").instructionFiles[0].hasContent, true);
      // 模拟文件原本带 BOM 和 CRLF
      const promptPath = join(root, ".codex", "AGENTS.md");
      writeFileSync(promptPath, "\uFEFFline1\r\nline2\r\n", "utf8");
      const reloaded = readPrompt({ agentId: "codex", fileId: "agents-md" });
      assert.equal(reloaded.content, "line1\r\nline2\r\n");

      const saved = writePrompt({
        agentId: "codex",
        fileId: "agents-md",
        content: "line1\nline2-edited\n",
        baseSha256: reloaded.sha256,
      });
      assert.ok(saved.backup && existsSync(saved.backup), "覆盖前必须写出备份文件");
      const rawAfter = readFileSync(promptPath, "utf8");
      assert.equal(rawAfter, "\uFEFFline1\r\nline2-edited\r\n", "必须保留原文件 BOM 与 CRLF");

      // 用旧 sha 再写一次必须 409 拒绝
      assert.throws(
        () => writePrompt({ agentId: "codex", fileId: "agents-md", content: "stale", baseSha256: reloaded.sha256 }),
        (err) => err.status === 409 && err.code === "conflict",
      );
      assert.equal(readFileSync(promptPath, "utf8"), "\uFEFFline1\r\nline2-edited\r\n", "冲突拒绝后磁盘内容不能被改写");

      // 未登记的 Agent / 文件必须 400 拒绝
      assert.throws(() => readPrompt({ agentId: "codex", fileId: "../../etc/passwd" }), (err) => err.status === 400);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function rawHttp({ port, method = "GET", path = "/", headers = {}, body }) {
  return new Promise((resolvePromise, reject) => {
    const req = request({ hostname: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolvePromise({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test("server: 校验 Host 头防 DNS rebinding、校验会话令牌、正常服务静态页与 API", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-srv-"));
  let srv;
  try {
    await withEnv({ PARKING_AGENTS_HOME: root, PARKING_AGENTS_BACKUP_DIR: join(root, "bak") }, async () => {
      srv = await startServer({ port: 0, open: false });
      const { port, token } = srv;

      // 伪造 Host 头 → 421
      const rebind = await rawHttp({ port, path: "/api/state", headers: { host: "evil.example.com", "x-session-token": token } });
      assert.equal(rebind.status, 421);

      // 无令牌 → 401
      const unauth = await rawHttp({ port, path: "/api/state", headers: { host: `127.0.0.1:${port}` } });
      assert.equal(unauth.status, 401);

      // 正确令牌 → 200
      const ok = await rawHttp({ port, path: "/api/state", headers: { host: `127.0.0.1:${port}`, "x-session-token": token } });
      assert.equal(ok.status, 200);
      const data = JSON.parse(ok.body);
      assert.ok(Array.isArray(data.agents) && data.agents.length >= 14);

      // 若 dist 已构建，首页必须注入会话令牌
      const home = await rawHttp({ port, path: "/", headers: { host: `127.0.0.1:${port}` } });
      assert.equal(home.status, 200);
      assert.ok(home.body.includes(`content="${token}"`), "首页应注入当前会话令牌");
    });
  } finally {
    if (srv) await new Promise((r) => srv.server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("routing & api safety: 拦截路径穿越/非法参数、apply dryRun 零写盘、cliEquivalent 精确包含 --agents、shared-agents 兼容", () => {
  const root = mkdtempSync(join(tmpdir(), "sm-safety-"));
  const backupDir = join(root, "backups");
  try {
    withEnv(
      { PARKING_AGENTS_HOME: root, PARKING_AGENTS_BACKUP_DIR: backupDir, CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined },
      () => {
        const linkType = process.platform === "win32" ? "junction" : "dir";
        const repoSkill = discoverRepoSkills().find((s) => s.name === "ceo-copilot");
        assert.ok(repoSkill);

        // 1. 越界技能名（../outside-link）绝不能穿透父目录或误删仓外上级链接
        const agentsParent = join(root, ".agents");
        const sharedSkills = join(agentsParent, "skills");
        mkdirSync(sharedSkills, { recursive: true });
        const outsideLink = join(root, "outside-link");
        symlinkSync(repoSkill.dir, outsideLink, linkType);

        assert.throws(
          () => planAgentSkills({ verb: "uninstall", agents: ["codex"], skills: ["../outside-link"] }),
          (err) => err.status === 400 && err.code === "bad_request",
        );
        assert.throws(
          () => applyAgentSkills({ verb: "uninstall", agents: ["codex"], skills: ["../outside-link"] }),
          (err) => err.status === 400 && err.code === "bad_request",
        );
        assert.equal(lstatSync(outsideLink).isSymbolicLink(), true, "父目录外的合法链接绝不能被越界移除");

        // 2. 非法参数类型统一返回 400 bad_request（绝不抛出 500 TypeError）
        for (const badPayload of [
          { verb: "install", agents: null, skills: ["ceo-copilot"] },
          { verb: "install", agents: [], skills: ["ceo-copilot"] },
          { verb: "install", agents: ["unknown-agent"], skills: ["ceo-copilot"] },
          { verb: "install", agents: ["codex"], skills: [123] },
          { verb: "sync-set", agents: ["codex"], set: "nonexistent-set" },
        ]) {
          assert.throws(
            () => planAgentSkills(badPayload),
            (err) => err.status === 400 && err.code === "bad_request",
          );
        }
        assert.throws(
          () => applyAgentSkills({ verb: "install", agents: ["codex"], skills: ["ceo-copilot"], dryRun: "false" }),
          (err) => err.status === 400 && err.code === "bad_request",
        );

        // 3. applyAgentSkills({ dryRun: true }) 严禁写盘、严禁污染 history.json
        const dryRes = applyAgentSkills({
          verb: "install",
          agents: ["codex", "claude"],
          skills: ["ceo-copilot"],
          dryRun: true,
        });
        assert.equal(dryRes.dryRun, true);
        assert.equal(dryRes.historyEntry, null);
        assert.equal(existsSync(join(sharedSkills, "ceo-copilot")), false, "dryRun: true 绝不能写入链接");
        assert.equal(existsSync(join(backupDir, "history.json")), false, "dryRun: true 绝不能写入历史");

        // 4. cliEquivalent 始终显式携带 --agents，确保复制执行时同样遵循外来冲突跳过语义
        assert.equal(dryRes.cliEquivalent.exact, true);
        assert.match(dryRes.cliEquivalent.command, /--agents codex,claude\b/);

        // 5. shared-agents 历史 promptId 向后兼容（~/.agents/AGENTS.md）
        const sharedPromptInit = readPrompt({ agentId: "shared-agents", fileId: "agents-md" });
        assert.equal(sharedPromptInit.exists, false);
        const sharedSaved = writePrompt({
          agentId: "shared-agents",
          fileId: "agents-md",
          content: "# Shared Global Instructions\n",
          baseSha256: null,
        });
        assert.equal(sharedSaved.exists, true);
        assert.equal(readPrompt({ agentId: "shared-agents", fileId: "agents-md" }).content, "# Shared Global Instructions\n");

        // 6. Windows 设备前缀与 Linux 大小写敏感归一化
        assert.equal(
          normalizeLocationKey("\\\\?\\C:\\Users\\Demo\\.agents\\skills\\"),
          normalizeLocationKey("C:/Users/Demo/.agents/skills"),
        );
        assert.equal(
          normalizePathForCompare("/home/Alice/Repo/skills", "linux") ===
            normalizePathForCompare("/home/alice/repo/skills", "linux"),
          false,
          "Linux 比较路径必须保留大小写区分",
        );
        assert.equal(
          isPathUnderRepoSources("/home/alice/repo/skills/foo", ["/home/Alice/Repo/skills"], "linux"),
          false,
        );
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fix & restore safety: 错指本仓技能识别与保护、非法修复拒绝、部分恢复冲突原子拦截", () => {
  const root = mkdtempSync(join(tmpdir(), "sm-fix-restore-"));
  const backupDir = join(root, "backups");
  try {
    withEnv(
      { PARKING_AGENTS_HOME: root, PARKING_AGENTS_BACKUP_DIR: backupDir, CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined },
      () => {
        const linkType = process.platform === "win32" ? "junction" : "dir";
        const skills = discoverRepoSkills();
        const shadcn = skills.find((s) => s.name === "shadcn");
        const ceo = skills.find((s) => s.name === "ceo-copilot");
        assert.ok(shadcn && ceo);

        const sharedDir = resolveLocationPath("shared");
        const claudeDir = resolveLocationPath("claude");
        mkdirSync(sharedDir, { recursive: true });
        mkdirSync(claudeDir, { recursive: true });

        // 1. 入口名 shadcn 却链接到本仓 ceo-copilot：必须识别为 broken-link 而非 repo-link（防止误报“已安装”）
        const wrongTargetLink = join(sharedDir, "shadcn");
        symlinkSync(ceo.dir, wrongTargetLink, linkType);
        const scanBefore = scanSkillDir(sharedDir);
        const shadcnRow = scanBefore.entries.find((e) => e.name === "shadcn");
        assert.equal(shadcnRow?.status, "broken-link", "指向错误本仓技能目录的同名入口必须归类为 broken-link");

        assert.throws(() => fixDirectoryIssue({ kind: "broken-link", locationId: "shared", skillName: "shadcn" }),
          (err) => err.status === 400);
        assert.equal(lstatSync(wrongTargetLink).isSymbolicLink(), true);

        assert.throws(
          () => fixDirectoryIssue({ kind: "broken-link", locationId: "shared", skillName: "shadcn" }),
          (err) => err.status === 400,
        );
        assert.throws(
          () => fixDirectoryIssue({ kind: "conflict-takeover", locationId: "shared", skillName: "shadcn" }),
          (err) => err.status === 400,
        );
        assert.throws(
          () => fixDirectoryIssue({ kind: "duplicate-remove", locationId: "shared", skillName: "shadcn" }),
          (err) => err.status === 400,
        );

        // 3. 批量卸载产生多位置恢复记录后，若其中一个位置被新外来目录占用，恢复必须 409 原子拒绝（不部分写盘、不标 restored）
        applyAgentSkills({ verb: "install", installMode: "copy", agents: ["codex", "claude"], skills: ["ceo-copilot"] });
        const uninst = applyAgentSkills({ verb: "uninstall", agents: ["codex", "claude"], skills: ["ceo-copilot"] });
        assert.ok(uninst.historyEntry?.restorable);

        const foreignBlocker = join(claudeDir, "ceo-copilot");
        mkdirSync(foreignBlocker, { recursive: true });
        writeFileSync(join(foreignBlocker, "SKILL.md"), "---\nname: ceo-copilot\n---\nFOREIGN\n", "utf8");

        assert.throws(
          () => restoreHistoryEntry({ historyId: uninst.historyEntry.id }),
          (err) => err.status === 409 && err.code === "restore_conflict",
        );
        assert.equal(existsSync(join(sharedDir, "ceo-copilot")), false, "冲突中止后另一目录不应残留半恢复链接");
        const snapAfterFail = buildSnapshot();
        const histAfterFail = snapAfterFail.history.find((h) => h.id === uninst.historyEntry.id);
        assert.equal(histAfterFail?.restored, false, "恢复失败后历史记录仍保持未恢复，允许排障后再次恢复");

        // 移除阻塞目录后可完整恢复两处链接
        rmSync(foreignBlocker, { recursive: true, force: true });
        const restoredOk = restoreHistoryEntry({ historyId: uninst.historyEntry.id });
        assert.equal(restoredOk.ok, true);
        assert.equal(lstatSync(join(sharedDir, "ceo-copilot")).isSymbolicLink(), false);
        assert.equal(realpathSync(join(claudeDir, "ceo-copilot")), realpathSync(join(sharedDir, "ceo-copilot")), "联接随共享副本一起恢复");
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("server hardening: 畸形 URL 返回 400 不崩服务、图标/原文接口强制 X-Session-Token、静态页带安全响应头", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-hardening-"));
  let srv;
  try {
    await withEnv({ PARKING_AGENTS_HOME: root, PARKING_AGENTS_BACKUP_DIR: join(root, "bak") }, async () => {
      srv = await startServer({ port: 0, open: false });
      const { port, token } = srv;
      const hostHeader = `127.0.0.1:${port}`;

      // 1. 畸形百分号编码 URL 返回 400，且服务继续存活可正常响应
      const malformed = await rawHttp({ port, path: "/%E0%A4%A", headers: { host: hostHeader } });
      assert.equal(malformed.status, 400);

      // 2. 静态首页不得下发 Cookie，且必须携带 X-Frame-Options 与 CSP
      const indexRes = await rawHttp({ port, path: "/", headers: { host: hostHeader } });
      assert.equal(indexRes.status, 200);
      assert.equal(indexRes.headers["set-cookie"], undefined, "不应再通过 Set-Cookie 传递图标鉴权");
      assert.equal(indexRes.headers["x-frame-options"], "DENY");
      assert.match(String(indexRes.headers["content-security-policy"] ?? ""), /frame-ancestors 'none'/);

      // 3. /api/skill-icon 与 /api/skill-doc 无 X-Session-Token（即便伪造 Cookie）一律 401
      const iconNoHeader = await rawHttp({
        port,
        path: "/api/skill-icon?name=shadcn",
        headers: { host: hostHeader, cookie: `sm_icon_tok_${port}=${token}` },
      });
      assert.equal(iconNoHeader.status, 401);

      const iconWithHeader = await rawHttp({
        port,
        path: "/api/skill-icon?name=shadcn",
        headers: { host: hostHeader, "x-session-token": token },
      });
      assert.equal(iconWithHeader.status, 200);

      const docNoHeader = await rawHttp({
        port,
        path: "/api/skill-doc?name=ceo-copilot",
        headers: { host: hostHeader },
      });
      assert.equal(docNoHeader.status, 401);

      const docWithHeader = await rawHttp({
        port,
        path: "/api/skill-doc?name=ceo-copilot",
        headers: { host: hostHeader, "x-session-token": token },
      });
      assert.equal(docWithHeader.status, 200);
      const docJson = JSON.parse(docWithHeader.body);
      assert.equal(docJson.name, "ceo-copilot");
      assert.ok(docJson.content.includes("ceo-copilot"));
      assert.ok(repoRoot.length > 0);
    });
  } finally {
    if (srv) await new Promise((r) => srv.server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("revealInFileManager & POST /api/fs/reveal: 白名单目录定位、父目录回退与非法路径拦截", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-reveal-"));
  const backupDir = join(root, "backups");
  let srv = null;
  try {
    await withEnv(
      {
        PARKING_AGENTS_HOME: root,
        PARKING_AGENTS_BACKUP_DIR: backupDir,
        PARKING_AGENTS_NO_OPEN: "1",
      },
      async () => {
        // 1. 目录尚未创建时自动回退到最近存在的父目录
        const missingLoc = revealInFileManager({ kind: "location", locationId: "shared", dryRun: true });
        assert.equal(missingLoc.ok, true);
        assert.equal(missingLoc.mode, "open-dir");
        assert.equal(missingLoc.fallbackParent, true);
        assert.equal(missingLoc.openedPath, root);

        // 2. 安装技能后，按 skillName 定位应切换为 select 模式指向该链接
        applyAgentSkills({ verb: "install", agents: ["codex"], skills: ["ceo-copilot"] });
        const existingEntry = revealInFileManager({
          kind: "location",
          locationId: "shared",
          skillName: "ceo-copilot",
          dryRun: true,
        });
        assert.equal(existingEntry.mode, "select");
        assert.equal(existingEntry.fallbackParent, false);
        assert.equal(existingEntry.openedPath, join(root, ".agents", "skills", "ceo-copilot"));

        // 3. 本仓技能目录定位与未知技能 404
        const repoReveal = revealInFileManager({ kind: "repo-skill", skillName: "ceo-copilot", dryRun: true });
        assert.equal(repoReveal.mode, "open-dir");
        assert.equal(repoReveal.fallbackParent, false);
        assert.throws(
          () => revealInFileManager({ kind: "repo-skill", skillName: "nonexistent-skill-xyz", dryRun: true }),
          (err) => err.status === 404,
        );

        // 4. 指令文件：未创建回退父目录，创建后 select
        const missingPrompt = revealInFileManager({
          kind: "prompt",
          agentId: "codex",
          fileId: "agents-md",
          dryRun: true,
        });
        assert.equal(missingPrompt.fallbackParent, true);
        writePrompt({ agentId: "codex", fileId: "agents-md", content: "# Rule\n", baseSha256: null });
        const existingPrompt = revealInFileManager({
          kind: "prompt",
          agentId: "codex",
          fileId: "agents-md",
          dryRun: true,
        });
        assert.equal(existingPrompt.mode, "select");
        assert.equal(existingPrompt.fallbackParent, false);

        // 5. 白名单拦截：任意路径/路径穿越/未知 kind 必须 400
        assert.throws(
          () => revealInFileManager({ kind: "location", locationId: "C:/Windows/System32", dryRun: true }),
          (err) => err.status === 400,
        );
        assert.throws(
          () => revealInFileManager({ kind: "location", locationId: "shared", skillName: "../etc", dryRun: true }),
          (err) => err.status === 400,
        );
        assert.throws(
          () => revealInFileManager({ kind: "arbitrary", path: "C:/Windows", dryRun: true }),
          (err) => err.status === 400,
        );

        // 6. HTTP 层校验 X-Session-Token 与正常 JSON 返回
        srv = await startServer({ port: 0, open: false });
        const body = JSON.stringify({ kind: "backup-root" });
        const res = await new Promise((resolvePromise, reject) => {
          const req = request(
            {
              host: "127.0.0.1",
              port: srv.port,
              path: "/api/fs/reveal",
              method: "POST",
              headers: {
                host: `127.0.0.1:${srv.port}`,
                "x-session-token": srv.token,
                "content-type": "application/json",
                "content-length": Buffer.byteLength(body),
              },
            },
            (r) => {
              const chunks = [];
              r.on("data", (c) => chunks.push(c));
              r.on("end", () => resolvePromise({ status: r.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
            },
          );
          req.on("error", reject);
          req.end(body);
        });
        assert.equal(res.status, 200);
        assert.equal(res.json.ok, true);
      },
    );
  } finally {
    if (srv) await new Promise((r) => srv.server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("catalog integrity: 正式技能 100% 归入套装或单技能分类、无重复或悬空引用、零脚手架废话泄露", () => {
  const catalogPath = join(repoRoot, "config", "catalog.json");
  assert.equal(existsSync(catalogPath), true, "缺少 config/catalog.json");
  const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
  assert.equal(Array.isArray(catalog.suites) && catalog.suites.length === 5, true, "catalog.json 应定义 5 套核心套装");
  assert.equal(Array.isArray(catalog.categories) && catalog.categories.length === 6, true, "catalog.json 应定义 6 大业务分类");

  const allSkills = discoverRepoSkills();
  const formalNames = new Set(
    allSkills.filter((s) => s.category !== "deprecated" && s.category !== "in-progress").map((s) => s.name),
  );

  const assignmentProblems = validateCatalogAssignments(catalog, allSkills);
  assert.deepEqual(
    assignmentProblems,
    [],
    `config/catalog.json 归属校验失败:\n${assignmentProblems.join("\n")}`,
  );

  const snap = buildSnapshot();
  const placeholderRe = /^Create and use the .+ skill\.?$/i;
  for (const sk of snap.repo.skills) {
    const summary = (sk.summary ?? sk.shortDescription ?? "").trim();
    assert.ok(summary.length >= 8, `技能 ${sk.name} 缺少有效展示摘要`);
    assert.equal(placeholderRe.test(summary), false, `技能 ${sk.name} 泄露了脚手架占位语: ${summary}`);
  }
  for (const recName of snap.catalog.recommended?.skills ?? []) {
    assert.equal(formalNames.has(recName), true, `推荐清单包含非正式或不存在的技能: ${recName}`);
  }
});

test("frontend typecheck: apps/skill-manager 前端 TypeScript 契约零类型漂移", (t) => {
  const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const tscBin = join(appDir, "node_modules", "typescript", "bin", "tsc");
  if (!existsSync(tscBin)) {
    t.skip("apps/skill-manager/node_modules 未安装，跳过前端 tsc 检查");
    return;
  }
  const res = spawnSync(process.execPath, [tscBin, "--noEmit", "-p", join(appDir, "tsconfig.json")], {
    cwd: appDir,
    encoding: "utf8",
  });
  assert.equal(res.status, 0, `apps/skill-manager tsc --noEmit 失败:\n${res.stdout}\n${res.stderr}`);
});

test("server port fallback: 固定首选端口定义合法，占用且开启 fallbackOnBusy 时自动回退可用端口", async () => {
  assert.equal(DEFAULT_MANAGER_PORT, 18420);
  const srv1 = await startServer({ port: 0, open: false });
  let srv2 = null;
  try {
    await assert.rejects(
      () => startServer({ port: srv1.port, fallbackOnBusy: false, open: false }),
      (err) => err.code === "EADDRINUSE",
    );
    srv2 = await startServer({ port: srv1.port, fallbackOnBusy: true, open: false });
    assert.notEqual(srv2.port, srv1.port, "端口占用且 fallbackOnBusy=true 时应自动回退到新可用端口");
    assert.ok(srv2.port > 0);
  } finally {
    if (srv2) await new Promise((r) => srv2.server.close(r));
    await new Promise((r) => srv1.server.close(r));
  }
});

test("frontend biome lint: apps/skill-manager 静态代码检查零错误", (t) => {
  const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const biomeBin = join(appDir, "node_modules", "@biomejs", "biome", "bin", "biome");
  if (!existsSync(biomeBin)) {
    t.skip("apps/skill-manager/node_modules/@biomejs/biome 未安装，跳过 biome lint");
    return;
  }
  const res = spawnSync(
    process.execPath,
    [biomeBin, "lint", "src", "server", "scripts", "test", "e2e"],
    { cwd: appDir, encoding: "utf8" },
  );
  assert.equal(res.status, 0, `apps/skill-manager biome lint 失败:\n${res.stdout}\n${res.stderr}`);
});

test("runtime lockfile & /api/health: 记录单实例存活状态、拒绝非法 Host 并在关闭后自动清理", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-runtime-lock-"));
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  try {
    await withEnv({ PARKING_AGENTS_HOME: home }, async () => {
      const lockPath = runtimeStateFilePath(home);
      assert.equal(existsSync(lockPath), false);
      assert.equal(await probeLiveManagerInstance(home), null);

      const srv = await startServer({ port: 0, open: false, trackRuntime: true });
      try {
        assert.equal(existsSync(lockPath), true, "启用 trackRuntime 时应写出 skill-manager-runtime.json");
        const rawRecord = JSON.parse(readFileSync(lockPath, "utf8"));
        assert.equal(rawRecord.pid, process.pid);
        assert.equal(rawRecord.port, srv.port);
        assert.equal(Object.hasOwn(rawRecord, "token"), false, "运行时锁文件绝不能落盘会话令牌");

        // 非法 Host 访问 /api/health 必须返回 421 防 DNS rebinding
        const badHostStatus = await new Promise((resolvePromise, reject) => {
          const req = request(
            {
              host: "127.0.0.1",
              port: srv.port,
              path: "/api/health",
              method: "GET",
              headers: { host: "evil.example.com" },
            },
            (res) => {
              res.resume();
              res.on("end", () => resolvePromise(res.statusCode));
            },
          );
          req.on("error", reject);
          req.end();
        });
        assert.equal(badHostStatus, 421);

        const live = await probeLiveManagerInstance(home);
        assert.ok(live, "probeLiveManagerInstance 应探测到存活实例");
        assert.equal(live.port, srv.port);
        assert.equal(live.pid, process.pid);
      } finally {
        await new Promise((r) => srv.server.close(r));
      }

      assert.equal(existsSync(lockPath), false, "服务关闭后应自动清理运行时锁文件");
      assert.equal(await probeLiveManagerInstance(home), null);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("copy: 拒绝过期预览和越界读取，仅允许显式备份后单项替换", () => {
  const home = mkdtempSync(join(tmpdir(), "sm-copy-"));
  try {
    withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: join(home, "backups") }, () => {
      const name = "ceo-copilot";
      const req = { installMode: "copy", agents: ["codex"], skills: [name] };
      const target = join(home, ".agents", "skills", name);
      const file = join(target, "SKILL.md");
      const initial = planAgentSkills(req);
      const installed = applyAgentSkills({ ...req, previews: initial.previews });
      assert.deepEqual(installed.targets[0].created, [name]);
      const original = readFileSync(file);
      const removal = { ...req, verb: "uninstall", onlyKeys: [initial.targets[0].key] };
      const plan = planAgentSkills(removal);
      writeFileSync(file, "preserve");
      assert.throws(
        () => applyAgentSkills({ ...removal, previews: plan.previews }),
        (err) => err.status === 409 && err.code === "preview_changed",
      );
      assert.equal(readFileSync(file, "utf8"), "preserve");
      assert.equal(removeFromLocation({ location: "shared", names: [name] }).failures.length, 1);
      const copy = () => buildSnapshot().locations.find(l => l.id === "shared").copies.find(c => c.name === name);
      const { state, preview } = copy();
      assert.equal(state, "local-changed");
      const ref = { name, locationId: "shared", preview };
      assert.throws(() => readCopyDiff({ ...ref, path: "../SKILL.md" }), { status: 409 });
      assert.throws(() => readCopyDiff({ ...ref, path: ".skill-receipt.json" }), { status: 409 });
      const diff = readCopyDiff({ ...ref, path: "SKILL.md" });
      assert.equal(diff.base.text, undefined);
      assert.equal(diff.local.text, "preserve");
      assert.equal(diff.source.text, original.toString());
      assert.throws(() => applyCopyAction({ ...ref, action: "replace" }), { status: 409 });
      writeFileSync(file, "newer edit");
      assert.throws(() => applyCopyAction({ ...ref, action: "replace", confirm: name }), { status: 409 });
      const result = applyCopyAction({ ...ref, preview: copy().preview, action: "replace", confirm: name });
      assert.equal(readFileSync(join(result.backup, "SKILL.md"), "utf8"), "newer edit");
      assert.ok(result.backup.startsWith(join(home, "backups", "skills", "shared")), "单副本替换备份必须落入配置备份根目录");
      assert.deepEqual(readFileSync(file), original);
      assert.equal(copy().state, "synced");

      // 单副本替换必须写入可恢复历史，并支持一键恢复原本地修改副本
      const snapAfterReplace = buildSnapshot();
      const replaceHist = snapAfterReplace.history.find((h) => h.verb === "copy-replace");
      assert.ok(replaceHist?.restorable, "单副本备份并替换应写入可恢复历史记录");
      const restoredReplace = restoreHistoryEntry({ historyId: replaceHist.id });
      assert.equal(restoredReplace.ok, true);
      assert.equal(readFileSync(file, "utf8"), "newer edit");
      assert.equal(copy().state, "local-changed");

      // 已退役且带本地修改的受管副本（uu-cli）支持查看本地差异、备份归档移除与一键恢复
      const uuDir = join(home, ".agents", "skills", "uu-cli");
      mkdirSync(uuDir, { recursive: true });
      const uuBase = "---\nname: uu-cli\ndescription: retired fixture\n---\n";
      const uuSha = createHash("sha256").update(Buffer.from(uuBase)).digest("hex");
      const uuArt = "sha256:" + createHash("sha256").update(`SKILL.md\0${uuSha}\n`).digest("hex");
      writeFileSync(
        join(uuDir, ".skill-receipt.json"),
        JSON.stringify({
          schemaVersion: 1,
          installer: "parking-agents/skill-install-copy",
          name: "uu-cli",
          tier: 3,
          source: "parking-agents:skills/pub/uu-cli",
          sourceRef: "0914170",
          target: { root: join(home, ".agents", "skills"), host: null },
          hashes: { upstream: null, rules: null, artifact: uuArt },
          files: [{ path: "SKILL.md", size: Buffer.byteLength(uuBase), sha256: uuSha }],
          included: [],
          excluded: [],
          installedAt: new Date().toISOString(),
        }),
      );
      writeFileSync(join(uuDir, "SKILL.md"), uuBase + "\nmy retired note\n");
      const uuCopy = () => buildSnapshot().locations.find((l) => l.id === "shared").copies.find((c) => c.name === "uu-cli");
      assert.equal(uuCopy().retired, true);
      assert.equal(uuCopy().state, "local-changed");
      const uuDiff = readCopyDiff({ locationId: "shared", name: "uu-cli", preview: uuCopy().preview, path: "SKILL.md" });
      assert.equal(uuDiff.source, null);
      assert.match(uuDiff.local.text, /my retired note/);
      const archived = applyCopyAction({
        locationId: "shared",
        name: "uu-cli",
        preview: uuCopy().preview,
        action: "archive",
        confirm: "uu-cli",
      });
      assert.equal(archived.action, "archived");
      assert.equal(existsSync(uuDir), false);
      assert.ok(archived.historyEntry?.restorable);
      restoreHistoryEntry({ historyId: archived.historyEntry.id });
      assert.match(readFileSync(join(uuDir, "SKILL.md"), "utf8"), /my retired note/);

      // 恢复后再次手工删掉目录：现役技能应进入 install-missing（而非 absent）
      rmSync(target, { recursive: true, force: true });
      assert.equal(copy().state, "install-missing");
      applyCopyAction({ locationId: "shared", name, preview: copy().preview, action: "restore" });
      assert.equal(copy().state, "synced");

      // 备份并替换保留 preservedUserFiles（anti-ai-writing-kit-zh/skill-customized.md），且即使外部备份目录不可写也回退保留可恢复历史
      const kitName = "anti-ai-writing-kit-zh";
      const kitPlan = planAgentSkills({ installMode: "copy", agents: ["codex"], skills: [kitName] });
      applyAgentSkills({ installMode: "copy", agents: ["codex"], skills: [kitName], previews: kitPlan.previews });
      const kitTarget = join(home, ".agents", "skills", kitName);
      writeFileSync(join(kitTarget, "skill-customized.md"), "custom-style-rules\n");
      writeFileSync(join(kitTarget, "SKILL.md"), "modified kit doc\n");
      const kitCopy = () => buildSnapshot().locations.find((l) => l.id === "shared").copies.find((c) => c.name === kitName);
      // 用普通文件占住 backups/skills 使外部归档目录移动失败，验证不会抛 500 且仍保留 .skill-install/backup 恢复入口
      const blockedSkillsBackupPath = join(home, "backups", "skills");
      rmSync(blockedSkillsBackupPath, { recursive: true, force: true });
      writeFileSync(blockedSkillsBackupPath, "blocker-file");
      const kitReplaced = applyCopyAction({
        locationId: "shared",
        name: kitName,
        preview: kitCopy().preview,
        action: "replace",
        confirm: kitName,
      });
      assert.equal(readFileSync(join(kitTarget, "skill-customized.md"), "utf8"), "custom-style-rules\n");
      assert.ok(kitReplaced.backup.includes(".skill-install"), "外部备份移动受阻时应保留同卷 .skill-install/backup 备份");
      assert.ok(kitReplaced.historyEntry?.restorable, "备份移动受阻时仍须记录可恢复历史");

      // 若替换后当前副本又被改动（包括修改白名单定制文件），自动恢复应返回 409 拒绝覆盖
      writeFileSync(join(kitTarget, "skill-customized.md"), "newer custom rules after replace\n");
      assert.throws(() => restoreHistoryEntry({ historyId: kitReplaced.historyEntry.id }), { status: 409 });
      writeFileSync(join(kitTarget, "skill-customized.md"), "custom-style-rules\n");

      // 若备份被篡改为普通文件，恢复应返回 409 且不破坏当前安装目录
      const savedBackup = kitReplaced.backup + "-saved";
      mkdirSync(savedBackup, { recursive: true });
      for (const entry of ["SKILL.md", "skill-customized.md", ".skill-receipt.json"]) {
        if (existsSync(join(kitReplaced.backup, entry))) {
          writeFileSync(join(savedBackup, entry), readFileSync(join(kitReplaced.backup, entry)));
        }
      }
      rmSync(kitReplaced.backup, { recursive: true, force: true });
      writeFileSync(kitReplaced.backup, "evil regular file");
      assert.throws(() => restoreHistoryEntry({ historyId: kitReplaced.historyEntry.id }), { status: 409 });
      assert.equal(lstatSync(kitTarget).isDirectory(), true);

      // 若备份已不存在，恢复返回 404
      rmSync(kitReplaced.backup, { force: true });
      assert.throws(() => restoreHistoryEntry({ historyId: kitReplaced.historyEntry.id }), { status: 404 });
      rmSync(savedBackup, { recursive: true, force: true });
      rmSync(blockedSkillsBackupPath, { force: true });

      // 第三方已退役副本（unslop）标记 isOwn=false，混合卸载（现役 + 退役）仍允许恢复现役副本
      const unslopDir = join(home, ".agents", "skills", "unslop");
      mkdirSync(unslopDir, { recursive: true });
      const unslopBody = "---\nname: unslop\n---\n";
      const unslopSha = createHash("sha256").update(Buffer.from(unslopBody)).digest("hex");
      const unslopArt = "sha256:" + createHash("sha256").update(`SKILL.md\0${unslopSha}\n`).digest("hex");
      writeFileSync(join(unslopDir, "SKILL.md"), unslopBody);
      writeFileSync(
        join(unslopDir, ".skill-receipt.json"),
        JSON.stringify({
          schemaVersion: 1,
          installer: "parking-agents/skill-install-copy",
          name: "unslop",
          tier: 2,
          source: "parking-agents:skills/third-party/unslop/unslop",
          sourceRef: "abcdef1",
          target: { root: join(home, ".agents", "skills"), host: null },
          hashes: { upstream: "abcdef1", rules: "1234", artifact: unslopArt },
          files: [{ path: "SKILL.md", size: Buffer.byteLength(unslopBody), sha256: unslopSha }],
          included: [],
          excluded: [],
          installedAt: new Date().toISOString(),
        }),
      );
      const snapWithUnslop = buildSnapshot();
      const unslopCopy = snapWithUnslop.locations.find((l) => l.id === "shared").copies.find((c) => c.name === "unslop");
      assert.equal(unslopCopy.retired, true);
      assert.equal(unslopCopy.isOwn, false);

      const mixedUninstall = applyAgentSkills({
        verb: "uninstall",
        agents: ["codex"],
        skills: [name, "unslop"],
      });
      assert.equal(mixedUninstall.historyEntry?.restorable, true);
      assert.match(mixedUninstall.historyEntry?.summary ?? "", /已退役副本仓库无源不可恢复/);
      restoreHistoryEntry({ historyId: mixedUninstall.historyEntry.id });
      assert.equal(existsSync(join(target, "SKILL.md")), true);
      assert.equal(existsSync(unslopDir), false);
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("Issue #269 HTTP API: GET /api/foreign/inspect, POST /api/foreign/adopt, POST /api/foreign/remove & post-adopt /api/state", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-foreign-269-"));
  const home = join(root, "home");
  const backupDir = join(root, "backups");
  const extDir = join(root, "external-plugin", "ext-link-skill");
  let srv;
  try {
    await withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: backupDir }, async () => {
      const sharedDir = join(home, ".agents", "skills");
      const claudeDir = join(home, ".claude", "skills");
      mkdirSync(sharedDir, { recursive: true });
      mkdirSync(claudeDir, { recursive: true });
      mkdirSync(extDir, { recursive: true });

      const extSkillMd = "---\nname: ext-link-skill\ndescription: External plugin skill\n---\n# Ext Plugin\n";
      writeFileSync(join(extDir, "SKILL.md"), extSkillMd, "utf8");
      writeFileSync(join(extDir, "index.mjs"), "export default 1;\n", "utf8");
      const linkType = process.platform === "win32" ? "junction" : "dir";
      symlinkSync(extDir, join(sharedDir, "ext-link-skill"), linkType);

      const rawForeignDir = join(claudeDir, "custom-dir-skill");
      mkdirSync(rawForeignDir, { recursive: true });
      writeFileSync(
        join(rawForeignDir, "SKILL.md"),
        "---\nname: custom-dir-skill\ndescription: Handcrafted skill\n---\nCustom body\n",
        "utf8",
      );

      const removableDir = join(sharedDir, "to-backup-remove");
      mkdirSync(removableDir, { recursive: true });
      writeFileSync(join(removableDir, "SKILL.md"), "---\nname: to-backup-remove\n---\nremove me\n", "utf8");

      srv = await startServer({ port: 0, open: false });
      const { port, token } = srv;
      const authHeaders = { host: `127.0.0.1:${port}`, "x-session-token": token };
      const jsonHeaders = { ...authHeaders, "content-type": "application/json" };

      // 1. Auth & whitelist guards on /api/foreign/inspect
      const unauth = await rawHttp({
        port,
        path: "/api/foreign/inspect?locationId=shared&name=ext-link-skill",
        headers: { host: `127.0.0.1:${port}` },
      });
      assert.equal(unauth.status, 401);

      const badLoc = await rawHttp({
        port,
        path: "/api/foreign/inspect?locationId=evil-loc&name=ext-link-skill",
        headers: authHeaders,
      });
      assert.equal(badLoc.status, 400);

      const badName = await rawHttp({
        port,
        path: "/api/foreign/inspect?locationId=shared&name=../escape",
        headers: authHeaders,
      });
      assert.equal(badName.status, 400);

      // 2. Inspect foreign-link
      const inspectRes = await rawHttp({
        port,
        path: "/api/foreign/inspect?locationId=shared&name=ext-link-skill",
        headers: authHeaders,
      });
      assert.equal(inspectRes.status, 200, inspectRes.body);
      const inspected = JSON.parse(inspectRes.body);
      assert.equal(inspected.kind, "foreign-link");
      assert.equal(inspected.adoptable, true);
      assert.equal(inspected.declaredName, "ext-link-skill");
      assert.equal(inspected.description, "External plugin skill");
      assert.equal(inspected.skillMdText, extSkillMd);
      assert.equal(inspected.files.length, 2);
      assert.ok(inspected.totalBytes > 0);
      assert.match(inspected.preview, /^sha256:[a-f0-9]{64}$/);

      // 3. Stale preview on POST /api/foreign/adopt returns 409 without mutating disk
      const staleAdopt = await rawHttp({
        port,
        method: "POST",
        path: "/api/foreign/adopt",
        headers: jsonHeaders,
        body: JSON.stringify({
          locationId: "shared",
          name: "ext-link-skill",
          preview: `sha256:${"0".repeat(64)}`,
        }),
      });
      assert.equal(staleAdopt.status, 409, staleAdopt.body);
      assert.equal(lstatSync(join(sharedDir, "ext-link-skill")).isSymbolicLink(), true);

      // 4. Valid POST /api/foreign/adopt converts link to physical copy while preserving external folder byte-for-byte
      const adoptRes = await rawHttp({
        port,
        method: "POST",
        path: "/api/foreign/adopt",
        headers: jsonHeaders,
        body: JSON.stringify({
          locationId: "shared",
          name: "ext-link-skill",
          preview: inspected.preview,
        }),
      });
      assert.equal(adoptRes.status, 200, adoptRes.body);
      const adoptedBody = JSON.parse(adoptRes.body);
      assert.equal(adoptedBody.ok, true);
      assert.equal(adoptedBody.action, "adopted");
      assert.ok(adoptedBody.historyEntry?.id);
      assert.equal(lstatSync(join(sharedDir, "ext-link-skill")).isSymbolicLink(), false);
      assert.equal(lstatSync(join(sharedDir, "ext-link-skill")).isDirectory(), true);
      assert.equal(existsSync(join(extDir, ".skill-receipt.json")), false, "external folder must remain untouched");
      assert.equal(readFileSync(join(extDir, "SKILL.md"), "utf8"), extSkillMd);

      // Also adopt foreign-dir in claude
      const inspectDirRes = await rawHttp({
        port,
        path: "/api/foreign/inspect?locationId=claude&name=custom-dir-skill",
        headers: authHeaders,
      });
      assert.equal(inspectDirRes.status, 200);
      const dirInspected = JSON.parse(inspectDirRes.body);
      assert.equal(dirInspected.kind, "foreign-dir");
      assert.equal(dirInspected.adoptable, true);

      const adoptDirRes = await rawHttp({
        port,
        method: "POST",
        path: "/api/foreign/adopt",
        headers: jsonHeaders,
        body: JSON.stringify({
          locationId: "claude",
          name: "custom-dir-skill",
          preview: dirInspected.preview,
        }),
      });
      assert.equal(adoptDirRes.status, 200, adoptDirRes.body);

      // 5. Safe backup removal via POST /api/foreign/remove + history restore
      const inspectRemRes = await rawHttp({
        port,
        path: "/api/foreign/inspect?locationId=shared&name=to-backup-remove",
        headers: authHeaders,
      });
      const remInspected = JSON.parse(inspectRemRes.body);
      const removeRes = await rawHttp({
        port,
        method: "POST",
        path: "/api/foreign/remove",
        headers: jsonHeaders,
        body: JSON.stringify({
          locationId: "shared",
          name: "to-backup-remove",
          preview: remInspected.preview,
        }),
      });
      assert.equal(removeRes.status, 200, removeRes.body);
      const removedBody = JSON.parse(removeRes.body);
      assert.equal(removedBody.ok, true);
      assert.ok(removedBody.backup?.includes("skills-backup-"));
      assert.equal(existsSync(join(sharedDir, "to-backup-remove")), false);
      assert.equal(existsSync(join(removedBody.backup, "SKILL.md")), true);
      assert.equal(removedBody.historyEntry?.restorable, true);

      // 6. Post-adopt GET /api/state shows synced managed copies (NOT unavailable)
      const stateRes = await rawHttp({ port, path: "/api/state", headers: authHeaders });
      assert.equal(stateRes.status, 200);
      const snap = JSON.parse(stateRes.body);
      const sharedLoc = snap.locations.find((l) => l.id === "shared");
      const extCopy = sharedLoc.copies.find((c) => c.name === "ext-link-skill");
      assert.ok(extCopy, "adopted skill must appear in location.copies");
      assert.equal(extCopy.state, "synced");
      assert.equal(extCopy.isOwn, false);
      assert.equal(extCopy.isLocalAdopted, true);
      assert.equal(extCopy.reason, null);
      const extEntry = sharedLoc.entries.find((e) => e.name === "ext-link-skill");
      assert.equal(extEntry.status, "managed");

      // Restore the backed-up foreign directory via POST /api/history/restore
      const restoreRes = await rawHttp({
        port,
        method: "POST",
        path: "/api/history/restore",
        headers: jsonHeaders,
        body: JSON.stringify({ historyId: removedBody.historyEntry.id }),
      });
      assert.equal(restoreRes.status, 200, restoreRes.body);
      assert.equal(existsSync(join(sharedDir, "to-backup-remove", "SKILL.md")), true);
    });
  } finally {
    if (srv) await new Promise((r) => srv.server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("Issue #263 AC-4: GET /api/state exposes catalog.delegated pstack-orca with host detection and blocks routed install writes", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-delegated-263-"));
  const home = join(root, "home");
  mkdirSync(join(home, ".codex"), { recursive: true });
  let srv;
  try {
    await withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: join(root, "bak") }, async () => {
      srv = await startServer({ port: 0, open: false });
      const { port, token } = srv;
      const authHeaders = { host: `127.0.0.1:${port}`, "x-session-token": token };

      // 1. Before probePath exists -> detected: false
      const res0 = await rawHttp({ port, path: "/api/state", headers: authHeaders });
      assert.equal(res0.status, 200, res0.body);
      const snap0 = JSON.parse(res0.body);
      assert.equal(snap0.catalog.suites.length, 5);
      assert.equal(snap0.catalog.categories.length, 6);
      assert.ok(Array.isArray(snap0.catalog.delegated), "catalog.delegated must be an array");
      const pstack0 = snap0.catalog.delegated.find((d) => d.id === "pstack-orca");
      assert.ok(pstack0, "pstack-orca must be registered in catalog.delegated");
      assert.equal(pstack0.name, "pstack-orca");
      assert.equal(pstack0.state, "delegated");
      assert.equal(pstack0.detected, false);
      assert.equal(pstack0.url, "https://github.com/parkth1026/pstack-orca");
      assert.match(pstack0.installHint, /pstack-orca/);

      // 2. Create ~/.parkth1026-pstack-orca/releases -> detected: true
      mkdirSync(join(home, ".parkth1026-pstack-orca", "releases"), { recursive: true });
      const res1 = await rawHttp({ port, path: "/api/state", headers: authHeaders });
      assert.equal(res1.status, 200);
      const snap1 = JSON.parse(res1.body);
      const pstack1 = snap1.catalog.delegated.find((d) => d.id === "pstack-orca");
      assert.equal(pstack1.detected, true);
      assert.equal(pstack1.detectedDisplay, "~/.parkth1026-pstack-orca/releases");

      // 3. Attempting to install pstack-orca never writes any directory on disk
      assert.throws(
        () => applyAgentSkills({ verb: "install", agents: ["codex"], skills: ["pstack-orca"] }),
        (err) => err.status === 400 && /委托|delegated|pstack-orca/i.test(err.message),
      );
      assert.equal(existsSync(join(home, ".agents", "skills", "pstack-orca")), false);
      assert.equal(existsSync(join(home, ".parkth1026-pstack-orca", "releases", ".skill-receipt.json")), false);
    });
  } finally {
    if (srv) await new Promise((r) => srv.server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("Issue #272 Web API: /api/sources preview, add (409 collision block), update (AC-4 local edit protection), remove & /api/state externalSources", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-ext-sources-272-"));
  const home = join(root, "home");
  const gitHostRoot = join(root, "git-host");
  const workDir = join(root, "work-repo");
  const bareDir = join(gitHostRoot, "weborg", "web-pack.git");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(workDir, { recursive: true });
  mkdirSync(bareDir, { recursive: true });

  const cleanGit = (cwd, args) =>
    execFileSync("git", ["-C", cwd, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      encoding: "utf8",
      windowsHide: true,
    });

  cleanGit(bareDir, ["init", "--bare"]);
  cleanGit(workDir, ["init"]);
  cleanGit(workDir, ["config", "core.autocrlf", "false"]);
  cleanGit(workDir, ["config", "user.email", "web272@example.com"]);
  cleanGit(workDir, ["config", "user.name", "Web 272"]);

  mkdirSync(join(workDir, "skills", "ext-web-skill", "scripts"), { recursive: true });
  writeFileSync(
    join(workDir, "skills", "ext-web-skill", "SKILL.md"),
    [
      "---",
      "name: ext-web-skill",
      "description: External web workbench skill v1",
      "---",
      "# Web Skill v1",
      "Uses WebFetch and AskUserQuestion in instructions.",
      "",
    ].join("\n"),
  );
  writeFileSync(join(workDir, "skills", "ext-web-skill", "scripts", "build.sh"), "#!/usr/bin/env sh\necho v1\n");
  cleanGit(workDir, ["add", "."]);
  cleanGit(workDir, ["commit", "-m", "v1"]);
  const c1 = cleanGit(workDir, ["rev-parse", "HEAD"]).trim();
  cleanGit(workDir, ["remote", "add", "origin", bareDir]);
  cleanGit(workDir, ["push", "origin", "HEAD:refs/heads/main"]);
  cleanGit(bareDir, ["symbolic-ref", "HEAD", "refs/heads/main"]);

  const clashDir = join(root, "clash-ceo");
  mkdirSync(clashDir, { recursive: true });
  writeFileSync(join(clashDir, "SKILL.md"), "---\nname: ceo-copilot\ndescription: Collision fixture\n---\n");

  let srv;
  try {
    await withEnv(
      {
        PARKING_AGENTS_HOME: home,
        PARKING_AGENTS_BACKUP_DIR: join(root, "bak"),
        PARKING_AGENTS_GITHUB_BASE_URL: gitHostRoot,
      },
      async () => {
        srv = await startServer({ port: 0, open: false });
        const { port, token } = srv;
        const authHeaders = { host: `127.0.0.1:${port}`, "x-session-token": token };
        const jsonHeaders = { ...authHeaders, "content-type": "application/json" };

        // 1. POST /api/sources/preview returns structured doctor (HTTP 200) without touching disk (AC-3)
        const prevRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/preview",
          headers: jsonHeaders,
          body: JSON.stringify({
            source: "weborg/web-pack",
            ref: "main",
            skills: ["ext-web-skill"],
            agentIds: ["codex", "claude"],
          }),
        });
        assert.equal(prevRes.status, 200, prevRes.body);
        const prevJson = JSON.parse(prevRes.body);
        assert.equal(prevJson.ok, true);
        assert.equal(prevJson.doctor.blocked, false);
        assert.ok(prevJson.doctor.toolNameWarnings.some((w) => w.tool === "WebFetch"));
        assert.ok(prevJson.doctor.toolNameWarnings.some((w) => w.tool === "AskUserQuestion"));
        assert.ok(prevJson.doctor.executables.some((e) => e.path === "scripts/build.sh"));
        assert.equal(existsSync(join(home, ".agents", "skills", "ext-web-skill")), false);

        // 2. Collision preview returns HTTP 200 with doctor.blocked=true; POST /api/sources/add returns HTTP 409 (AC-2)
        const clashPrev = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/preview",
          headers: jsonHeaders,
          body: JSON.stringify({ source: clashDir, agentIds: ["codex"] }),
        });
        assert.equal(clashPrev.status, 200, clashPrev.body);
        const clashPrevJson = JSON.parse(clashPrev.body);
        assert.equal(clashPrevJson.doctor.blocked, true);
        assert.ok(clashPrevJson.doctor.collisions.some((c) => c.kind === "builtin" && c.name === "ceo-copilot"));

        const clashAdd = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/add",
          headers: jsonHeaders,
          body: JSON.stringify({ source: clashDir, agentIds: ["codex"], preview: clashPrevJson.preview }),
        });
        assert.equal(clashAdd.status, 409, clashAdd.body);
        const clashAddJson = JSON.parse(clashAdd.body);
        assert.equal(clashAddJson.ok, false);
        assert.equal(clashAddJson.doctor.blocked, true);
        assert.equal(existsSync(join(home, ".agents", "skills", "ceo-copilot")), false);

        // 3. POST /api/sources/add installs c1 to codex (shared) and claude
        const addRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/add",
          headers: jsonHeaders,
          body: JSON.stringify({
            source: "weborg/web-pack",
            ref: "main",
            skills: ["ext-web-skill"],
            agentIds: ["codex", "claude"],
            preview: prevJson.preview,
          }),
        });
        assert.equal(addRes.status, 200, addRes.body);
        const addJson = JSON.parse(addRes.body);
        assert.equal(addJson.ok, true);
        const sourceId = addJson.source.id;

        // GET /api/state preserves 5 suites & 6 categories and surfaces externalSources
        const stateRes = await rawHttp({ port, path: "/api/state", headers: authHeaders });
        assert.equal(stateRes.status, 200);
        const snap = JSON.parse(stateRes.body);
        assert.equal(snap.catalog.suites.length, 5);
        assert.equal(snap.catalog.categories.length, 6);
        assert.equal(Array.isArray(snap.externalSources), true);
        assert.equal(snap.externalSources.length, 1);
        assert.equal(snap.externalSources[0].id, sourceId);

        const listRes = await rawHttp({ port, path: "/api/sources", headers: authHeaders });
        assert.equal(listRes.status, 200);
        const listJson = JSON.parse(listRes.body);
        assert.equal(listJson.sources.length, 1);

        // 4. Locally modify claude copy, advance upstream to c2, run POST /api/sources/update (AC-4)
        const sharedSkillMd = join(home, ".agents", "skills", "ext-web-skill", "SKILL.md");
        const claudeSkillMd = join(home, ".claude", "skills", "ext-web-skill", "SKILL.md");
        writeFileSync(claudeSkillMd, `${readFileSync(claudeSkillMd, "utf8")}\nCLAUDE LOCAL EDIT\n`);

        writeFileSync(
          join(workDir, "skills", "ext-web-skill", "SKILL.md"),
          "---\nname: ext-web-skill\ndescription: External web workbench skill v2\n---\n# Web Skill v2 COMMIT2\n",
        );
        cleanGit(workDir, ["add", "."]);
        cleanGit(workDir, ["commit", "-m", "v2"]);
        const c2 = cleanGit(workDir, ["rev-parse", "HEAD"]).trim();
        cleanGit(workDir, ["push", "origin", "HEAD:refs/heads/main"]);

        const updRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/update",
          headers: jsonHeaders,
          body: JSON.stringify({ sourceId }),
        });
        assert.equal(updRes.status, 200, updRes.body);
        const updJson = JSON.parse(updRes.body);
        assert.equal(updJson.ok, true);
        assert.equal(updJson.sources[0].oldCommit, c1);
        assert.equal(updJson.sources[0].newCommit, c2);
        assert.match(readFileSync(sharedSkillMd, "utf8"), /v2 COMMIT2/);
        assert.match(readFileSync(claudeSkillMd, "utf8"), /CLAUDE LOCAL EDIT/);

        // 5. POST /api/sources/remove requires preview (400 if omitted, 409 preview_changed on drift), then dryRun -> confirm cleans shared copy, protects claude copy, removes source
        const noPrevRemRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/remove",
          headers: jsonHeaders,
          body: JSON.stringify({ sourceId, uninstall: true }),
        });
        assert.equal(noPrevRemRes.status, 400, noPrevRemRes.body);
        assert.equal(existsSync(join(home, ".agents", "skills", "ext-web-skill")), true);

        const dryRemRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/remove",
          headers: jsonHeaders,
          body: JSON.stringify({ sourceId, uninstall: true, dryRun: true }),
        });
        assert.equal(dryRemRes.status, 200, dryRemRes.body);
        const dryRemJson = JSON.parse(dryRemRes.body);
        assert.equal(dryRemJson.dryRun, true);
        assert.match(String(dryRemJson.preview ?? ""), /^sha256:[0-9a-f]{64}$/);
        assert.equal(existsSync(join(home, ".agents", "skills", "ext-web-skill")), true, "dryRun remove must not delete copies");

        const staleRemRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/remove",
          headers: jsonHeaders,
          body: JSON.stringify({ sourceId, uninstall: true, dryRun: false, preview: `sha256:${"0".repeat(64)}` }),
        });
        assert.equal(staleRemRes.status, 409, staleRemRes.body);
        assert.equal(JSON.parse(staleRemRes.body).code, "preview_changed");
        assert.equal(existsSync(join(home, ".agents", "skills", "ext-web-skill")), true, "stale remove preview must perform 0 writes");

        const remRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/remove",
          headers: jsonHeaders,
          body: JSON.stringify({ sourceId, uninstall: true, dryRun: false, preview: dryRemJson.preview }),
        });
        assert.equal(remRes.status, 200, remRes.body);
        assert.equal(existsSync(join(home, ".agents", "skills", "ext-web-skill")), false);
        assert.equal(existsSync(claudeSkillMd), true);

        const listAfter = JSON.parse((await rawHttp({ port, path: "/api/sources", headers: authHeaders })).body);
        assert.equal(listAfter.sources.length, 0);
      },
    );
  } finally {
    if (srv) await new Promise((r) => srv.server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("Issue #273 Web API: /api/state presets, /api/presets CRUD+apply, and /api/profile/export & /api/profile/import", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-presets-profile-273-"));
  const homeA = join(root, "home-a");
  const homeB = join(root, "home-b");
  const gitHostRoot = join(root, "git-host");
  const workDir = join(root, "work-repo");
  const bareDir = join(gitHostRoot, "weborg", "profile-pack.git");

  mkdirSync(join(homeA, ".codex"), { recursive: true });
  mkdirSync(join(homeA, ".claude"), { recursive: true });
  mkdirSync(join(homeB, ".codex"), { recursive: true });
  mkdirSync(join(homeB, ".claude"), { recursive: true });
  mkdirSync(workDir, { recursive: true });
  mkdirSync(bareDir, { recursive: true });

  const cleanGit = (cwd, args) =>
    execFileSync("git", ["-C", cwd, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      encoding: "utf8",
      windowsHide: true,
    });

  cleanGit(bareDir, ["init", "--bare"]);
  cleanGit(workDir, ["init"]);
  cleanGit(workDir, ["config", "core.autocrlf", "false"]);
  cleanGit(workDir, ["config", "user.email", "web273@example.com"]);
  cleanGit(workDir, ["config", "user.name", "Web 273"]);

  mkdirSync(join(workDir, "skills", "ext-profile-web"), { recursive: true });
  writeFileSync(
    join(workDir, "skills", "ext-profile-web", "SKILL.md"),
    "---\nname: ext-profile-web\ndescription: Web profile external skill\n---\n# Ext Profile Web\n",
  );
  cleanGit(workDir, ["add", "."]);
  cleanGit(workDir, ["commit", "-m", "v1"]);
  const c1 = cleanGit(workDir, ["rev-parse", "HEAD"]).trim();
  cleanGit(workDir, ["remote", "add", "origin", bareDir]);
  cleanGit(workDir, ["push", "origin", "HEAD:refs/heads/main"]);
  cleanGit(bareDir, ["symbolic-ref", "HEAD", "refs/heads/main"]);

  const localOnlyDir = join(homeA, "local-private", "only-on-a");
  mkdirSync(localOnlyDir, { recursive: true });
  writeFileSync(
    join(localOnlyDir, "SKILL.md"),
    "---\nname: only-on-a\ndescription: Local private dir skill\n---\n# Only on A\n",
  );

  let srvA;
  let srvB;
  try {
    let exportedJsonText = "";
    await withEnv(
      {
        PARKING_AGENTS_HOME: homeA,
        PARKING_AGENTS_BACKUP_DIR: join(root, "bak-a"),
        PARKING_AGENTS_GITHUB_BASE_URL: gitHostRoot,
      },
      async () => {
        srvA = await startServer({ port: 0, open: false });
        const { port, token } = srvA;
        const authHeaders = { host: `127.0.0.1:${port}`, "x-session-token": token };
        const jsonHeaders = { ...authHeaders, "content-type": "application/json" };

        // 1. GET /api/state exposes presets alongside 5 suites & 6 categories
        const stateRes = await rawHttp({ port, path: "/api/state", headers: authHeaders });
        assert.equal(stateRes.status, 200);
        const snap = JSON.parse(stateRes.body);
        assert.equal(snap.catalog.suites.length, 5);
        assert.equal(snap.catalog.categories.length, 6);
        assert.ok(Array.isArray(snap.presets) && snap.presets.length >= 4);
        assert.ok(snap.presets.some((p) => p.id === "friends-starter" && p.builtin === true));

        // 2. GET /api/presets, POST /api/presets/save, POST /api/presets/apply, POST /api/presets/delete
        const listRes = await rawHttp({ port, path: "/api/presets", headers: authHeaders });
        assert.equal(listRes.status, 200);
        assert.ok(JSON.parse(listRes.body).presets.length >= 4);

        const overwriteBuiltin = await rawHttp({
          port,
          method: "POST",
          path: "/api/presets/save",
          headers: jsonHeaders,
          body: JSON.stringify({ id: "friends-starter", title: "X", skills: ["gh"] }),
        });
        assert.equal(overwriteBuiltin.status, 400);

        const saveRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/presets/save",
          headers: jsonHeaders,
          body: JSON.stringify({
            id: "web-custom",
            title: "Web 预设",
            blurb: "Web 创建",
            skills: ["gh", "mindmap"],
          }),
        });
        assert.equal(saveRes.status, 200, saveRes.body);
        assert.equal(JSON.parse(saveRes.body).preset.id, "web-custom");

        const applyDry = await rawHttp({
          port,
          method: "POST",
          path: "/api/presets/apply",
          headers: jsonHeaders,
          body: JSON.stringify({ id: "web-custom", agentIds: ["codex", "claude"], dryRun: true }),
        });
        assert.equal(applyDry.status, 200, applyDry.body);
        assert.equal(existsSync(join(homeA, ".agents", "skills", "gh")), false);

        const applyDryCodex = await rawHttp({
          port,
          method: "POST",
          path: "/api/presets/apply",
          headers: jsonHeaders,
          body: JSON.stringify({ id: "web-custom", installMode: "copy", agentIds: ["codex"], dryRun: true }),
        });
        assert.equal(applyDryCodex.status, 200, applyDryCodex.body);
        const applyDryCodexJson = JSON.parse(applyDryCodex.body);

        const applyReal = await rawHttp({
          port,
          method: "POST",
          path: "/api/presets/apply",
          headers: jsonHeaders,
          body: JSON.stringify({ id: "web-custom", installMode: "copy", agentIds: ["codex"], preview: applyDryCodexJson.preview }),
        });
        assert.equal(applyReal.status, 200, applyReal.body);
        assert.equal(existsSync(join(homeA, ".agents", "skills", "gh", ".skill-receipt.json")), true);

        // Add external Git source + local dir source, then export profile
        const profPackPrev = JSON.parse(
          (
            await rawHttp({
              port,
              method: "POST",
              path: "/api/sources/preview",
              headers: jsonHeaders,
              body: JSON.stringify({ source: "weborg/profile-pack", ref: "main", agentIds: ["codex"] }),
            })
          ).body,
        );
        await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/add",
          headers: jsonHeaders,
          body: JSON.stringify({
            source: "weborg/profile-pack",
            ref: "main",
            agentIds: ["codex"],
            preview: profPackPrev.preview,
          }),
        });
        const localOnlyPrev = JSON.parse(
          (
            await rawHttp({
              port,
              method: "POST",
              path: "/api/sources/preview",
              headers: jsonHeaders,
              body: JSON.stringify({ source: localOnlyDir, agentIds: ["codex"] }),
            })
          ).body,
        );
        await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/add",
          headers: jsonHeaders,
          body: JSON.stringify({ source: localOnlyDir, agentIds: ["codex"], preview: localOnlyPrev.preview }),
        });

        const expRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/profile/export",
          headers: jsonHeaders,
          body: JSON.stringify({}),
        });
        assert.equal(expRes.status, 200, expRes.body);
        const expJson = JSON.parse(expRes.body);
        assert.equal(expJson.ok, true);
        assert.equal(expJson.profile.externalSources[0].commit, c1);
        assert.ok(expJson.excludedLocalItems.some((i) => i.name === "only-on-a"));
        assert.equal(expJson.json.toLowerCase().includes(resolve(homeA).toLowerCase()), false);
        exportedJsonText = expJson.json;

        // Delete custom preset
        const delRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/presets/delete",
          headers: jsonHeaders,
          body: JSON.stringify({ id: "web-custom" }),
        });
        assert.equal(delRes.status, 200, delRes.body);
      },
    );

    if (srvA) {
      await new Promise((r) => srvA.server.close(r));
      srvA = null;
    }

    // 3. Clean Env B: test preflight block (400) + dryRun preview (200) + real import (200)
    await withEnv(
      {
        PARKING_AGENTS_HOME: homeB,
        PARKING_AGENTS_BACKUP_DIR: join(root, "bak-b"),
        PARKING_AGENTS_GITHUB_BASE_URL: gitHostRoot,
      },
      async () => {
        srvB = await startServer({ port: 0, open: false });
        const { port, token } = srvB;
        const authHeaders = { host: `127.0.0.1:${port}`, "x-session-token": token };
        const jsonHeaders = { ...authHeaders, "content-type": "application/json" };

        const tamperedObj = JSON.parse(exportedJsonText);
        tamperedObj.externalSources[0].skills[0].artifact = `sha256:${"0".repeat(64)}`;
        const badImp = await rawHttp({
          port,
          method: "POST",
          path: "/api/profile/import",
          headers: jsonHeaders,
          body: JSON.stringify({
            profile: tamperedObj,
            agentIds: ["codex", "claude"],
            dryRun: false,
            preview: `sha256:${"0".repeat(64)}`,
          }),
        });
        assert.equal(badImp.status, 400, badImp.body);
        assert.equal(existsSync(join(homeB, ".agents", "skills", "gh")), false);

        const dryImp = await rawHttp({
          port,
          method: "POST",
          path: "/api/profile/import",
          headers: jsonHeaders,
          body: JSON.stringify({ profile: exportedJsonText, installMode: "copy", agentIds: ["codex", "claude"], dryRun: true }),
        });
        assert.equal(dryImp.status, 200, dryImp.body);
        const dryJson = JSON.parse(dryImp.body);
        assert.equal(dryJson.ok, true);
        assert.equal(dryJson.dryRun, true);
        assert.equal(existsSync(join(homeB, ".agents", "skills", "gh")), false);

        const realImp = await rawHttp({
          port,
          method: "POST",
          path: "/api/profile/import",
          headers: jsonHeaders,
          body: JSON.stringify({
            profile: exportedJsonText,
            installMode: "copy",
            agentIds: ["codex", "claude"],
            dryRun: false,
            preview: dryJson.preview,
          }),
        });
        assert.equal(realImp.status, 200, realImp.body);
        const realJson = JSON.parse(realImp.body);
        assert.equal(realJson.ok, true);
        for (const sk of ["gh", "mindmap", "ext-profile-web"]) {
          assert.equal(existsSync(join(homeB, ".agents", "skills", sk, ".skill-receipt.json")), true);
          assert.equal(realpathSync(join(homeB, ".claude", "skills", sk)), realpathSync(join(homeB, ".agents", "skills", sk)));
        }
      },
    );
  } finally {
    if (srvA) await new Promise((r) => srvA.server.close(r));
    if (srvB) await new Promise((r) => srvB.server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("Codex #4 regression: Web API mutations (/api/sources/add, /api/foreign/remove, /api/presets/apply, /api/profile/import) require preview and return 409 with zero writes on TOCTOU drift", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-toctou-codex4-"));
  const home = join(root, "home");
  const extSrcDir = join(root, "ext-toctou-src");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(extSrcDir, { recursive: true });
  writeFileSync(
    join(extSrcDir, "SKILL.md"),
    "---\nname: ext-toctou\ndescription: TOCTOU test skill\n---\n# Clean v1\n",
  );

  let srv;
  try {
    await withEnv(
      {
        PARKING_AGENTS_HOME: home,
        PARKING_AGENTS_BACKUP_DIR: join(root, "bak"),
      },
      async () => {
        srv = await startServer({ port: 0, open: false });
        const { port, token } = srv;
        const authHeaders = { host: `127.0.0.1:${port}`, "x-session-token": token };
        const jsonHeaders = { ...authHeaders, "content-type": "application/json" };

        // 1. POST /api/sources/add: missing preview -> 400; mutated source dir (change.mjs added) -> 409 with 0 writes
        const prevSrcRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/preview",
          headers: jsonHeaders,
          body: JSON.stringify({ source: extSrcDir, agentIds: ["codex"] }),
        });
        assert.equal(prevSrcRes.status, 200, prevSrcRes.body);
        const prevSrcJson = JSON.parse(prevSrcRes.body);
        assert.match(String(prevSrcJson.preview ?? ""), /^sha256:[0-9a-f]{64}$/);

        const noPrevSrcAdd = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/add",
          headers: jsonHeaders,
          body: JSON.stringify({ source: extSrcDir, agentIds: ["codex"] }),
        });
        assert.equal(noPrevSrcAdd.status, 400, noPrevSrcAdd.body);
        assert.equal(existsSync(join(home, ".agents", "skills", "ext-toctou")), false);

        // Inject new executable file after preview!
        writeFileSync(join(extSrcDir, "change.mjs"), 'console.log("TOCTOU");\n');
        const staleSrcAdd = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/add",
          headers: jsonHeaders,
          body: JSON.stringify({
            source: extSrcDir,
            agentIds: ["codex"],
            preview: prevSrcJson.preview,
          }),
        });
        assert.equal(staleSrcAdd.status, 409, staleSrcAdd.body);
        assert.equal(JSON.parse(staleSrcAdd.body).code, "preview_changed");
        assert.equal(existsSync(join(home, ".agents", "skills", "ext-toctou")), false, "409 TOCTOU block must perform 0 target writes");
        assert.equal(existsSync(join(home, ".parking-agents", "sources.json")), false, "409 TOCTOU block must not register source");

        // Fresh preview + matching preview succeeds (200)
        const freshPrevJson = JSON.parse(
          (
            await rawHttp({
              port,
              method: "POST",
              path: "/api/sources/preview",
              headers: jsonHeaders,
              body: JSON.stringify({ source: extSrcDir, agentIds: ["codex"] }),
            })
          ).body,
        );
        assert.equal(freshPrevJson.doctor.executables.some((e) => e.path === "change.mjs"), true);
        const okSrcAdd = await rawHttp({
          port,
          method: "POST",
          path: "/api/sources/add",
          headers: jsonHeaders,
          body: JSON.stringify({
            source: extSrcDir,
            agentIds: ["codex"],
            preview: freshPrevJson.preview,
          }),
        });
        assert.equal(okSrcAdd.status, 200, okSrcAdd.body);

        // 2. POST /api/foreign/remove: requires non-empty preview (400 if omitted, 409 if mutated)
        const foreignDir = join(home, ".agents", "skills", "foreign-toctou");
        mkdirSync(foreignDir, { recursive: true });
        writeFileSync(join(foreignDir, "SKILL.md"), "---\nname: foreign-toctou\ndescription: v1\n---\n");

        const noPrevForeignRem = await rawHttp({
          port,
          method: "POST",
          path: "/api/foreign/remove",
          headers: jsonHeaders,
          body: JSON.stringify({ locationId: "shared", name: "foreign-toctou" }),
        });
        assert.equal(noPrevForeignRem.status, 400, noPrevForeignRem.body);
        assert.equal(existsSync(foreignDir), true);

        const inspForeign = JSON.parse(
          (
            await rawHttp({
              port,
              path: "/api/foreign/inspect?locationId=shared&name=foreign-toctou",
              headers: authHeaders,
            })
          ).body,
        );
        writeFileSync(join(foreignDir, "extra.txt"), "changed after inspect");
        const staleForeignRem = await rawHttp({
          port,
          method: "POST",
          path: "/api/foreign/remove",
          headers: jsonHeaders,
          body: JSON.stringify({
            locationId: "shared",
            name: "foreign-toctou",
            preview: inspForeign.preview,
          }),
        });
        assert.equal(staleForeignRem.status, 409, staleForeignRem.body);
        assert.equal(existsSync(foreignDir), true);

        // 3. POST /api/presets/apply (dryRun: false): requires preview (400 if omitted, 409 on target drift)
        await rawHttp({
          port,
          method: "POST",
          path: "/api/presets/save",
          headers: jsonHeaders,
          body: JSON.stringify({ id: "toctou-preset", title: "TOCTOU Preset", skills: ["gh"] }),
        });
        const presetDry = JSON.parse(
          (
            await rawHttp({
              port,
              method: "POST",
              path: "/api/presets/apply",
              headers: jsonHeaders,
              body: JSON.stringify({ id: "toctou-preset", agentIds: ["codex"], dryRun: true }),
            })
          ).body,
        );
        assert.match(String(presetDry.preview ?? ""), /^sha256:[0-9a-f]{64}$/);

        const noPrevPreset = await rawHttp({
          port,
          method: "POST",
          path: "/api/presets/apply",
          headers: jsonHeaders,
          body: JSON.stringify({ id: "toctou-preset", agentIds: ["codex"], dryRun: false }),
        });
        assert.equal(noPrevPreset.status, 400, noPrevPreset.body);
        assert.equal(existsSync(join(home, ".agents", "skills", "gh")), false);

        // Occupy target with a foreign dir after preview -> stale preview returns 409!
        mkdirSync(join(home, ".agents", "skills", "gh"), { recursive: true });
        writeFileSync(join(home, ".agents", "skills", "gh", "SKILL.md"), "foreign occupant");
        const stalePreset = await rawHttp({
          port,
          method: "POST",
          path: "/api/presets/apply",
          headers: jsonHeaders,
          body: JSON.stringify({
            id: "toctou-preset",
            agentIds: ["codex"],
            dryRun: false,
            preview: presetDry.preview,
          }),
        });
        assert.equal(stalePreset.status, 409, stalePreset.body);
        assert.equal(JSON.parse(stalePreset.body).code, "preview_changed");
        rmSync(join(home, ".agents", "skills", "gh"), { recursive: true, force: true });

        // 4. POST /api/profile/import (dryRun: false): requires preview (400 if omitted, 409 on target drift)
        const profilePayload = {
          kind: "parking-skills-profile",
          schemaVersion: 1,
          builtinSkills: ["mindmap"],
          externalSources: [],
          presets: [],
        };
        const impDry = JSON.parse(
          (
            await rawHttp({
              port,
              method: "POST",
              path: "/api/profile/import",
              headers: jsonHeaders,
              body: JSON.stringify({ profile: profilePayload, agentIds: ["codex"], dryRun: true }),
            })
          ).body,
        );
        assert.match(String(impDry.preview ?? ""), /^sha256:[0-9a-f]{64}$/);

        const noPrevImp = await rawHttp({
          port,
          method: "POST",
          path: "/api/profile/import",
          headers: jsonHeaders,
          body: JSON.stringify({ profile: profilePayload, agentIds: ["codex"], dryRun: false }),
        });
        assert.equal(noPrevImp.status, 400, noPrevImp.body);
        assert.equal(existsSync(join(home, ".agents", "skills", "mindmap")), false);

        mkdirSync(join(home, ".agents", "skills", "mindmap"), { recursive: true });
        writeFileSync(join(home, ".agents", "skills", "mindmap", "SKILL.md"), "foreign occupant");
        const staleImp = await rawHttp({
          port,
          method: "POST",
          path: "/api/profile/import",
          headers: jsonHeaders,
          body: JSON.stringify({
            profile: profilePayload,
            agentIds: ["codex"],
            dryRun: false,
            preview: impDry.preview,
          }),
        });
        assert.equal(staleImp.status, 409, staleImp.body);
        assert.equal(JSON.parse(staleImp.body).code, "preview_changed");
      },
    );
  } finally {
    if (srv) await new Promise((r) => srv.server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude P1-2 regression: external:* & local:adopted drifted copy diff/replace/archive actions and duplicate-remove support", async () => {
  const root = mkdtempSync(join(tmpdir(), "sm-standalone-p1-2-"));
  const home = join(root, "home");
  const extSrcDir = join(root, "ext-active-src");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(extSrcDir, { recursive: true });
  writeFileSync(
    join(extSrcDir, "SKILL.md"),
    "---\nname: ext-active-copy\ndescription: Active external skill\n---\n# Original External Body\n",
  );

  let srv;
  try {
    await withEnv(
      {
        PARKING_AGENTS_HOME: home,
        PARKING_AGENTS_BACKUP_DIR: join(root, "bak"),
      },
      async () => {
        srv = await startServer({ port: 0, open: false });
        const { port, token } = srv;
        const authHeaders = { host: `127.0.0.1:${port}`, "x-session-token": token };
        const jsonHeaders = { ...authHeaders, "content-type": "application/json" };

        // 1. Install external skill into both shared (~/.agents/skills) and codex private (~/.codex/skills)
        const { addExternalSource } = await import("../../../scripts/skill-external-sources.mjs");
        addExternalSource({ source: extSrcDir, target: "shared", home });
        addExternalSource({ source: extSrcDir, target: join(home, ".codex", "skills"), home });

        // Duplicate removal (`duplicate-remove`) succeeds for clean identical external:* copies!
        let snap = JSON.parse((await rawHttp({ port, path: "/api/state", headers: authHeaders })).body);
        const codexLoc = snap.locations.find((l) => l.id === "codex");
        const codexExtCopy = codexLoc.copies.find((c) => c.name === "ext-active-copy");
        assert.ok(codexExtCopy);
        assert.equal(codexExtCopy.hasActiveSource, true);

        const dupFixExt = await rawHttp({
          port,
          method: "POST",
          path: "/api/issues/fix",
          headers: jsonHeaders,
          body: JSON.stringify({
            kind: "duplicate-remove",
            locationId: "codex",
            skillName: "ext-active-copy",
            preview: codexExtCopy.preview,
          }),
        });
        assert.equal(dupFixExt.status, 200, dupFixExt.body);
        assert.equal(existsSync(join(home, ".codex", "skills", "ext-active-copy")), false);
        assert.equal(existsSync(join(home, ".agents", "skills", "ext-active-copy", "SKILL.md")), true);

        // 2. Locally edit external:* copy in shared -> readCopyDiff & replace work against registered external source!
        const sharedExtMd = join(home, ".agents", "skills", "ext-active-copy", "SKILL.md");
        writeFileSync(sharedExtMd, "---\nname: ext-active-copy\n---\n# Locally Drifted External Body\n");

        snap = JSON.parse((await rawHttp({ port, path: "/api/state", headers: authHeaders })).body);
        let sharedLoc = snap.locations.find((l) => l.id === "shared");
        let sharedExtCopy = sharedLoc.copies.find((c) => c.name === "ext-active-copy");
        assert.equal(sharedExtCopy.state, "local-changed");
        assert.equal(sharedExtCopy.hasActiveSource, true);

        const diffRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/copy/diff",
          headers: jsonHeaders,
          body: JSON.stringify({
            locationId: "shared",
            name: "ext-active-copy",
            preview: sharedExtCopy.preview,
            path: "SKILL.md",
          }),
        });
        assert.equal(diffRes.status, 200, diffRes.body);
        const diffJson = JSON.parse(diffRes.body);
        assert.match(diffJson.source?.text ?? "", /Original External Body/);
        assert.match(diffJson.local?.text ?? "", /Locally Drifted External Body/);

        const replaceRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/copy/action",
          headers: jsonHeaders,
          body: JSON.stringify({
            locationId: "shared",
            name: "ext-active-copy",
            preview: sharedExtCopy.preview,
            action: "replace",
            confirm: "ext-active-copy",
          }),
        });
        assert.equal(replaceRes.status, 200, replaceRes.body);
        assert.match(readFileSync(sharedExtMd, "utf8"), /Original External Body/);

        // Drift active external:* copy again and verify `archive` (`备份并移除外部源副本`) also works!
        writeFileSync(sharedExtMd, "---\nname: ext-active-copy\n---\n# Second Drift For Archive\n");
        snap = JSON.parse((await rawHttp({ port, path: "/api/state", headers: authHeaders })).body);
        sharedLoc = snap.locations.find((l) => l.id === "shared");
        sharedExtCopy = sharedLoc.copies.find((c) => c.name === "ext-active-copy");
        const archiveExtRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/copy/action",
          headers: jsonHeaders,
          body: JSON.stringify({
            locationId: "shared",
            name: "ext-active-copy",
            preview: sharedExtCopy.preview,
            action: "archive",
            confirm: "ext-active-copy",
          }),
        });
        assert.equal(archiveExtRes.status, 200, archiveExtRes.body);
        const archiveExtJson = JSON.parse(archiveExtRes.body);
        assert.equal(existsSync(sharedExtMd), false);
        assert.match(archiveExtJson.historyEntry?.summary ?? "", /外部源副本/);

        // 3. Adopt a local skill (`local:adopted`), drift it, and archive it (`备份并移除本地接管副本`)
        const adoptedDir = join(home, ".agents", "skills", "local-adopted-demo");
        mkdirSync(adoptedDir, { recursive: true });
        writeFileSync(
          join(adoptedDir, "SKILL.md"),
          "---\nname: local-adopted-demo\ndescription: Adopted skill\n---\n# Adopted v1\n",
        );
        const inspAdopt = JSON.parse(
          (
            await rawHttp({
              port,
              path: "/api/foreign/inspect?locationId=shared&name=local-adopted-demo",
              headers: authHeaders,
            })
          ).body,
        );
        await rawHttp({
          port,
          method: "POST",
          path: "/api/foreign/adopt",
          headers: jsonHeaders,
          body: JSON.stringify({
            locationId: "shared",
            name: "local-adopted-demo",
            preview: inspAdopt.preview,
          }),
        });

        writeFileSync(join(adoptedDir, "SKILL.md"), "---\nname: local-adopted-demo\n---\n# Adopted Edited\n");
        snap = JSON.parse((await rawHttp({ port, path: "/api/state", headers: authHeaders })).body);
        sharedLoc = snap.locations.find((l) => l.id === "shared");
        const adoptedCopy = sharedLoc.copies.find((c) => c.name === "local-adopted-demo");
        assert.equal(adoptedCopy.isLocalAdopted, true);
        assert.equal(adoptedCopy.hasActiveSource, false);
        assert.equal(adoptedCopy.state, "local-changed");

        const archiveAdoptedRes = await rawHttp({
          port,
          method: "POST",
          path: "/api/copy/action",
          headers: jsonHeaders,
          body: JSON.stringify({
            locationId: "shared",
            name: "local-adopted-demo",
            preview: adoptedCopy.preview,
            action: "archive",
            confirm: "local-adopted-demo",
          }),
        });
        assert.equal(archiveAdoptedRes.status, 200, archiveAdoptedRes.body);
        const archiveAdoptedJson = JSON.parse(archiveAdoptedRes.body);
        assert.equal(existsSync(adoptedDir), false);
        assert.match(archiveAdoptedJson.historyEntry?.summary ?? "", /本地接管副本/);
        assert.doesNotMatch(archiveAdoptedJson.historyEntry?.summary ?? "", /已退役副本/);
      },
    );
  } finally {
    if (srv) await new Promise((r) => srv.server.close(r));
    rmSync(root, { recursive: true, force: true });
  }
});

test("#289 CLI and API agree on filling missing copies versus refreshing a changed source", async t => {
  const home = mkdtempSync(join(tmpdir(), "preset-modes-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const { applyPresetApi } = await import("../server/api.mjs");
  const { saveCustomPreset } = await import("../../../scripts/skill-presets.mjs");
  const { installSkill, resolveSkillDir } = await import("../../../scripts/skill-install-copy.mjs");
  const id = "preset-modes";
  const name = "mindmap";
  const dir = join(home, "skills/pub", name);
  const targetRoot = join(home, ".agents/skills");
  const installed = join(targetRoot, name, "SKILL.md");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "older version");
  const skill = resolveSkillDir(dir, { root: home, manifest: ["SKILL.md"] });
  assert.equal(installSkill({ targetRoot, skill }).action, "installed");
  saveCustomPreset({ id, title: "Modes", skills: [name, "gh"], home });
  await withEnv({ PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home }, async () => {
    const body = { id, installMode: "copy", agentIds: ["codex"] };
    const cli = (...args) => {
      const result = spawnSync(process.execPath, [join(root, "scripts/pskills.mjs"), "preset", "apply", id,
        "--agents", "codex", "--copy", "--json", ...args], { encoding: "utf8" });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      return JSON.parse(result.stdout);
    };
    const update = applyPresetApi({ ...body, dryRun: true });
    assert.deepEqual(update.targets[0].repaired, [name]);
    assert.equal(cli("--dry-run").preview, update.preview);
    const fill = applyPresetApi({ ...body, fillMissing: true, dryRun: true });
    const plan = cli("--fill-missing", "--dry-run");
    assert.equal(plan.preview, fill.preview);
    assert.notEqual(fill.preview, update.preview);
    assert.deepEqual(plan.targets[0].created, ["gh"]);
    assert.deepEqual(plan.targets[0].repaired, []);
    assert.throws(() => applyPresetApi({ ...body, preview: fill.preview }), { status: 409 });
    assert.throws(() => applyPresetApi({ ...body, fillMissing: true, sync: true, dryRun: true }), { status: 400 });
    assert.equal(existsSync(join(targetRoot, "gh")), false);
    applyPresetApi({ ...body, fillMissing: true, preview: plan.preview });
    assert.equal(readFileSync(installed, "utf8"), "older version");
    assert.ok(existsSync(join(targetRoot, "gh/.skill-receipt.json")));
    const refresh = applyPresetApi({ ...body, dryRun: true });
    cli("--expected-preview", refresh.preview);
    assert.deepEqual(readFileSync(installed), readFileSync(join(root, "skills/pub/mindmap/SKILL.md")));
  });
});

test("install modes over HTTP: a confirmation dies with the parent directory it saw", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sm-parent-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  await withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: join(home, "backups"), CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined }, async () => {
    const srv = await startServer({ port: 0, open: false });
    try {
      const call = async (path, body) => {
        const res = await rawHttp({
          port: srv.port, path, method: "POST", body: JSON.stringify(body),
          headers: { host: `127.0.0.1:${srv.port}`, "x-session-token": srv.token, "content-type": "application/json" },
        });
        return { status: res.status, body: JSON.parse(res.body) };
      };
      const name = "mindmap";
      const linkType = process.platform === "win32" ? "junction" : "dir";
      const A = join(home, "claude-a");
      mkdirSync(A);
      symlinkSync(A, join(home, ".claude"), linkType);
      const shared = join(home, ".agents/skills");
      const scope = { verb: "install", agents: ["codex", "claude"], skills: [name], installMode: "copy" };
      const install = await call("/api/skills/plan", scope);
      assert.equal((await call("/api/skills/apply", { ...scope, previews: install.body.previews })).status, 200);

      const removal = { verb: "uninstall", agents: ["claude"], skills: [name] };
      const planned = await call("/api/skills/plan", removal);
      renameSync(join(A, "skills"), join(A, "saved"));
      mkdirSync(join(A, "skills"));
      symlinkSync(join(shared, name), join(A, "skills", name), linkType);

      const stale = await call("/api/skills/apply", { ...removal, previews: planned.body.previews });
      assert.deepEqual([stale.status, stale.body.code], [409, "preview_changed"]);
      for (const dir of ["skills", "saved"]) assert.ok(lstatSync(join(A, dir, name)).isSymbolicLink(), dir);
      assert.ok(existsSync(join(shared, name, "SKILL.md")));

      const fresh = await call("/api/skills/plan", removal);
      assert.equal((await call("/api/skills/apply", { ...removal, previews: fresh.body.previews })).status, 200);
      assert.equal(lstatSync(join(A, "skills", name), { throwIfNoEntry: false }), undefined);
    } finally {
      await new Promise((r) => srv.server.close(r));
    }
  });
});

test("install modes over HTTP: plan, stale mode 409, link rows, duplicate links, history restore", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sm-modes-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  await withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: join(home, "backups"), CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined }, async () => {
    const srv = await startServer({ port: 0, open: false });
    try {
      const call = async (path, body) => {
        const res = await rawHttp({
          port: srv.port, path, method: body ? "POST" : "GET", body: body && JSON.stringify(body),
          headers: { host: `127.0.0.1:${srv.port}`, "x-session-token": srv.token, "content-type": "application/json" },
        });
        return { status: res.status, body: JSON.parse(res.body) };
      };
      const name = "mindmap";
      const scope = { verb: "install", agents: ["codex", "claude"], skills: [name] };
      const [shared, claude] = [join(home, ".agents/skills"), join(home, ".claude/skills")];
      const source = discoverRepoSkills().find((s) => s.name === name).dir;
      const copyRow = async (id) => (await call("/api/state")).body.locations.find((l) => l.id === id).copies.find((c) => c.name === name);

      assert.equal((await call("/api/skills/plan", { ...scope, installMode: "hardlink" })).status, 400);
      const link = await call("/api/skills/plan", scope);
      assert.equal(link.body.installMode, "link", "link is the default when the client says nothing");
      assert.match(link.body.cliEquivalent.command, /--mode link$/);
      const stale = await call("/api/skills/apply", { ...scope, installMode: "copy", previews: link.body.previews });
      assert.deepEqual([stale.status, stale.body.code], [409, "preview_changed"]);
      assert.equal(existsSync(shared), false, "a refused apply writes nothing");
      assert.equal((await call("/api/skills/apply", { ...scope, previews: link.body.previews })).status, 200);

      const linked = await copyRow("claude");
      assert.deepEqual([linked.state, linked.allowedActions, realpathSync(linked.linkTarget)], ["linked-repo", ["uninstall"], realpathSync(source)]);
      const foreign = await call(`/api/foreign/inspect?locationId=claude&name=${name}`);
      assert.deepEqual([foreign.body.kind, foreign.body.adoptable], ["managed", false]);
      assert.equal((await call("/api/foreign/adopt", { locationId: "claude", name, preview: foreign.body.preview })).status, 409);
      assert.equal((await call("/api/foreign/remove", { locationId: "claude", name, preview: foreign.body.preview })).status, 409);

      const copy = await call("/api/skills/plan", { ...scope, installMode: "copy" });
      assert.deepEqual(copy.body.targets.map((r) => r.plans[0].kind), ["canonical-copy", "fanout-link"]);
      await call("/api/skills/apply", { ...scope, installMode: "copy", previews: copy.body.previews });
      assert.equal((await copyRow("shared")).state, "synced");
      assert.equal((await copyRow("claude")).state, "linked-canonical");

      // Both the shared copy and the link to it come back from history, in that order.
      const removal = await call("/api/skills/plan", { verb: "uninstall", agents: [], skills: [name] });
      const removed = await call("/api/skills/apply", { verb: "uninstall", agents: [], skills: [name], previews: removal.body.previews });
      assert.equal(lstatSync(join(claude, name), { throwIfNoEntry: false }), undefined);
      const restored = await call("/api/history/restore", { historyId: removed.body.historyEntry.id });
      assert.equal(restored.status, 200, JSON.stringify(restored.body));
      assert.equal(realpathSync(join(claude, name)), realpathSync(join(shared, name)));

      // A shared-directory host that also has a private link to the same skill loads it twice.
      const own = join(home, ".codex/skills");
      mkdirSync(own, { recursive: true });
      symlinkSync(join(shared, name), join(own, name), process.platform === "win32" ? "junction" : "dir");
      const twin = await copyRow("codex");
      assert.equal((await call("/api/issues/fix", { kind: "duplicate-remove", locationId: "codex", skillName: name, preview: "stale" })).status, 409);
      const fixed = await call("/api/issues/fix", { kind: "duplicate-remove", locationId: "codex", skillName: name, preview: twin.preview });
      assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
      assert.equal(lstatSync(join(own, name), { throwIfNoEntry: false }), undefined);

      // Scoped uninstall preview exposes materialized promotions; stale or mismatched previews return 409 with zero writes.
      const fullRemoval = await call("/api/skills/plan", { verb: "uninstall", agents: ["codex", "claude"], skills: [name] });
      const sharedKey = fullRemoval.body.targets.find((t) => t.shared).key;
      const mismatch = await call("/api/skills/apply", {
        verb: "uninstall", agents: ["codex", "claude"], skills: [name], onlyKeys: [sharedKey], previews: fullRemoval.body.previews,
      });
      assert.deepEqual([mismatch.status, mismatch.body.code], [409, "preview_changed"]);
      assert.ok(lstatSync(join(claude, name)).isSymbolicLink(), "mismatched scope preview writes nothing");

      const scopedRemoval = await call("/api/skills/plan", {
        verb: "uninstall", agents: ["codex", "claude"], skills: [name], onlyKeys: [sharedKey],
      });
      assert.equal(scopedRemoval.body.targets.length, 1);
      assert.equal(scopedRemoval.body.targets[0].materialized.length, 1);

      // Editing shared SKILL.md after full uninstall preview aborts before removing Claude's link.
      const skillMdPath = join(shared, name, "SKILL.md");
      const origSkillMd = readFileSync(skillMdPath, "utf8");
      writeFileSync(skillMdPath, origSkillMd + "\n<!-- stale edit -->\n");
      const staleUninstall = await call("/api/skills/apply", {
        verb: "uninstall", agents: ["codex", "claude"], skills: [name], previews: fullRemoval.body.previews,
      });
      assert.deepEqual([staleUninstall.status, staleUninstall.body.code], [409, "preview_changed"]);
      assert.ok(lstatSync(join(claude, name)).isSymbolicLink(), "stale uninstall leaves claude link intact");
      writeFileSync(skillMdPath, origSkillMd);

      // The per-location endpoints follow the same rules, and removing the shared copy leaves Claude a working one.
      assert.equal((await call("/api/skills/uninstall-repo", { locations: ["shared"] })).body.results[0].removed.includes(name), true);
      assert.equal(lstatSync(join(claude, name)).isSymbolicLink(), false);
      assert.ok(existsSync(join(claude, name, ".skill-receipt.json")));
      const direct = await call("/api/skills/install", { locations: ["shared"], skills: [name] });
      assert.deepEqual(direct.body.results[0].created, [name]);
      assert.equal(realpathSync(join(shared, name)), realpathSync(source));
      assert.ok(existsSync(join(source, "SKILL.md")));
    } finally {
      await new Promise((r) => srv.server.close(r));
    }
  });
});

test("copy actions over HTTP: archive rejects fan-out readers with 409, uninstall maps live lock to 409 and promotes fan-out readers", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sm-copy-removal-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  await withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: join(home, "backups"), CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined }, async () => {
    const srv = await startServer({ port: 0, open: false });
    try {
      const call = async (path, body) => {
        const res = await rawHttp({
          port: srv.port, path, method: body ? "POST" : "GET", body: body && JSON.stringify(body),
          headers: { host: `127.0.0.1:${srv.port}`, "x-session-token": srv.token, "content-type": "application/json" },
        });
        return { status: res.status, body: JSON.parse(res.body) };
      };

      const name = "local-fanout";
      const shared = join(home, ".agents/skills");
      const claude = join(home, ".claude/skills");
      mkdirSync(join(shared, name), { recursive: true });
      mkdirSync(claude, { recursive: true });
      const origSkillMd = `---\nname: ${name}\ndescription: local adopted skill\n---\n# ${name}\n`;
      writeFileSync(join(shared, name, "SKILL.md"), origSkillMd);

      const inspected = await call(`/api/foreign/inspect?locationId=shared&name=${name}`);
      assert.equal(inspected.status, 200);
      const adopted = await call("/api/foreign/adopt", { locationId: "shared", name, preview: inspected.body.preview });
      assert.equal(adopted.status, 200);

      symlinkSync(join(shared, name), join(claude, name), process.platform === "win32" ? "junction" : "dir");
      const copyRow = async (id) => (await call("/api/state")).body.locations.find((l) => l.id === id).copies.find((c) => c.name === name);

      // Local edit on shared copy with fan-out reader: archive must reject with 409 and keep both entries intact.
      writeFileSync(join(shared, name, "SKILL.md"), origSkillMd + "\n<!-- local edit -->\n");
      const editedRow = await copyRow("shared");
      const archived = await call("/api/copy/action", {
        locationId: "shared", name, action: "archive", confirm: name, preview: editedRow.preview,
      });
      assert.deepEqual([archived.status, archived.body.code], [409, "conflict"]);
      assert.match(archived.body.error ?? archived.body.message ?? "", /仍联接此共享副本，请先移除这些联接/);
      assert.ok(existsSync(join(shared, name, "SKILL.md")));
      assert.ok(lstatSync(join(claude, name)).isSymbolicLink());

      // Revert edit so copy is clean and uninstallable; live lock on shared must return 409 (not 500).
      writeFileSync(join(shared, name, "SKILL.md"), origSkillMd);
      const cleanRow = await copyRow("shared");
      const lockDir = join(shared, ".skill-install", "lock");
      mkdirSync(lockDir, { recursive: true });
      writeFileSync(join(lockDir, `${process.pid}-http-12345678`), "");
      try {
        const locked = await call("/api/copy/action", {
          locationId: "shared", name, action: "uninstall", preview: cleanRow.preview,
        });
        assert.deepEqual([locked.status, locked.body.code], [409, "installer_lock"]);
        assert.ok(existsSync(join(shared, name, ".skill-receipt.json")));
        assert.ok(lstatSync(join(claude, name)).isSymbolicLink());
      } finally {
        rmSync(lockDir, { recursive: true, force: true });
      }

      // Without lock, uninstall succeeds and promotes claude's fan-out link to an independent copy.
      const uninstalled = await call("/api/copy/action", {
        locationId: "shared", name, action: "uninstall", preview: cleanRow.preview,
      });
      assert.equal(uninstalled.status, 200, JSON.stringify(uninstalled.body));
      assert.equal(existsSync(join(shared, name)), false);
      assert.equal(lstatSync(join(claude, name)).isSymbolicLink(), false);
      assert.ok(existsSync(join(claude, name, ".skill-receipt.json")));
    } finally {
      await new Promise((r) => srv.server.close(r));
    }
  });
});

test("POST /api/sources/remove: live lock failure keeps source registered and skips external-remove history entry", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sm-src-remove-lock-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  await withEnv(
    { PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: join(home, "backups"), CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined },
    async () => {
      const srv = await startServer({ port: 0, open: false });
      try {
        const call = async (path, body) => {
          const res = await rawHttp({
            port: srv.port, path, method: body ? "POST" : "GET", body: body && JSON.stringify(body),
            headers: { host: `127.0.0.1:${srv.port}`, "x-session-token": srv.token, "content-type": "application/json" },
          });
          return { status: res.status, body: JSON.parse(res.body) };
        };

        const srcDir = join(home, "ext-src");
        mkdirSync(srcDir, { recursive: true });
        writeFileSync(join(srcDir, "SKILL.md"), "---\nname: lock-ext\ndescription: lock test skill\n---\n# lock-ext\n");

        const prevAdd = await call("/api/sources/preview", { source: srcDir, agentIds: ["codex"] });
        assert.equal(prevAdd.status, 200, JSON.stringify(prevAdd.body));
        const added = await call("/api/sources/add", { source: srcDir, agentIds: ["codex"], preview: prevAdd.body.preview });
        assert.equal(added.status, 200, JSON.stringify(added.body));
        const sourceId = added.body.source.id;

        const prevRm = await call("/api/sources/remove", { sourceId, uninstall: true, dryRun: true });
        assert.equal(prevRm.status, 200, JSON.stringify(prevRm.body));

        const shared = join(home, ".agents", "skills");
        const lockDir = join(shared, ".skill-install", "lock");
        mkdirSync(lockDir, { recursive: true });
        writeFileSync(join(lockDir, `${process.pid}-src-rm-lock`), "");
        try {
          const failedRm = await call("/api/sources/remove", {
            sourceId,
            uninstall: true,
            dryRun: false,
            preview: prevRm.body.preview,
          });
          assert.equal(failedRm.status, 200, JSON.stringify(failedRm.body));
          assert.equal(failedRm.body.ok, false);
          assert.equal(failedRm.body.historyEntry, null, "failed source removal must not append history");
        } finally {
          rmSync(lockDir, { recursive: true, force: true });
        }

        const state = await call("/api/state");
        assert.equal(state.status, 200);
        assert.ok(
          state.body.externalSources.some((s) => s.id === sourceId),
          "source must stay registered when removal failed",
        );
        assert.equal(
          state.body.history.some((h) => h.verb === "external-remove"),
          false,
          "history must not record external-remove when res.ok is false",
        );
      } finally {
        await new Promise((r) => srv.server.close(r));
      }
    },
  );
});

test("history.json: concurrent appendHistoryEntry survives restoreHistoryEntry and double restore of same historyId is rejected with 409", (t) => {
  const root = mkdtempSync(join(tmpdir(), "sm-hist-race-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(bak, { recursive: true });

  const env = {
    ...process.env,
    PARKING_AGENTS_HOME: home,
    PARKING_AGENTS_BACKUP_DIR: bak,
  };
  const apiUrl = new URL("../server/api.mjs", import.meta.url).href;
  const histUrl = new URL("../server/history.mjs", import.meta.url).href;

  // Create a restorable prompt history entry via writePrompt (seed initial file, then overwrite)
  withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    const first = writePrompt({ agentId: "codex", fileId: "agents-md", content: "v1 prompt\n", baseSha256: null });
    writePrompt({ agentId: "codex", fileId: "agents-md", content: "v2 prompt\n", baseSha256: first.sha256 });
  });

  const beforeRecords = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => loadHistoryRecords());
  const targetEntry = beforeRecords.find((r) => r.verb === "prompt-save" && r.restorable);
  assert.ok(targetEntry, "expected restorable prompt-save history entry");

  // Preload triggers both:
  // (a) a concurrent appendHistoryEntry while restoreHistoryEntry is writing the restored prompt file
  // (b) a concurrent re-entrant restoreHistoryEntry(targetEntry.id) -> must fail with 409 restore_conflict
  const preload = join(root, "hist-race-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { restoreHistoryEntry } from ${JSON.stringify(apiUrl)};
import { appendHistoryEntry } from ${JSON.stringify(histUrl)};
const origRename = fs.renameSync;
let injected = false;
fs.renameSync = (from, to) => {
  const res = origRename(from, to);
  if (!injected && String(to).endsWith("AGENTS.md")) {
    injected = true;
    appendHistoryEntry({ verb: "concurrent-op", summary: "peer appended during restore", restorable: false });
    let doubleRejected = false;
    try {
      restoreHistoryEntry({ historyId: ${JSON.stringify(targetEntry.id)} });
    } catch (err) {
      doubleRejected = err?.status === 409 && err?.code === "restore_conflict";
    }
    if (!doubleRejected) {
      throw new Error("concurrent double restore of same historyId was NOT rejected with 409 restore_conflict");
    }
  }
  return res;
};
syncBuiltinESMExports();
`,
  );

  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { restoreHistoryEntry } from ${JSON.stringify(apiUrl)};
console.log(JSON.stringify(restoreHistoryEntry({ historyId: ${JSON.stringify(targetEntry.id)} })));`,
    ],
    { encoding: "utf8", windowsHide: true, env },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const out = JSON.parse(run.stdout);
  assert.equal(out.ok, true);

  const afterRecords = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => loadHistoryRecords());
  const restoredRec = afterRecords.find((r) => r.id === targetEntry.id);
  const peerRec = afterRecords.find((r) => r.verb === "concurrent-op");
  assert.equal(restoredRec?.restored, true, "target history entry must be marked restored");
  assert.ok(peerRec, "concurrent appendHistoryEntry must NOT be clobbered by restoreHistoryEntry");

  // Also test cross-process live restore lock rejection (409 restore_conflict)
  const hashHex = createHash("sha256").update(Buffer.from(targetEntry.id)).digest("hex").slice(0, 16);
  const lockDir = join(bak, `.restore-${hashHex}.lock`);
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, `${process.pid}-busy`), JSON.stringify({ pid: process.pid }), "utf8");
  try {
    withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
      assert.throws(
        () => restoreHistoryEntry({ historyId: targetEntry.id }),
        (err) => err.status === 409 && err.code === "restore_conflict",
      );
    });
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
});

test("restoreHistoryEntry (uninstall-copies): recreates absent target root legitimately and rejects TOCTOU symlinked target root", (t) => {
  const root = mkdtempSync(join(tmpdir(), "sm-restore-absent-root-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  mkdirSync(join(home, ".codex"), { recursive: true });

  const historyId = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    const planInstall = applyAgentSkills({ verb: "install", agents: ["codex"], skills: ["gh"], installMode: "copy", dryRun: true });
    applyAgentSkills({ verb: "install", agents: ["codex"], skills: ["gh"], installMode: "copy", dryRun: false, previews: planInstall.previews });

    const planUn = applyAgentSkills({ verb: "uninstall", agents: [], skills: ["gh"], dryRun: true });
    const un = applyAgentSkills({ verb: "uninstall", agents: [], skills: ["gh"], dryRun: false, previews: planUn.previews });
    assert.ok(un.historyEntry?.restorable, "uninstall must produce restorable history entry");
    return un.historyEntry.id;
  });

  // Delete the entire targetRoot (~/.agents/skills) so it is absent at precheck
  const sharedRoot = join(home, ".agents", "skills");
  rmSync(sharedRoot, { recursive: true, force: true });
  assert.equal(existsSync(sharedRoot), false);

  // 1. TOCTOU race: targetRoot is absent at precheck, then swapped to a symlink/junction right before mkdirSync
  const decoyDir = join(root, "decoy");
  mkdirSync(decoyDir, { recursive: true });
  const apiUrl = new URL("../server/api.mjs", import.meta.url).href;
  const preload = join(root, "toctou-symlink-preload.mjs");
  const linkType = process.platform === "win32" ? "junction" : "dir";
  writeFileSync(
    preload,
    `import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
const origMkdir = fs.mkdirSync;
const sharedRoot = path.resolve(${JSON.stringify(sharedRoot)});
let injected = false;
fs.mkdirSync = (p, opts) => {
  if (!injected && path.resolve(String(p)) === sharedRoot) {
    injected = true;
    fs.mkdirSync(path.dirname(sharedRoot), { recursive: true });
    fs.symlinkSync(${JSON.stringify(decoyDir)}, sharedRoot, ${JSON.stringify(linkType)});
  }
  return origMkdir(p, opts);
};
syncBuiltinESMExports();
`,
  );
  const raceRun = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { restoreHistoryEntry } from ${JSON.stringify(apiUrl)};
try {
  restoreHistoryEntry({ historyId: ${JSON.stringify(historyId)} });
  process.exit(1);
} catch (err) {
  if (err?.status !== 409 || err?.code !== "restore_conflict") {
    console.error(err);
    process.exit(2);
  }
}`,
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak },
    },
  );
  assert.equal(raceRun.status, 0, `${raceRun.stdout}\n${raceRun.stderr}`);
  assert.equal(existsSync(join(decoyDir, "gh")), false, "decoy target must remain untouched");

  // 2. Remove symlink so sharedRoot is legitimately absent -> restore must succeed
  rmSync(sharedRoot, { recursive: true, force: true });
  withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    const restored = restoreHistoryEntry({ historyId });
    assert.equal(restored.ok, true);
    assert.equal(existsSync(join(sharedRoot, "gh", ".skill-receipt.json")), true);
  });
});

test("Wave B1: classifyServerError, GET /api/state resilience on corrupt_link_index, and 409 conflict boundaries across all route families", async (t) => {
  // Unit assertions on classifyServerError
  assert.equal(classifyServerError(new TypeError("cannot read properties")).status, 500);
  assert.equal(classifyServerError(Object.assign(new Error("permission denied"), { code: "EACCES" })).status, 500);
  assert.equal(classifyServerError(Object.assign(new Error("no space"), { code: "ENOSPC" })).status, 500);
  assert.deepEqual(
    classifyServerError(Object.assign(new Error("locked"), { code: "installer_lock" })),
    { status: 409, body: { error: "locked", code: "installer_lock" } },
  );
  assert.deepEqual(
    classifyServerError(Object.assign(new Error("corrupt"), { code: "corrupt_link_index" })),
    { status: 409, body: { error: "corrupt", code: "corrupt_link_index" } },
  );
  assert.equal(classifyServerError(new Tier1IntegrityError("mismatch")).status, 400);
  assert.equal(classifyServerError(new Tier1SourceError("invalid Git repository URL: ftp://bad")).status, 400);
  assert.equal(classifyServerError(new Tier1SourceError("cannot fetch commit abc from https://example.com/repo.git")).status, 502);

  const root = mkdtempSync(join(tmpdir(), "sm-waveb-errors-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  const extSrcDir = join(root, "ext-src");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(extSrcDir, { recursive: true });
  writeFileSync(join(extSrcDir, "SKILL.md"), "---\nname: waveb-ext\ndescription: waveb ext skill\n---\n# waveb\n");

  await withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, async () => {
    const srv = await startServer({ port: 0, open: false });
    try {
      const call = async (path, body) => {
        const res = await rawHttp({
          port: srv.port,
          path,
          method: body ? "POST" : "GET",
          body: body && JSON.stringify(body),
          headers: { host: `127.0.0.1:${srv.port}`, "x-session-token": srv.token, "content-type": "application/json" },
        });
        return { status: res.status, body: JSON.parse(res.body) };
      };

      // Install a managed copy + register an external source + create an adoptable foreign dir
      const plan = await call("/api/skills/plan", { installMode: "copy", agents: ["codex"], skills: ["mindmap"] });
      assert.equal((await call("/api/skills/apply", { installMode: "copy", agents: ["codex"], skills: ["mindmap"], previews: plan.body.previews })).status, 200);
      const extPrev = await call("/api/sources/preview", { source: extSrcDir, agentIds: ["codex"] });
      const extAdded = await call("/api/sources/add", { source: extSrcDir, agentIds: ["codex"], preview: extPrev.body.preview });
      assert.equal(extAdded.status, 200, JSON.stringify(extAdded.body));
      const sourceId = extAdded.body.source.id;

      const sharedDir = join(home, ".agents", "skills");
      const foreignDir = join(sharedDir, "adopt-locked-test");
      mkdirSync(foreignDir, { recursive: true });
      writeFileSync(join(foreignDir, "SKILL.md"), "---\nname: adopt-locked-test\ndescription: adoptable\n---\n");
      const foreignInsp = await call("/api/foreign/inspect?locationId=shared&name=adopt-locked-test");
      assert.equal(foreignInsp.status, 200);

      // 1. Corrupt shared canonical-links.json
      const linkIndexPath = join(sharedDir, ".skill-install", "canonical-links.json");
      mkdirSync(dirname(linkIndexPath), { recursive: true });
      writeFileSync(linkIndexPath, "{corrupt-json");

      // GET /api/state MUST still return 200 (not 500) and surface linkIndexCorrupt
      const stateRes = await call("/api/state");
      assert.equal(stateRes.status, 200, JSON.stringify(stateRes.body));
      const sharedLoc = stateRes.body.locations.find((l) => l.id === "shared");
      assert.equal(sharedLoc.linkIndexCorrupt, true);
      assert.ok(sharedLoc.linkIndexError);

      // /api/copy/action, /api/sources/remove, /api/presets/apply, /api/profile/import MUST return 409 corrupt_link_index (never 500 or 400)
      const mindmapRow = sharedLoc.copies.find((c) => c.name === "mindmap");
      const copyCorrupt = await call("/api/copy/action", {
        locationId: "shared",
        name: "mindmap",
        action: "refresh",
        preview: mindmapRow.preview,
      });
      assert.deepEqual([copyCorrupt.status, copyCorrupt.body.code], [409, "corrupt_link_index"]);

      const srcCorrupt = await call("/api/sources/remove", { sourceId, uninstall: true, dryRun: true });
      assert.deepEqual([srcCorrupt.status, srcCorrupt.body.code], [409, "corrupt_link_index"]);

      const presetCorrupt = await call("/api/presets/apply", {
        id: "friends-starter",
        agentIds: ["codex"],
        installMode: "copy",
        dryRun: true,
      });
      assert.deepEqual([presetCorrupt.status, presetCorrupt.body.code], [409, "corrupt_link_index"]);

      const profileCorrupt = await call("/api/profile/import", {
        profile: {
          kind: "parking-skills-profile",
          schemaVersion: 1,
          builtinSkills: ["gh"],
          externalSources: [],
          presets: [],
        },
        agentIds: ["codex"],
        installMode: "copy",
        dryRun: true,
      });
      assert.deepEqual([profileCorrupt.status, profileCorrupt.body.code], [409, "corrupt_link_index"]);

      rmSync(linkIndexPath, { force: true });

      // 2. Live installer_lock on shared -> 409 installer_lock on /api/copy/action (replace) & /api/foreign/adopt
      writeFileSync(join(sharedDir, "mindmap", "SKILL.md"), "---\nname: mindmap\n---\nlocal edit\n");
      const editedState = await call("/api/state");
      const editedRow = editedState.body.locations.find((l) => l.id === "shared").copies.find((c) => c.name === "mindmap");

      const lockDir = join(sharedDir, ".skill-install", "lock");
      mkdirSync(lockDir, { recursive: true });
      writeFileSync(join(lockDir, `${process.pid}-waveb-12345678`), "");
      try {
        const lockedReplace = await call("/api/copy/action", {
          locationId: "shared",
          name: "mindmap",
          action: "replace",
          confirm: "mindmap",
          preview: editedRow.preview,
        });
        assert.deepEqual([lockedReplace.status, lockedReplace.body.code], [409, "installer_lock"]);

        const lockedAdopt = await call("/api/foreign/adopt", {
          locationId: "shared",
          name: "adopt-locked-test",
          preview: foreignInsp.body.preview,
        });
        assert.deepEqual([lockedAdopt.status, lockedAdopt.body.code], [409, "installer_lock"]);
      } finally {
        rmSync(lockDir, { recursive: true, force: true });
      }

      // 3. Stale copy preview returns 409 preview_changed (preserving message)
      const staleCopy = await call("/api/copy/action", {
        locationId: "shared",
        name: "mindmap",
        action: "replace",
        confirm: "mindmap",
        preview: "sha256:stale",
      });
      assert.deepEqual([staleCopy.status, staleCopy.body.code], [409, "preview_changed"]);
      assert.match(staleCopy.body.error, /预览已变化/);

      // 4. Stale foreign adopt & remove previews return 409 preview_changed
      const staleAdopt = await call("/api/foreign/adopt", {
        locationId: "shared",
        name: "adopt-locked-test",
        preview: `sha256:${"0".repeat(64)}`,
      });
      assert.deepEqual([staleAdopt.status, staleAdopt.body.code], [409, "preview_changed"]);

      const staleRemove = await call("/api/foreign/remove", {
        locationId: "shared",
        name: "adopt-locked-test",
        preview: `sha256:${"0".repeat(64)}`,
      });
      assert.deepEqual([staleRemove.status, staleRemove.body.code], [409, "preview_changed"]);
    } finally {
      await new Promise((r) => srv.server.close(r));
    }
  });
});

test("Wave B2: foreign directory with spaces + CJK inspects with adoptable=false, removes cleanly (200), and adopt rejects with 400", async (t) => {
  // Validator unit checks
  assert.equal(isSafeDirEntryName("我的 技能 目录"), true);
  assert.equal(isSafeDirEntryName("trailing-dot."), true);
  assert.equal(isSafeDirEntryName("../escape"), false);
  assert.equal(isSafeDirEntryName("bad\x00name"), false);
  assert.equal(isValidManagedSkillName("我的 技能 目录"), false);
  assert.equal(isValidManagedSkillName("trailing-dot."), false);
  assert.equal(isValidManagedSkillName("valid-skill_1.0"), true);

  const root = mkdtempSync(join(tmpdir(), "sm-waveb-foreign-cjk-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  const sharedDir = join(home, ".agents", "skills");
  const weirdName = "我的 自定义 技能";
  const weirdDir = join(sharedDir, weirdName);
  mkdirSync(weirdDir, { recursive: true });
  writeFileSync(join(weirdDir, "SKILL.md"), "---\nname: custom\ndescription: CJK folder with spaces\n---\n# body\n");

  // Direct inspectForeign also tolerates trailing-dot names without crashing
  const trailingDotInfo = inspectForeign(sharedDir, "trailing-dot.");
  assert.equal(trailingDotInfo.adoptable, false);
  assert.ok(trailingDotInfo.adoptReason);

  await withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, async () => {
    const srv = await startServer({ port: 0, open: false });
    try {
      const call = async (path, body) => {
        const res = await rawHttp({
          port: srv.port,
          path,
          method: body ? "POST" : "GET",
          body: body && JSON.stringify(body),
          headers: { host: `127.0.0.1:${srv.port}`, "x-session-token": srv.token, "content-type": "application/json" },
        });
        return { status: res.status, body: JSON.parse(res.body) };
      };

      const insp = await call(`/api/foreign/inspect?locationId=shared&name=${encodeURIComponent(weirdName)}`);
      assert.equal(insp.status, 200, JSON.stringify(insp.body));
      assert.equal(insp.body.kind, "foreign-dir");
      assert.equal(insp.body.adoptable, false);
      assert.ok(insp.body.adoptReason, "must explain why entry is not adoptable");
      assert.match(insp.body.preview, /^sha256:[0-9a-f]{64}$/);

      // Adopt MUST reject invalid managed name with HTTP 400 bad_request
      const adoptRes = await call("/api/foreign/adopt", {
        locationId: "shared",
        name: weirdName,
        preview: insp.body.preview,
      });
      assert.deepEqual([adoptRes.status, adoptRes.body.code], [400, "bad_request"]);

      // Remove MUST succeed with HTTP 200 and archive the foreign directory cleanly (no HTTP 500)
      const remRes = await call("/api/foreign/remove", {
        locationId: "shared",
        name: weirdName,
        preview: insp.body.preview,
      });
      assert.equal(remRes.status, 200, JSON.stringify(remRes.body));
      assert.equal(remRes.body.ok, true);
      assert.equal(existsSync(weirdDir), false);
      assert.equal(existsSync(join(remRes.body.backup, "SKILL.md")), true);

      // Restoring the archived foreign CJK directory also succeeds
      const restoreRes = await call("/api/history/restore", { historyId: remRes.body.historyEntry.id });
      assert.equal(restoreRes.status, 200, JSON.stringify(restoreRes.body));
      assert.equal(existsSync(join(weirdDir, "SKILL.md")), true);
    } finally {
      await new Promise((r) => srv.server.close(r));
    }
  });
});

test("Wave B3: appendHistoryEntry is NOT recorded on 0-write failures or no-ops across all API mutators", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "sm-waveb-history-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  const extSrcDir = join(root, "ext-src");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(extSrcDir, { recursive: true });
  writeFileSync(join(extSrcDir, "SKILL.md"), "---\nname: hist-ext\ndescription: history gate test\n---\n# v1\n");

  await withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, async () => {
    const sharedDir = join(home, ".agents", "skills");
    const codexDir = join(home, ".codex", "skills");
    const historyCount = () => loadHistoryRecords(bak).length;

    // 1. applyAgentSkills: 0-write install blocked by foreign occupant -> no history entry
    mkdirSync(join(sharedDir, "mindmap"), { recursive: true });
    writeFileSync(join(sharedDir, "mindmap", "SKILL.md"), "foreign occupant");
    const planBlocked = planAgentSkills({ installMode: "copy", agents: ["codex"], skills: ["mindmap"] });
    const resBlocked = applyAgentSkills({
      installMode: "copy",
      agents: ["codex"],
      skills: ["mindmap"],
      previews: planBlocked.previews,
    });
    assert.equal(resBlocked.historyEntry, null);
    assert.equal(historyCount(), 0);
    rmSync(join(sharedDir, "mindmap"), { recursive: true, force: true });

    // 2. addExternalSourceApi: 0-write failure under live installer_lock -> no history entry
    const extPrev = previewExternalSourceApi({ source: extSrcDir, agentIds: ["codex"] });
    const lockDir = join(sharedDir, ".skill-install", "lock");
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, `${process.pid}-hist-12345678`), "");
    try {
      const extFail = addExternalSourceApi({ source: extSrcDir, agentIds: ["codex"], preview: extPrev.preview });
      assert.equal(extFail.ok, false);
      assert.equal(extFail.historyEntry, null);
      assert.equal(historyCount(), 0);
    } finally {
      rmSync(lockDir, { recursive: true, force: true });
    }

    // Install external source cleanly so we can test 0-update external update
    const extPrev2 = previewExternalSourceApi({ source: extSrcDir, agentIds: ["codex"] });
    const extOk = addExternalSourceApi({ source: extSrcDir, agentIds: ["codex"], preview: extPrev2.preview });
    assert.equal(extOk.ok, true);
    assert.ok(extOk.historyEntry);
    const afterExtAdd = historyCount();

    // 3. updateExternalSourcesApi: 0 updates (already up-to-date) -> no history entry
    const updNoop = await updateExternalSourcesApi({ sourceId: extOk.source.id });
    assert.equal(updNoop.ok, true);
    assert.equal(updNoop.historyEntry, null);
    assert.equal(historyCount(), afterExtAdd);

    // 4. applyPresetApi: 0-write failure under live lock -> no history entry
    savePresetApi({ id: "hist-preset", title: "Hist Preset", skills: ["gh"] });
    const afterPresetSave = historyCount();
    const presetDry = applyPresetApi({ id: "hist-preset", agentIds: ["codex"], installMode: "copy", dryRun: true });
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, `${process.pid}-preset-12345678`), "");
    try {
      const presetFail = applyPresetApi({
        id: "hist-preset",
        agentIds: ["codex"],
        installMode: "copy",
        dryRun: false,
        preview: presetDry.preview,
      });
      assert.equal(presetFail.ok, false);
      assert.equal(presetFail.historyEntry, null);
      assert.equal(historyCount(), afterPresetSave);
    } finally {
      rmSync(lockDir, { recursive: true, force: true });
    }

    // 5. importProfileApi: 0-write failure under live lock AND 0-write no-op re-import -> no history entry
    const profileDoc = {
      kind: "parking-skills-profile",
      schemaVersion: 1,
      builtinSkills: ["gh"],
      externalSources: [],
      presets: [],
    };
    const impDry = importProfileApi({ profile: profileDoc, agentIds: ["codex"], installMode: "copy", dryRun: true });
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, `${process.pid}-imp-12345678`), "");
    try {
      const impFail = importProfileApi({
        profile: profileDoc,
        agentIds: ["codex"],
        installMode: "copy",
        dryRun: false,
        preview: impDry.preview,
      });
      assert.equal(impFail.ok, false);
      assert.equal(impFail.historyEntry, null);
      assert.equal(historyCount(), afterPresetSave);
    } finally {
      rmSync(lockDir, { recursive: true, force: true });
    }

    // Install gh once, then re-import same profile (0 copies, 0 sources, 0 presets persisted -> no false +0 history)
    const impOk = importProfileApi({
      profile: profileDoc,
      agentIds: ["codex"],
      installMode: "copy",
      dryRun: false,
      preview: impDry.preview,
    });
    assert.equal(impOk.ok, true);
    assert.ok(impOk.historyEntry);
    const afterImpOk = historyCount();

    const impNoopDry = importProfileApi({ profile: profileDoc, agentIds: ["codex"], installMode: "copy", dryRun: true });
    const impNoop = importProfileApi({
      profile: profileDoc,
      agentIds: ["codex"],
      installMode: "copy",
      dryRun: false,
      preview: impNoopDry.preview,
    });
    assert.equal(impNoop.ok, true);
    assert.equal(impNoop.historyEntry, null);
    assert.equal(historyCount(), afterImpOk);

    // 6. fixDirectoryIssue 409: duplicate copy in codex locked so delegated applyAgentSkills removes 0 items -> throws 409 and writes 0 history
    const dupInstall = installToLocations({ locations: ["codex"], skills: ["gh"], installMode: "copy" });
    assert.deepEqual(dupInstall.results[0].created, ["gh"]);
    const dupPreview = buildSnapshot().locations.find((l) => l.id === "codex").copies.find((c) => c.name === "gh").preview;
    const codexLockDir = join(codexDir, ".skill-install", "lock");
    mkdirSync(codexLockDir, { recursive: true });
    writeFileSync(join(codexLockDir, `${process.pid}-fix-12345678`), "");
    try {
      assert.throws(
        () => fixDirectoryIssue({ kind: "duplicate-remove", locationId: "codex", skillName: "gh", preview: dupPreview }),
        (err) => err.status === 409,
      );
      assert.equal(historyCount(), afterImpOk, "failed fixDirectoryIssue 409 must not record a history entry");
    } finally {
      rmSync(codexLockDir, { recursive: true, force: true });
    }
  });
});

test("Wave B1: restoreHistoryEntry rollback catch preserves primary error when rollback cleanup itself throws", (t) => {
  const root = mkdtempSync(join(tmpdir(), "sm-waveb-rollback-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(join(home, ".claude"), { recursive: true });

  const historyId = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    const plan = planAgentSkills({ installMode: "copy", agents: ["codex", "claude"], skills: ["gh"] });
    const inst = applyAgentSkills({
      installMode: "copy",
      agents: ["codex", "claude"],
      skills: ["gh"],
      previews: plan.previews,
    });
    assert.equal(inst.targets.every((x) => x.ok), true);

    const rmPlan = planAgentSkills({ verb: "uninstall", agents: [], skills: ["gh"] });
    const uninst = applyAgentSkills({
      verb: "uninstall",
      agents: [],
      skills: ["gh"],
      previews: rmPlan.previews,
    });
    assert.ok(uninst.historyEntry?.restorable);
    return uninst.historyEntry.id;
  });

  // In a child process, after job #1 (shared copy) restores and before job #2 (claude link) executes:
  // 1) place a live installer_lock on shared so rollback uninstallSkill() throws installer_lock
  // 2) occupy claude/gh so job #2 fails with primary 409 restore_conflict
  // Verify restoreHistoryEntry surfaces the PRIMARY 409 restore_conflict, NEVER the rollback installer_lock.
  const sharedRoot = join(home, ".agents", "skills");
  const claudeRoot = join(home, ".claude", "skills");
  const preload = join(root, "rollback-hook.mjs");
  const apiUrl = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../server/api.mjs")).href;
  writeFileSync(
    preload,
    `import fs from "node:fs";
import { join, resolve } from "node:path";
import { syncBuiltinESMExports } from "node:module";
const sharedStateLockPrefix = join(resolve(${JSON.stringify(sharedRoot)}), ".skill-install", "lock-").toLowerCase();
const claudeRoot = resolve(${JSON.stringify(claudeRoot)});
const origSymlinkSync = fs.symlinkSync;
const origMkdirSync = fs.mkdirSync;
let primaryFailed = false;
globalThis.__rollbackThrew = false;
fs.symlinkSync = function(target, path, type) {
  if (!primaryFailed && resolve(String(path)).toLowerCase().startsWith(claudeRoot.toLowerCase())) {
    primaryFailed = true;
    throw Object.assign(new Error("simulated primary symlink failure"), { code: "EPERM" });
  }
  return origSymlinkSync.call(this, target, path, type);
};
fs.mkdirSync = function(path, opts) {
  if (primaryFailed && resolve(String(path)).toLowerCase().startsWith(sharedStateLockPrefix)) {
    globalThis.__rollbackThrew = true;
    throw Object.assign(new Error("simulated rollback failure"), { code: "EACCES" });
  }
  return origMkdirSync.call(this, path, opts);
};
syncBuiltinESMExports();
`,
  );

  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { restoreHistoryEntry } from ${JSON.stringify(apiUrl)};
try {
  restoreHistoryEntry({ historyId: ${JSON.stringify(historyId)} });
  process.exit(1);
} catch (err) {
  if (err?.status !== 409 || err?.code !== "restore_conflict") {
    console.error("UNEXPECTED:", err?.status, err?.code, err?.message);
    process.exit(2);
  }
  if (!globalThis.__rollbackThrew) {
    console.error("EXPECTED rollback cleanup to throw");
    process.exit(3);
  }
}`,
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak },
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test("Round 2 P1-4: holding .history.lock during applyPresetApi or restoreHistoryEntry returns HTTP 200 with committed writes and historyWarning, and classifyServerError forwards zeroWrite", async (t) => {
  // 1. classifyServerError forwards zeroWrite only when explicitly true
  assert.deepEqual(
    classifyServerError(Object.assign(new Error("blocked"), { status: 409, code: "conflict", zeroWrite: true })),
    { status: 409, body: { error: "blocked", code: "conflict", zeroWrite: true } },
  );
  assert.equal(
    classifyServerError(Object.assign(new Error("busy"), { status: 409, code: "history_conflict" })).body.zeroWrite,
    undefined,
  );

  const root = mkdtempSync(join(tmpdir(), "sm-r2-history-lock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(bak, { recursive: true });

  // Hold .history.lock from a live child process so withDirLock times out with 409 history_conflict
  const fsPrimUrl = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../../../scripts/skill-fs-primitives.mjs")).href;
  const historyLockDir = join(bak, ".history.lock");
  const readyFile = join(root, "hist-lock-ready");
  const releaseFile = join(root, "hist-lock-release");
  const holder = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import fs from "node:fs";
import { withDirLock, sleepSync } from ${JSON.stringify(fsPrimUrl)};
withDirLock(${JSON.stringify(historyLockDir)}, { timeoutMs: 2000 }, () => {
  fs.writeFileSync(${JSON.stringify(readyFile)}, "1");
  const until = Date.now() + 15000;
  while (!fs.existsSync(${JSON.stringify(releaseFile)}) && Date.now() < until) sleepSync(15);
});`,
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );

  try {
    const waitUntil = Date.now() + 5000;
    while (!existsSync(readyFile) && Date.now() < waitUntil) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(existsSync(readyFile), true, "child process must hold .history.lock");

    await withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, async () => {
      const srv = await startServer({ port: 0, open: false });
      try {
        const call = async (path, body) => {
          const res = await rawHttp({
            port: srv.port,
            path,
            method: "POST",
            body: JSON.stringify(body),
            headers: { host: `127.0.0.1:${srv.port}`, "x-session-token": srv.token, "content-type": "application/json" },
          });
          return { status: res.status, body: JSON.parse(res.body) };
        };

        const saveRes = await call("/api/presets/save", { id: "lock-preset", title: "Lock Preset", skills: ["gh"] });
        assert.equal(saveRes.status, 200, JSON.stringify(saveRes.body));
        assert.equal(saveRes.body.historyEntry, null);
        assert.match(saveRes.body.historyWarning, /操作历史记录失败/);

        const dryRes = await call("/api/presets/apply", {
          id: "lock-preset",
          agentIds: ["codex"],
          installMode: "copy",
          dryRun: true,
        });
        assert.equal(dryRes.status, 200);

        const applyRes = await call("/api/presets/apply", {
          id: "lock-preset",
          agentIds: ["codex"],
          installMode: "copy",
          dryRun: false,
          preview: dryRes.body.preview,
        });
        assert.equal(applyRes.status, 200, `must NOT fail with 409 after writing disk: ${JSON.stringify(applyRes.body)}`);
        assert.equal(applyRes.body.ok, true);
        assert.equal(existsSync(join(home, ".agents", "skills", "gh", "SKILL.md")), true, "gh must be written to disk");
        assert.equal(applyRes.body.historyEntry, null);
        assert.match(applyRes.body.historyWarning, /操作历史记录失败/);

        // Pre-write blocked external source add returns 409 with zeroWrite: true
        const badExtDir = join(root, "bad-ext");
        mkdirSync(badExtDir, { recursive: true });
        writeFileSync(join(badExtDir, "SKILL.md"), "---\nname: gh\ndescription: collides with builtin\n---\n");
        const badPrev = await call("/api/sources/preview", { source: badExtDir, agentIds: ["codex"] });
        assert.equal(badPrev.status, 200);
        const badAdd = await call("/api/sources/add", {
          source: badExtDir,
          agentIds: ["codex"],
          preview: badPrev.body.preview,
        });
        assert.equal(badAdd.status, 409);
        assert.equal(badAdd.body.zeroWrite, true);
      } finally {
        await new Promise((r) => srv.server.close(r));
      }
    });
  } finally {
    writeFileSync(releaseFile, "go", "utf8");
    await new Promise((r) => holder.on("close", r));
  }

  // Also verify restoreHistoryEntry returns 200 + historyWarning when .history.lock is held during post-restore status update
  const foreignRoot = join(home, ".agents", "skills");
  const fDir = join(foreignRoot, "restore-warn-foreign");
  mkdirSync(fDir, { recursive: true });
  writeFileSync(join(fDir, "SKILL.md"), "---\nname: restore-warn-foreign\n---\n# keep\n");
  const removed = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    const info = inspectForeignEntry({ locationId: "shared", name: "restore-warn-foreign" });
    return removeForeignEntry({ locationId: "shared", name: "restore-warn-foreign", preview: info.preview });
  });
  assert.ok(removed.historyEntry?.id);

  const ready2 = join(root, "hist-lock-ready-2");
  const release2 = join(root, "hist-lock-release-2");
  const holder2 = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import fs from "node:fs";
import { withDirLock, sleepSync } from ${JSON.stringify(fsPrimUrl)};
withDirLock(${JSON.stringify(historyLockDir)}, { timeoutMs: 2000 }, () => {
  fs.writeFileSync(${JSON.stringify(ready2)}, "1");
  const until = Date.now() + 15000;
  while (!fs.existsSync(${JSON.stringify(release2)}) && Date.now() < until) sleepSync(15);
});`,
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  try {
    const waitUntil = Date.now() + 5000;
    while (!existsSync(ready2) && Date.now() < waitUntil) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(existsSync(ready2), true);
    const restored = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () =>
      restoreHistoryEntry({ historyId: removed.historyEntry.id }),
    );
    assert.equal(restored.ok, true);
    assert.equal(existsSync(join(fDir, "SKILL.md")), true, "foreign dir must be restored on disk");
    assert.match(restored.historyWarning, /更新历史状态失败/);
  } finally {
    writeFileSync(release2, "go", "utf8");
    await new Promise((r) => holder2.on("close", r));
  }
});

test("Baseline P1: restore-foreign-entry rejects symlink/junction-replaced or recreated parent dir with 409 restore_conflict and writes nothing to decoy target", (t) => {
  const root = mkdtempSync(join(tmpdir(), "sm-baseline-p1-foreign-restore-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  const sharedDir = join(home, ".agents", "skills");
  const decoyDir = join(root, "decoy-target");
  mkdirSync(join(sharedDir, "my-foreign"), { recursive: true });
  mkdirSync(decoyDir, { recursive: true });
  writeFileSync(join(sharedDir, "my-foreign", "SKILL.md"), "---\nname: my-foreign\ndescription: orig\n---\n# orig\n");

  const removed = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    const info = inspectForeignEntry({ locationId: "shared", name: "my-foreign" });
    return removeForeignEntry({ locationId: "shared", name: "my-foreign", preview: info.preview });
  });
  assert.equal(removed.ok, true);
  assert.ok(removed.backup && existsSync(join(removed.backup, "SKILL.md")));

  // 1. Replace sharedDir with a junction/symlink pointing to decoyDir -> must reject 409 restore_conflict and leave decoyDir empty
  rmSync(sharedDir, { recursive: true, force: true });
  symlinkSync(decoyDir, sharedDir, process.platform === "win32" ? "junction" : "dir");
  withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    assert.throws(
      () => restoreHistoryEntry({ historyId: removed.historyEntry.id }),
      (err) => err.status === 409 && err.code === "restore_conflict",
    );
  });
  assert.equal(existsSync(join(decoyDir, "my-foreign")), false, "must NEVER move backup into junction target");
  assert.equal(existsSync(join(removed.backup, "SKILL.md")), true, "backup must remain intact after rejection");

  // 2. Replace symlink with a newly created real directory at the same path (different fileId) -> still rejects 409 restore_conflict
  rmSync(sharedDir, { recursive: true, force: true });
  mkdirSync(sharedDir, { recursive: true });
  withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    assert.throws(
      () => restoreHistoryEntry({ historyId: removed.historyEntry.id }),
      (err) => err.status === 409 && err.code === "restore_conflict",
    );
  });
  assert.equal(existsSync(join(sharedDir, "my-foreign")), false, "must reject recreated parent dir with changed fileId");
  assert.equal(existsSync(join(removed.backup, "SKILL.md")), true, "backup must still remain intact");
});

test("Baseline P2: removeExternalSourceApi records partial history entry when copies are deleted despite .sources.lock registry_conflict", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "sm-baseline-p2-remove-hist-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  const extSrcDir = join(root, "ext-src");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(extSrcDir, { recursive: true });
  writeFileSync(join(extSrcDir, "SKILL.md"), "---\nname: p2-ext-skill\ndescription: p2 test\n---\n# v1\n");

  const { sourceId, preview } = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    const prev = previewExternalSourceApi({ source: extSrcDir, agentIds: ["codex"] });
    const added = addExternalSourceApi({ source: extSrcDir, agentIds: ["codex"], preview: prev.preview });
    assert.equal(added.ok, true);
    const rmDry = removeExternalSourceApi({ sourceId: added.source.id, uninstall: true, dryRun: true });
    assert.equal(rmDry.ok, true);
    return { sourceId: added.source.id, preview: rmDry.preview };
  });

  const beforeHistoryCount = loadHistoryRecords(bak).length;
  const fsPrimUrl = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../../../scripts/skill-fs-primitives.mjs")).href;
  const sourcesLockDir = join(home, ".parking-agents", ".sources.lock");
  const readyFile = join(root, "src-lock-ready");
  const releaseFile = join(root, "src-lock-release");
  const holder = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import fs from "node:fs";
import { withDirLock, sleepSync } from ${JSON.stringify(fsPrimUrl)};
withDirLock(${JSON.stringify(sourcesLockDir)}, { timeoutMs: 2000 }, () => {
  fs.writeFileSync(${JSON.stringify(readyFile)}, "1");
  const until = Date.now() + 15000;
  while (!fs.existsSync(${JSON.stringify(releaseFile)}) && Date.now() < until) sleepSync(15);
});`,
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );

  try {
    const waitUntil = Date.now() + 5000;
    while (!existsSync(readyFile) && Date.now() < waitUntil) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(existsSync(readyFile), true, "child process must hold .sources.lock");

    const res = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () =>
      removeExternalSourceApi({ sourceId, uninstall: true, dryRun: false, preview }),
    );
    assert.equal(res.ok, false);
    assert.equal(res.code, "registry_conflict");
    assert.equal(existsSync(join(home, ".agents", "skills", "p2-ext-skill")), false, "installed copy was removed on disk");
    assert.ok(res.historyEntry, "must record partial history entry when copies were deleted on disk");
    assert.equal(res.historyEntry.verb, "external-remove");
    assert.match(res.historyEntry.summary, /已清理 1 个未修改副本/);
    assert.match(res.historyEntry.summary, /来源登记/);
    assert.equal(loadHistoryRecords(bak).length, beforeHistoryCount + 1);
  } finally {
    writeFileSync(releaseFile, "go", "utf8");
    await new Promise((r) => holder.on("close", r));
  }
});

test("Codex R2 P1-2: restore-foreign-entry closes TOCTOU window when root is swapped to a junction during absBackup lstatSync", (t) => {
  const root = mkdtempSync(join(tmpdir(), "sm-r2-p1-2-toctou-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  const sharedDir = join(home, ".agents", "skills");
  const decoyDir = join(root, "decoy-target");
  const movedRealDir = join(root, "real-skills-moved");
  mkdirSync(join(sharedDir, "toctou-foreign"), { recursive: true });
  mkdirSync(decoyDir, { recursive: true });
  writeFileSync(
    join(sharedDir, "toctou-foreign", "SKILL.md"),
    "---\nname: toctou-foreign\ndescription: orig\n---\n# orig\n",
  );

  const removed = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    const info = inspectForeignEntry({ locationId: "shared", name: "toctou-foreign" });
    return removeForeignEntry({ locationId: "shared", name: "toctou-foreign", preview: info.preview });
  });
  assert.equal(removed.ok, true);
  assert.ok(removed.backup && existsSync(join(removed.backup, "SKILL.md")));

  const apiUrl = new URL("../server/api.mjs", import.meta.url).href;
  const preload = join(root, "swap-on-backup-lstat-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
const origLstat = fs.lstatSync;
const absBackup = path.resolve(${JSON.stringify(removed.backup)}).toLowerCase();
const sharedDir = path.resolve(${JSON.stringify(sharedDir)});
const movedRealDir = path.resolve(${JSON.stringify(movedRealDir)});
const decoyDir = path.resolve(${JSON.stringify(decoyDir)});
let swapped = false;
fs.lstatSync = (p, ...rest) => {
  const res = origLstat(p, ...rest);
  if (!swapped && path.resolve(String(p)).toLowerCase() === absBackup) {
    swapped = true;
    fs.renameSync(sharedDir, movedRealDir);
    fs.symlinkSync(decoyDir, sharedDir, process.platform === "win32" ? "junction" : "dir");
  }
  return res;
};
syncBuiltinESMExports();
`,
  );

  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { restoreHistoryEntry } from ${JSON.stringify(apiUrl)};
try {
  restoreHistoryEntry({ historyId: ${JSON.stringify(removed.historyEntry.id)} });
  console.log(JSON.stringify({ threw: false }));
} catch (err) {
  console.log(JSON.stringify({ threw: true, status: err.status, code: err.code, message: err.message }));
}`,
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak, HOME: home, USERPROFILE: home },
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const outcome = JSON.parse(run.stdout);
  assert.equal(outcome.threw, true, "TOCTOU swap during absBackup lstatSync MUST be rejected");
  assert.equal(outcome.status, 409);
  assert.equal(outcome.code, "restore_conflict");
  assert.equal(existsSync(join(decoyDir, "toctou-foreign")), false, "ZERO files may be written to decoy target");
  assert.equal(existsSync(join(removed.backup, "SKILL.md")), true, "original backup MUST remain intact");

  // Also restore original sharedDir and verify that while pin file is held during renameSync(absBackup, destPath),
  // Windows structurally blocks renaming root with EPERM so restore completes into the real directory only.
  if (process.platform === "win32") {
    rmSync(sharedDir, { recursive: true, force: true });
    renameSync(movedRealDir, sharedDir);
    const pinPreload = join(root, "swap-during-move-preload.mjs");
    const pinOutcomeFile = join(root, "pin-outcome.json");
    writeFileSync(
      pinPreload,
      `import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
const origRename = fs.renameSync;
const absBackup = path.resolve(${JSON.stringify(removed.backup)}).toLowerCase();
const sharedDir = path.resolve(${JSON.stringify(sharedDir)});
const movedRealDir = path.resolve(${JSON.stringify(movedRealDir)});
let renameBlockedCode = null;
fs.renameSync = (from, to) => {
  if (path.resolve(String(from)).toLowerCase() === absBackup) {
    try {
      origRename(sharedDir, movedRealDir);
    } catch (err) {
      renameBlockedCode = err.code || "ERR";
    }
    fs.writeFileSync(${JSON.stringify(pinOutcomeFile)}, JSON.stringify({ renameBlockedCode }));
  }
  return origRename(from, to);
};
syncBuiltinESMExports();
`,
    );
    const pinRun = spawnSync(
      process.execPath,
      [
        "--import",
        pathToFileURL(pinPreload).href,
        "--input-type=module",
        "-e",
        `import { restoreHistoryEntry } from ${JSON.stringify(apiUrl)};
console.log(JSON.stringify(restoreHistoryEntry({ historyId: ${JSON.stringify(removed.historyEntry.id)} })));`,
      ],
      {
        encoding: "utf8",
        windowsHide: true,
        env: { ...process.env, PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak, HOME: home, USERPROFILE: home },
      },
    );
    assert.equal(pinRun.status, 0, `${pinRun.stdout}\n${pinRun.stderr}`);
    const pinCheck = JSON.parse(readFileSync(pinOutcomeFile, "utf8"));
    assert.ok(
      pinCheck.renameBlockedCode === "EPERM" || pinCheck.renameBlockedCode === "EBUSY",
      `expected Windows pin handle to block root rename, got ${JSON.stringify(pinCheck)}`,
    );
    assert.equal(existsSync(join(sharedDir, "toctou-foreign", "SKILL.md")), true);
    assert.equal(existsSync(join(decoyDir, "toctou-foreign")), false);
  }
});

test("Codex R2 P2-4: ENOSPC on sources.json renameSync during removeExternalSourceApi preserves HTTP 500 ENOSPC and records partial external-remove history", (t) => {
  const root = mkdtempSync(join(tmpdir(), "sm-r2-p2-4-enospc-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const bak = join(root, "backups");
  const extSrcDir = join(root, "ext-src");
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(extSrcDir, { recursive: true });
  writeFileSync(join(extSrcDir, "SKILL.md"), "---\nname: enospc-ext-skill\ndescription: p2-4\n---\n# v1\n");

  const { sourceId } = withEnv({ PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak }, () => {
    const prev = previewExternalSourceApi({ source: extSrcDir, agentIds: ["codex"] });
    const added = addExternalSourceApi({ source: extSrcDir, agentIds: ["codex"], preview: prev.preview });
    assert.equal(added.ok, true);
    return { sourceId: added.source.id };
  });

  const beforeHistoryCount = loadHistoryRecords(bak).length;
  const serverUrl = new URL("../server/server.mjs", import.meta.url).href;
  const sourcesJsonPath = join(home, ".parking-agents", "sources.json");
  const preload = join(root, "enospc-sources-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
const origRename = fs.renameSync;
const targetSources = path.resolve(${JSON.stringify(sourcesJsonPath)}).toLowerCase();
fs.renameSync = (from, to) => {
  if (path.resolve(String(to)).toLowerCase() === targetSources) {
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  }
  return origRename(from, to);
};
syncBuiltinESMExports();
`,
  );

  const outFile = join(root, "http-result.json");
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import fs from "node:fs";
import http from "node:http";
import { startServer } from ${JSON.stringify(serverUrl)};
const post = (srv, path, payload) => new Promise((resolveReq, rejectReq) => {
  const req = http.request({
    hostname: "127.0.0.1",
    port: srv.port,
    path,
    method: "POST",
    headers: {
      host: "127.0.0.1:" + srv.port,
      "x-session-token": srv.token,
      "content-type": "application/json",
    },
  }, (r) => {
    let body = "";
    r.on("data", (c) => { body += c; });
    r.on("end", () => resolveReq({ status: r.statusCode, body }));
  });
  req.on("error", rejectReq);
  req.end(JSON.stringify(payload));
});
const srv = await startServer({ port: 0, open: false, trackRuntime: false });
try {
  const dry = await post(srv, "/api/sources/remove", { sourceId: ${JSON.stringify(sourceId)}, uninstall: true, dryRun: true });
  const preview = JSON.parse(dry.body).preview;
  const res = await post(srv, "/api/sources/remove", { sourceId: ${JSON.stringify(sourceId)}, uninstall: true, dryRun: false, preview });
  fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify(res));
} finally {
  await new Promise((r) => srv.server.close(r));
}`,
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: bak, HOME: home, USERPROFILE: home },
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const httpRes = JSON.parse(readFileSync(outFile, "utf8"));
  assert.equal(httpRes.status, 500, `expected HTTP 500 on ENOSPC, got ${httpRes.status}: ${httpRes.body}`);
  assert.match(httpRes.body, /ENOSPC/);
  assert.equal(existsSync(join(home, ".agents", "skills", "enospc-ext-skill")), false, "installed copy was already removed on disk");

  const recordsAfter = loadHistoryRecords(bak);
  assert.equal(recordsAfter.length, beforeHistoryCount + 1, "partial external-remove history MUST be recorded despite ENOSPC");
  assert.equal(recordsAfter[0].verb, "external-remove");
  assert.match(recordsAfter[0].summary, /已清理 1 个未修改副本/);
  assert.match(recordsAfter[0].summary, /ENOSPC/);
});
