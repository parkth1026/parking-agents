import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { AGENTS, SKILL_LOCATIONS, detectAgent, resolveInstructionPath, resolveLocationPath } from "../../../scripts/agent-registry.mjs";
import { removeSkillEntries, scanSkillDir } from "../server/skill-ops.mjs";
import { buildSnapshot, installToLocations, readPrompt, removeFromLocation, uninstallRepoFromLocations, writePrompt } from "../server/api.mjs";
import { startServer } from "../server/server.mjs";

function withEnv(patch, fn) {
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
      assert.equal(resolveInstructionPath(codex, codex.instructionFiles[1]), join(customCodex, "AGENTS.md"));
      assert.equal(detectAgent(codex).detected, true);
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
      assert.equal(empty.sha256, null);

      const created = writePrompt({ agentId: "codex", fileId: "agents-md", content: "第一行\n第二行\n", baseSha256: null });
      assert.equal(created.exists, true);
      assert.equal(created.backup, null);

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
      res.on("end", () => resolvePromise({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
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
