import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { AGENTS, SKILL_LOCATIONS } from "../../../scripts/agent-registry.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");

function makeSandbox() {
  const root = mkdtempSync(join(tmpdir(), "sm-e2e-smoke-"));
  const home = join(root, "home");
  const backup = join(root, "backups");
  const xdg = join(home, ".config");
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(backup, { recursive: true });
  mkdirSync(xdg, { recursive: true });

  const envPatch = {
    PARKING_AGENTS_HOME: home,
    PARKING_AGENTS_BACKUP_DIR: backup,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: xdg,
  };
  for (const loc of SKILL_LOCATIONS) {
    for (const k of [...(loc.root?.envVars ?? []), ...(loc.root?.envFileVars ?? [])]) envPatch[k] = "";
  }
  for (const agent of AGENTS) {
    for (const k of [...(agent.configRoot?.envVars ?? []), ...(agent.configRoot?.envFileVars ?? [])]) envPatch[k] = "";
  }
  const saved = {};
  for (const [k, v] of Object.entries(envPatch)) {
    saved[k] = process.env[k];
    if (v === "") delete process.env[k];
    else process.env[k] = v;
  }
  return {
    cleanup() {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("技能管理工作台常驻冒烟：1440px 全屏与 960px 半屏渲染无溢出且控制台零报错", async ({ page }) => {
  expect(existsSync(join(appDir, "dist", "index.html"))).toBe(true);
  const sb = makeSandbox();
  let srv = null;
  try {
    const serverUrl = `${pathToFileURL(join(appDir, "server", "server.mjs")).href}?t=${Date.now()}`;
    const { startServer } = await import(serverUrl);
    srv = await startServer({ port: 0, open: false, trackRuntime: false });

    const consoleErrors = [];
    page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`console.error: ${msg.text()}`);
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(srv.url);
    const nav = page.getByRole("navigation", { name: "主导航" });
    await expect(nav.getByRole("button", { name: /技能仓库/ })).toBeVisible();
    await expect(nav.getByRole("button", { name: /Global Instructions/ })).toBeVisible();

    const overflow1440 = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    );
    expect(overflow1440).toBe(true);

    // 切到 Global Instructions 页并在 960px 半屏下检验双视口不横向溢出、编辑区与列表并排可见
    await nav.getByRole("button", { name: /Global Instructions/ }).click();
    await page.setViewportSize({ width: 960, height: 900 });
    await expect(page.locator("textarea").first()).toBeVisible();

    const layoutCheck960 = await page.evaluate(() => {
      const noHorizontalOverflow =
        document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
      const textarea = document.querySelector("textarea");
      const rect = textarea?.getBoundingClientRect();
      return {
        noHorizontalOverflow,
        editorTop: rect ? rect.top : 9999,
      };
    });
    expect(layoutCheck960.noHorizontalOverflow).toBe(true);
    // 半屏下编辑器必须在首屏上半部并排呈现，不能跌落到上下堆叠折叠区外
    expect(layoutCheck960.editorTop).toBeLessThan(420);
    expect(consoleErrors).toEqual([]);
  } finally {
    if (srv) await new Promise((r) => srv.server.close(r));
    sb.cleanup();
  }
});

test("两处都同步时允许移除重复副本，保留共享目录有改动的副本", async ({ page }) => {
  const sb = makeSandbox();
  const home = process.env.PARKING_AGENTS_HOME;
  const shared = join(home, ".agents", "skills");
  const own = join(home, ".codex", "skills");
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    const { installSkill, resolveSkillDir } = await import("../../../scripts/skill-install-copy.mjs");
    for (const name of ["clone-to-worktree", "story-principles"]) {
      const skill = resolveSkillDir(resolve(appDir, "../../skills/pub", name));
      for (const targetRoot of [shared, own]) expect(installSkill({ targetRoot, skill }).action).toBe("installed");
    }
    const edited = join(shared, "story-principles", "SKILL.md");
    const clean = join(shared, "clone-to-worktree", "SKILL.md");
    const original = readFileSync(clean);
    writeFileSync(edited, "local edit");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);
    await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: /本机状态/ }).click();
    await expect(page.getByRole("row").filter({ hasText: "story-principles" }).getByRole("button", { name: "仅查看" })).toBeDisabled();
    await page.getByRole("button", { name: "移除受管重复副本 (1)" }).click();
    await expect(page.getByText(/已移除 1 个重复副本/)).toBeVisible();
    expect(existsSync(join(own, "clone-to-worktree"))).toBe(false);
    expect(readFileSync(clean)).toEqual(original);
    expect(readFileSync(edited, "utf8")).toBe("local edit");
    expect(existsSync(join(own, "story-principles", "SKILL.md"))).toBe(true);
  } finally {
    if (srv) await new Promise(done => srv.server.close(done));
    sb.cleanup();
  }
});

test("共享副本有本地修改时，只更新独立目录，刷新与卸载保护改动", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(8000);
  const sb = makeSandbox();
  const home = process.env.PARKING_AGENTS_HOME;
  const name = "story-workflow";
  const shared = join(home, ".agents", "skills");
  const own = join(home, ".claude", "skills");
  const src = resolve(appDir, "../../skills/workflow", name);
  const local = join(shared, name, "SKILL.md");
  const other = join(own, name, "SKILL.md");
  const foreign = join(own, "unmanaged", "SKILL.md");
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    const { installSkill, resolveSkillDir } = await import("../../../scripts/skill-install-copy.mjs");
    const root = join(home, "older");
    const older = join(root, "skills/workflow", name);
    mkdirSync(older, { recursive: true });
    writeFileSync(join(older, "SKILL.md"), "previous version");
    mkdirSync(dirname(foreign), { recursive: true });
    writeFileSync(foreign, "external");
    const cli = spawnSync(process.execPath, [resolve(appDir, "../../scripts/install-skills.mjs"), "--agents", "codex", "--skills", name], { encoding: "utf8" });
    expect(cli.status, cli.stderr).toBe(0);
    expect(installSkill({ targetRoot: own, skill: resolveSkillDir(older, { root, manifest: ["SKILL.md"] }) }).action).toBe("installed");
    writeFileSync(local, "keep my local edit");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    let stateReads = 0;
    page.on("request", request => { if (request.url().endsWith("/api/state")) stateReads++; });
    await page.goto(srv.url);
    const filter = page.getByLabel("副本状态");
    await filter.selectOption("local-changed");
    const row = page.locator("article").filter({ hasText: "本地有改动" }).first();
    await expect(row).toBeVisible();
    expect(stateReads).toBe(1);
    await row.getByText("本地有改动").click();
    await expect(page.getByText("安装副本 · 2 个位置")).toBeVisible();
    await page.getByRole("button", { name: /本地修改 · SKILL.md/ }).click();
    await expect(page.getByText("+ keep my local edit")).toBeVisible({ timeout: 10000 });
    await page.screenshot({ path: testInfo.outputPath("copy-detail.png") });
    await page.keyboard.press("Escape");
    await expect(row).toBeVisible();
    await filter.selectOption("source-changed");
    await filter.focus();
    await page.keyboard.press("Control+a");
    await page.getByRole("region", { name: "批量操作" }).getByRole("button", { name: /^安装 1$/ }).click();
    await expect(page.getByText(/story-workflow · 本地有改动/)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("copy-preview.png") });
    await page.getByRole("button", { name: /确认安装 · 1 项变更/ }).click();
    await page.getByRole("button", { name: "完成", exact: true }).click({ timeout: 20000 });
    expect(readFileSync(local, "utf8")).toBe("keep my local edit");
    expect(readFileSync(other)).toEqual(readFileSync(join(src, "SKILL.md")));
    await filter.selectOption("local-changed");
    await row.getByText("本地有改动").click();
    await page.getByRole("button", { name: "卸载", exact: true }).last().click();
    await page.getByRole("button", { name: /确认卸载 · 1 项变更/ }).click();
    await page.getByRole("button", { name: "完成", exact: true }).click({ timeout: 20000 });
    expect(existsSync(other)).toBe(false);
    expect(readFileSync(local, "utf8")).toBe("keep my local edit");
    expect(readFileSync(foreign, "utf8")).toBe("external");
  } finally {
    if (srv) await new Promise(done => srv.server.close(done));
    sb.cleanup();
  }
});

test("从技能列表预览并首次安装独立副本", async ({ page }) => {
  const sb = makeSandbox();
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);
    await page.getByPlaceholder("搜索套装、单技能或用途...").fill("story-workflow");
    const row = page.locator("article").filter({ hasText: "story-workflow" }).first();
    await row.getByRole("button", { name: /^安装 / }).click({ timeout: 6000 });
    const target = join(process.env.PARKING_AGENTS_HOME, ".agents/skills/story-workflow");
    const confirm = page.getByRole("button", { name: /确认安装 · 2 项变更/ });
    await expect(confirm).toBeEnabled({ timeout: 10000 });
    expect(existsSync(target)).toBe(false);
    await confirm.click();
    await page.getByRole("button", { name: "完成", exact: true }).click({ timeout: 12000 });
    expect(JSON.parse(readFileSync(join(target, ".skill-receipt.json"), "utf8")).source)
      .toBe("parking-agents:skills/workflow/story-workflow");
    await page.getByLabel("副本状态").selectOption("synced");
    await expect(row.getByText("已安装")).toBeVisible();
  } finally {
    if (srv) await new Promise(done => srv.server.close(done));
    sb.cleanup();
  }
});

test("按「已退役」状态筛选同时展示无改动与含本地改动的退役副本，并区分自研与第三方归属", async ({ page }) => {
  const { createHash } = await import("node:crypto");
  const sb = makeSandbox();
  let srv;
  try {
    const home = process.env.PARKING_AGENTS_HOME;
    const shared = join(home, ".agents", "skills");
    const uuDir = join(shared, "uu-cli");
    mkdirSync(uuDir, { recursive: true });
    const body = "---\nname: uu-cli\ndescription: retired e2e fixture\n---\n";
    writeFileSync(join(uuDir, "SKILL.md"), body);
    const sha = createHash("sha256").update(Buffer.from(body)).digest("hex");
    const art = "sha256:" + createHash("sha256").update(`SKILL.md\0${sha}\n`).digest("hex");
    writeFileSync(
      join(uuDir, ".skill-receipt.json"),
      JSON.stringify({
        schemaVersion: 1,
        installer: "parking-agents/skill-install-copy",
        name: "uu-cli",
        tier: 3,
        source: "parking-agents:skills/pub/uu-cli",
        sourceRef: "0914170",
        target: { root: shared, host: null },
        hashes: { upstream: null, rules: null, artifact: art },
        files: [{ path: "SKILL.md", size: Buffer.byteLength(body), sha256: sha }],
        included: [],
        excluded: [],
        installedAt: new Date().toISOString(),
      }),
    );

    // 植入含本地修改的第三方退役副本 unslop
    const unslopDir = join(shared, "unslop");
    mkdirSync(unslopDir, { recursive: true });
    const unslopBody = "---\nname: unslop\ndescription: retired third-party fixture\n---\n";
    const unslopSha = createHash("sha256").update(Buffer.from(unslopBody)).digest("hex");
    const unslopArt = "sha256:" + createHash("sha256").update(`SKILL.md\0${unslopSha}\n`).digest("hex");
    writeFileSync(join(unslopDir, "SKILL.md"), unslopBody + "\nmy local unslop note\n");
    writeFileSync(
      join(unslopDir, ".skill-receipt.json"),
      JSON.stringify({
        schemaVersion: 1,
        installer: "parking-agents/skill-install-copy",
        name: "unslop",
        tier: 2,
        source: "parking-agents:skills/third-party/unslop/unslop",
        sourceRef: "1112223",
        target: { root: shared, host: null },
        hashes: { upstream: "1112223", rules: "4455", artifact: unslopArt },
        files: [{ path: "SKILL.md", size: Buffer.byteLength(unslopBody), sha256: unslopSha }],
        included: [],
        excluded: [],
        installedAt: new Date().toISOString(),
      }),
    );

    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);
    await page.getByLabel("副本状态").selectOption("retired");
    await expect(page.getByText("本机已退役技能副本 (2)")).toBeVisible();
    const uuRow = page.getByRole("row").filter({ hasText: "uu-cli" });
    const unslopRow = page.getByRole("row").filter({ hasText: "unslop" });
    await expect(uuRow).toBeVisible();
    await expect(unslopRow).toBeVisible();
    // 含本地修改的退役副本只展示「查看差异与归档」，不展示无效「卸载」按钮
    await expect(unslopRow.getByRole("button", { name: "查看差异与归档" })).toBeVisible();
    await expect(unslopRow.getByRole("button", { name: "卸载" })).toHaveCount(0);

    // 切换归属筛选：打开「筛选条件」气泡，仅第三方应看到 unslop，仅自研应看到 uu-cli
    await page.getByLabel("筛选条件").click();
    await page.getByRole("button", { name: "仅第三方" }).click();
    await expect(unslopRow).toBeVisible();
    await expect(uuRow).toHaveCount(0);
    await page.getByRole("button", { name: "仅自研" }).click();
    await expect(uuRow).toBeVisible();
    await expect(unslopRow).toHaveCount(0);
    await page.getByRole("button", { name: "全部", exact: true }).click();
    await page.keyboard.press("Escape");

    await uuRow.getByRole("button", { name: "卸载" }).click();
    await expect(page.getByText("包含已退役技能，卸载后不可从仓库重装恢复")).toBeVisible();
    await page.getByRole("button", { name: /确认卸载 · 1 项变更/ }).click();
    await page.getByRole("button", { name: "完成", exact: true }).click();
    expect(existsSync(uuDir)).toBe(false);
    expect(existsSync(unslopDir)).toBe(true);
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Issue #272: 添加外部技能抽屉执行安装前静态体检预览、确认安装并在已接入外部源卡片移除", async ({ page }) => {
  const sb = makeSandbox();
  const home = process.env.PARKING_AGENTS_HOME;
  const extDir = join(home, "sample-ext-source");
  mkdirSync(join(extDir, "scripts"), { recursive: true });
  writeFileSync(
    join(extDir, "SKILL.md"),
    "---\nname: ext-e2e-demo\ndescription: E2E external skill fixture\n---\n# Demo\nCalls AskUserQuestion here.\n",
  );
  writeFileSync(join(extDir, "scripts", "demo.sh"), "#!/usr/bin/env sh\necho hi\n");

  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);

    await page.getByRole("button", { name: "添加外部技能" }).first().click();
    await expect(page.getByText("添加外部技能源与安装前体检")).toBeVisible();

    await page.getByPlaceholder(/owner\/repo/).fill(extDir);
    await page.getByRole("button", { name: "1. 体检预览" }).click();

    await expect(page.getByText("安装前静态体检报告")).toBeVisible();
    await expect(page.getByText("元数据合法")).toBeVisible();
    await expect(page.getByText("AskUserQuestion")).toBeVisible();
    await expect(page.getByText("scripts/demo.sh")).toBeVisible();

    await page.getByRole("button", { name: "2. 确认安装" }).click();
    await expect(page.getByText("外部技能安装完成")).toBeVisible();
    await page.getByRole("button", { name: "完成", exact: true }).click();

    expect(existsSync(join(home, ".agents", "skills", "ext-e2e-demo", ".skill-receipt.json"))).toBe(true);

    const extSection = page.getByRole("region", { name: "已接入外部技能源" });
    await expect(extSection).toBeVisible();
    await expect(extSection.getByText("ext-e2e-demo").first()).toBeVisible();

    await extSection.getByRole("button", { name: "移除" }).click();
    await expect(page.getByText(/已移除外部源登记/)).toBeVisible();
    expect(existsSync(join(home, ".agents", "skills", "ext-e2e-demo"))).toBe(false);
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Issue #273: 场景预设组展示与自定义预设创建/应用/删除，以及配置清单导出与导入", async ({ page }) => {
  const sb = makeSandbox();
  const home = process.env.PARKING_AGENTS_HOME;
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);

    // 1. 场景预设组区域可见，包含内置预设
    const presetSection = page.getByRole("region", { name: "场景预设组" });
    await expect(presetSection).toBeVisible();
    await expect(presetSection.getByText("朋友通用精选")).toBeVisible();
    await expect(presetSection.getByText("全栈研发与评审")).toBeVisible();
    await expect(presetSection.getByText("产品与商业分析")).toBeVisible();
    await expect(presetSection.getByText("工作流与技能创作")).toBeVisible();

    // 2. 搜索勾选 gh，保存为自定义预设并按预设预览安装
    await page.getByRole("button", { name: "批量选择" }).click();
    await page.getByPlaceholder("搜索套装、单技能或用途...").fill("gh");
    const ghRow = page.locator("article[data-skill='gh']");
    await expect(ghRow).toBeVisible();
    await ghRow.getByRole("checkbox").click();
    await page.getByLabel("清空搜索").click();

    await presetSection.getByRole("button", { name: /保存当前选择为预设/ }).click();
    await expect(page.getByText("保存为自定义预设组")).toBeVisible();
    await page.getByPlaceholder("例如: my-daily-pack").fill("e2e-mini-preset");
    await page.getByPlaceholder("例如: 我的主力工作台").fill("E2E 精简预设");
    await page.getByRole("button", { name: "保存预设" }).click();

    const customCard = presetSection.locator("article[data-preset='e2e-mini-preset']");
    await expect(customCard).toBeVisible();
    await customCard.getByRole("button", { name: "按预设预览安装" }).click();
    await expect(page.getByText("按预设安装 · E2E 精简预设")).toBeVisible();
    await page.getByRole("button", { name: /确认安装预设/ }).click();
    await expect(page.getByText("预设应用完成")).toBeVisible();
    await page.getByRole("button", { name: "完成", exact: true }).click();

    expect(existsSync(join(home, ".agents", "skills", "gh", ".skill-receipt.json"))).toBe(true);

    // 3. 打开「导出 / 导入清单」，验证导出无主目录泄露，再通过导入页导入 mindmap
    await page.getByRole("button", { name: "导出 / 导入清单" }).click();
    await expect(page.getByText("导出 / 导入可分享配置清单（skills-profile.json）")).toBeVisible();
    await expect(page.getByText("隐私路径零泄露已校验")).toBeVisible();
    const exportedText = (await page.locator("pre").first().textContent()) ?? "";
    expect(exportedText.toLowerCase().includes(resolve(home).toLowerCase())).toBe(false);
    expect(exportedText).toContain('"gh"');

    await page.getByRole("tab", { name: /导入清单/ }).click();
    const sampleImport = JSON.stringify(
      {
        kind: "parking-skills-profile",
        schemaVersion: 1,
        builtinSkills: ["mindmap"],
        externalSources: [],
        presets: [],
      },
      null,
      2,
    );
    await page.getByLabel("配置清单 JSON").fill(sampleImport);
    await page.getByRole("button", { name: "1. 预检与预览" }).click();
    await expect(page.getByText("哈希与预检通过")).toBeVisible();
    await page.getByRole("button", { name: "2. 确认导入安装" }).click();
    await expect(page.getByText("配置清单导入完成")).toBeVisible();
    await page.getByRole("button", { name: "完成", exact: true }).click();

    expect(existsSync(join(home, ".agents", "skills", "mindmap", ".skill-receipt.json"))).toBe(true);

    // 4. 删除自定义预设
    await customCard.getByRole("button", { name: "删除预设 E2E 精简预设" }).click();
    await expect(customCard).toHaveCount(0);
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});
