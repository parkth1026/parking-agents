import { spawnSync } from "node:child_process";
import { readFileSync, readlinkSync, realpathSync, renameSync, readdirSync, lstatSync, symlinkSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
    const cli = spawnSync(process.execPath, [resolve(appDir, "../../scripts/install-skills.mjs"), "--agents", "codex", "--skills", name, "--copy"], { encoding: "utf8" });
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

test("安装模式：默认直链开发目录，可切到共享副本加联接，徽标与磁盘一致", async ({ page }, testInfo) => {
  const sb = makeSandbox();
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);
    await page.getByPlaceholder("搜索套装、单技能或用途...").fill("story-workflow");
    const row = page.locator("article").filter({ hasText: "story-workflow" }).first();
    await row.getByRole("button", { name: /^安装 / }).click({ timeout: 6000 });
    const home = process.env.PARKING_AGENTS_HOME;
    const target = join(home, ".agents/skills/story-workflow");
    const other = join(home, ".claude/skills/story-workflow");
    const source = resolve(appDir, "../../skills/workflow/story-workflow");
    const sheet = page.getByRole("dialog");
    const link = sheet.getByRole("radio", { name: /link（直链开发目录）/ });
    const copy = sheet.getByRole("radio", { name: /copy（复制至 \.agents\/skills \+ 联接至其他宿主）/ });
    const confirm = page.getByRole("button", { name: /确认安装 · 2 项变更/ });
    await expect(confirm).toBeEnabled({ timeout: 10000 });
    await expect(link).toBeChecked();
    await expect(sheet).toContainText("--mode link");
    await expect(sheet.getByText("直链仓库 1")).toHaveCount(2);
    await copy.check();
    await expect(sheet).toContainText("--mode copy");
    await expect(sheet.getByText("写入副本 1")).toBeVisible();
    await expect(sheet.getByText("联接共享副本 1")).toBeVisible();
    await sheet.screenshot({ path: testInfo.outputPath("mode-copy.png") });
    await link.check();
    await expect(sheet.getByText("直链仓库 1")).toHaveCount(2);
    await sheet.screenshot({ path: testInfo.outputPath("mode-link.png") });
    expect(existsSync(target)).toBe(false);
    await confirm.click();
    await page.getByRole("button", { name: "完成", exact: true }).click({ timeout: 12000 });
    for (const dir of [target, other]) {
      expect(lstatSync(dir).isSymbolicLink()).toBe(true);
      expect(realpathSync(dir)).toBe(realpathSync(source));
    }
    await page.getByLabel("副本状态").selectOption("linked-repo");
    await expect(row.getByText("已安装")).toBeVisible();
    await row.getByText("story-workflow").first().click();
    await expect(sheet.getByText("直链仓库", { exact: true })).toHaveCount(2);
    await sheet.screenshot({ path: testInfo.outputPath("linked-detail.png") });
    await page.keyboard.press("Escape");

    // Same skill as a shared copy, installed from the command line, then with a broken link beside it.
    installForTest("codex,claude", "story-workflow", "copy");
    symlinkSync(join(source, "../no-longer-here"), join(home, ".claude/skills/no-longer-here"), process.platform === "win32" ? "junction" : "dir");
    expect(realpathSync(other)).toBe(realpathSync(target));
    await page.reload();
    await page.getByLabel("副本状态").selectOption("linked-canonical");
    await row.getByText("story-workflow").first().click();
    await expect(sheet.getByText("联接共享副本", { exact: true })).toBeVisible();
    await expect(sheet.getByText("已同步", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: /本机状态/ }).click();
    await expect(page.getByRole("row").filter({ hasText: "no-longer-here" }).getByText("受管断链").first()).toBeVisible();
    expect(readFileSync(join(source, "SKILL.md"), "utf8")).toContain("name: story-workflow");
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

    const installed = join(home, ".agents", "skills", "ext-e2e-demo");
    const helper = join(installed, "scripts", "demo.sh");
    const receipt = join(installed, ".skill-receipt.json");
    const other = join(home, ".claude", "skills", "ext-e2e-demo");
    const otherReceipt = join(other, ".skill-receipt.json");
    const original = readFileSync(receipt, "utf8");
    const otherOriginal = readFileSync(otherReceipt, "utf8");
    rmSync(join(extDir, "scripts", "demo.sh"));
    const check = extSection.getByRole("button", { name: "检查更新" });
    const plan = extSection.getByRole("region", { name: "更新预览" });
    await check.click();
    await expect(plan).toContainText("将删除 scripts/demo.sh");
    await plan.getByRole("button", { name: "取消" }).click();
    expect(readFileSync(receipt, "utf8")).toBe(original);
    expect(readFileSync(otherReceipt, "utf8")).toBe(otherOriginal);
    expect(existsSync(helper)).toBe(true);
    await check.click();
    await expect(plan).toContainText("可更新");
    writeFileSync(join(extDir, "v3.txt"), "v3");
    await plan.getByRole("button", { name: "确认更新" }).click();
    await expect(extSection).toContainText("预览已变化");
    expect(readFileSync(receipt, "utf8")).toBe(original);
    expect(readFileSync(otherReceipt, "utf8")).toBe(otherOriginal);
    expect(existsSync(helper)).toBe(true);
    await check.click();
    await plan.getByRole("button", { name: "确认更新" }).click();
    await expect(extSection).toContainText("已更新 2 处");
    expect(existsSync(join(other, "scripts", "demo.sh"))).toBe(false);
    expect(readFileSync(join(other, "v3.txt"), "utf8")).toBe("v3");
    expect(existsSync(helper)).toBe(false);
    expect(readFileSync(join(installed, "v3.txt"), "utf8")).toBe("v3");
    await extSection.getByRole("button", { name: "移除" }).click();
    const removePreview = extSection.getByRole("region", { name: "移除预览" });
    await expect(removePreview).toBeVisible();
    await expect(removePreview).toContainText("ext-e2e-demo");
    expect(existsSync(join(home, ".agents", "skills", "ext-e2e-demo"))).toBe(true);
    await removePreview.getByRole("button", { name: "确认移除" }).click();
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
    await expect(page.getByRole("alert").filter({ hasText: "预设应用完成" })).toContainText(/新建\s*2\s*份/);
    await page.getByRole("button", { name: "完成", exact: true }).click();

    expect(readlinkSync(join(home, ".agents", "skills", "gh"))).toContain("gh");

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
    await expect(page.getByRole("alert").filter({ hasText: "配置清单导入完成" })).toContainText(/新建\s*2\s*份/);
    await expect(page.getByText("导入预检报告")).toHaveCount(0);
    await page.getByRole("button", { name: "完成", exact: true }).click();

    expect(readlinkSync(join(home, ".agents", "skills", "mindmap"))).toContain("mindmap");

    // 4. 删除自定义预设
    await customCard.getByRole("button", { name: "删除预设 E2E 精简预设" }).click();
    await expect(customCard).toHaveCount(0);
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Issue #274 AC-1: 全新空白目录自动展示首次开箱 3 步向导完成安装，已有受管副本启动不打断且支持顶栏随时唤起", async ({ page }) => {
  const sb = makeSandbox();
  const home = process.env.PARKING_AGENTS_HOME;
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });

    const consoleErrors = [];
    page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`console.error: ${msg.text()}`);
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(srv.url);

    // 1. 空白目录自动展示内联 3 步开箱向导，同时不遮挡主导航且双视口零横向溢出
    const wizard = page.getByRole("region", { name: "首次开箱向导" });
    await expect(wizard).toBeVisible();
    await expect(page.getByRole("navigation", { name: "主导航" })).toBeVisible();

    await page.setViewportSize({ width: 960, height: 900 });
    const noOverflow960 = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    );
    expect(noOverflow960).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Step 1: 识别本机 Agent（makeSandbox 创建了 .claude 与 .codex）与共享 ~/.agents/skills 去重说明
    await expect(wizard.getByText(/1\.\s*识别本机 Agent 与共享去重/)).toBeVisible();
    await expect(wizard.getByText(/~\/\.agents\/skills/).first()).toBeVisible();
    await expect(wizard.getByText(/物理去重写\s*2\s*处目录/)).toBeVisible();
    await wizard.getByRole("button", { name: "下一步：选择技能方案" }).click();

    // Step 2: 支持切换推荐内置预设与导入 skills-profile.json 清单
    await expect(wizard.getByText("朋友通用精选")).toBeVisible();
    await wizard.getByRole("button", { name: /导入.*skills-profile\.json/ }).click();
    const profilePayload = JSON.stringify(
      {
        kind: "parking-skills-profile",
        schemaVersion: 1,
        builtinSkills: ["gh", "mindmap"],
        externalSources: [],
        presets: [],
      },
      null,
      2,
    );
    await wizard.getByLabel("粘贴 skills-profile.json 内容").fill(profilePayload);
    await wizard.getByRole("button", { name: "下一步：预览与体检" }).click();

    // Step 3: 预览去重目录、技能清单与静态体检摘要，一键完成安装并自动收起向导
    await expect(wizard.getByText("哈希与预检通过")).toBeVisible();
    await expect(wizard.getByText("gh")).toBeVisible();
    await expect(wizard.getByText("mindmap")).toBeVisible();
    await wizard.getByRole("button", { name: "一键完成安装" }).click();

    await expect(wizard).toHaveCount(0);
    await expect(page.getByRole("alert").filter({ hasText: "首次开箱配置完成" })).toContainText(/新建\s*4\s*份/);
    expect(readlinkSync(join(home, ".agents", "skills", "gh"))).toContain("gh");
    expect(readlinkSync(join(home, ".claude", "skills", "gh"))).toContain("gh");
    expect(readlinkSync(join(home, ".agents", "skills", "mindmap"))).toContain("mindmap");

    // 2. 已有受管安装的机器刷新重新进入：直接进入常规主视图，不自动弹出开箱向导
    await page.goto(srv.url);
    await expect(page.getByRole("heading", { name: "技能仓库" })).toBeVisible();
    await expect(page.getByRole("region", { name: "首次开箱向导" })).toHaveCount(0);

    // 3. 点击顶栏「开箱向导」可随时重新唤起，也可一键收起（顺便验证内置预设预览路径）
    await page.getByRole("button", { name: "开箱向导" }).click();
    const reopened = page.getByRole("region", { name: "首次开箱向导" });
    await expect(reopened).toBeVisible();
    await reopened.getByRole("button", { name: "下一步：选择技能方案" }).click();
    await expect(reopened.getByText("朋友通用精选")).toBeVisible();
    await reopened.getByRole("button", { name: "下一步：预览与体检" }).click();
    await expect(reopened.getByRole("button", { name: "一键完成安装" })).toBeVisible();
    await reopened.getByRole("button", { name: "收起向导" }).click();
    await expect(reopened).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Issue #274 AC-2: 冲突与漂移精修中心准确聚合筛选五类异常场景、内联对比差异并展示破坏性替换备份落点", async ({ page }) => {
  const { createHash } = await import("node:crypto");
  const sb = makeSandbox();
  const home = process.env.PARKING_AGENTS_HOME;
  const backupRootDir = process.env.PARKING_AGENTS_BACKUP_DIR;
  const shared = join(home, ".agents", "skills");
  const codexOwn = join(home, ".codex", "skills");
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    const { installSkill, resolveSkillDir } = await import("../../../scripts/skill-install-copy.mjs");

    // 1. local-changed: mindmap 安装后在本地修改
    const mindmapSrc = resolve(appDir, "../../skills/pub/mindmap");
    expect(installSkill({ targetRoot: shared, skill: resolveSkillDir(mindmapSrc) }).action).toBe("installed");
    const mindmapLocalMd = join(shared, "mindmap", "SKILL.md");
    writeFileSync(mindmapLocalMd, "---\nname: mindmap\n---\nlocal mindmap custom edit\n");

    // 2. both-changed: story-workflow 从旧版本源安装后，本地也做了修改（与当前仓库源产生双端差异）
    const olderRoot = join(home, "older-repo");
    const olderSw = join(olderRoot, "skills/workflow/story-workflow");
    mkdirSync(olderSw, { recursive: true });
    writeFileSync(join(olderSw, "SKILL.md"), "---\nname: story-workflow\n---\nold repo story-workflow line\n");
    expect(
      installSkill({
        targetRoot: shared,
        skill: resolveSkillDir(olderSw, { root: olderRoot, manifest: ["SKILL.md"] }),
      }).action,
    ).toBe("installed");
    const swLocalMd = join(shared, "story-workflow", "SKILL.md");
    writeFileSync(swLocalMd, "---\nname: story-workflow\n---\nmy local story-workflow line\n");

    // 3. duplicate: clone-to-worktree 同时安装在共享目录与 ~/.codex/skills
    const cloneSrc = resolve(appDir, "../../skills/pub/clone-to-worktree");
    for (const targetRoot of [shared, codexOwn]) {
      expect(installSkill({ targetRoot, skill: resolveSkillDir(cloneSrc) }).action).toBe("installed");
    }

    // 4. foreign-link: 指向外部真实技能目录的软链
    const extTargetDir = join(home, "external-handcrafted", "ext-triage-demo");
    mkdirSync(extTargetDir, { recursive: true });
    writeFileSync(
      join(extTargetDir, "SKILL.md"),
      "---\nname: ext-triage-demo\ndescription: Handcrafted external skill for triage\n---\n# Ext Triage\n",
    );
    symlinkSync(
      extTargetDir,
      join(shared, "ext-triage-demo"),
      process.platform === "win32" ? "junction" : "dir",
    );

    // 5. retired (含本地修改): uu-cli 已退役且本地修改过 SKILL.md
    const uuDir = join(shared, "uu-cli");
    mkdirSync(uuDir, { recursive: true });
    const uuBaseBody = "---\nname: uu-cli\ndescription: retired base\n---\n";
    const uuSha = createHash("sha256").update(Buffer.from(uuBaseBody)).digest("hex");
    const uuArt = `sha256:${createHash("sha256").update(`SKILL.md\0${uuSha}\n`).digest("hex")}`;
    writeFileSync(join(uuDir, "SKILL.md"), `${uuBaseBody}\nretired local custom notes\n`);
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
        hashes: { upstream: null, rules: null, artifact: uuArt },
        files: [{ path: "SKILL.md", size: Buffer.byteLength(uuBaseBody), sha256: uuSha }],
        included: [],
        excluded: [],
        installedAt: new Date().toISOString(),
      }),
    );

    const consoleErrors = [];
    page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`console.error: ${msg.text()}`);
    });

    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(srv.url);

    await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: /本机状态/ }).click();

    // 验证顶部聚合筛选胶囊与精确计数
    const filterGroup = page.getByRole("group", { name: "异常类型筛选" });
    await expect(filterGroup).toBeVisible();
    await expect(filterGroup.getByRole("button", { name: "全部异常 (5)" })).toBeVisible();
    await expect(filterGroup.getByRole("button", { name: "两边都有改动 (1)" })).toBeVisible();
    await expect(filterGroup.getByRole("button", { name: "本地有改动 (1)" })).toBeVisible();
    await expect(filterGroup.getByRole("button", { name: "仓库有更新 (0)" })).toBeVisible();
    await expect(filterGroup.getByRole("button", { name: "重复读取风险 (1)" })).toBeVisible();
    await expect(filterGroup.getByRole("button", { name: "未接管外来项 (1)" })).toBeVisible();
    await expect(filterGroup.getByRole("button", { name: "已退役 (1)" })).toBeVisible();

    // 场景 A: 双端修改 (both-changed) — 筛选、展开内联差异、预览备份落点、备份并替换为新版
    await filterGroup.getByRole("button", { name: "两边都有改动 (1)" }).click();
    const swCard = page.locator("[data-triage-copy='shared:story-workflow']");
    await expect(swCard).toBeVisible();
    await expect(page.locator("[data-triage-copy='shared:mindmap']")).toHaveCount(0);
    await expect(swCard.getByRole("button", { name: "已手工带回源码，仅刷新回执" })).toBeDisabled();

    await swCard.getByRole("button", { name: "展开差异对比" }).click();
    await expect(swCard.getByText("仓库版本 (−)")).toBeVisible();
    await expect(swCard.getByText("本地版本 (+)")).toBeVisible();
    await expect(swCard.getByText(/\+\s*my local story-workflow line/)).toBeVisible();

    await swCard.getByRole("button", { name: "自动备份本地修改并替换为新版" }).click();
    await expect(swCard.getByText(/备份落点预览/)).toBeVisible();
    await expect(swCard.getByText(/skills[\\/]shared[\\/].*-story-workflow/)).toBeVisible();
    await swCard.getByRole("button", { name: "确认备份并替换" }).click();

    await expect(filterGroup.getByRole("button", { name: "两边都有改动 (0)" })).toBeVisible();
    const sharedBackupsAfterSw = readdirSync(join(backupRootDir, "skills", "shared"));
    const swBackupDirName = sharedBackupsAfterSw.find((d) => d.endsWith("-story-workflow"));
    expect(swBackupDirName).toBeTruthy();
    await expect(page.getByText(new RegExp(swBackupDirName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeVisible();
    expect(readFileSync(join(backupRootDir, "skills", "shared", swBackupDirName, "SKILL.md"), "utf8")).toContain(
      "my local story-workflow line",
    );
    expect(readFileSync(swLocalMd)).toEqual(
      readFileSync(resolve(appDir, "../../skills/workflow/story-workflow/SKILL.md")),
    );

    // 场景 B: 本地修改 (local-changed) — 展开差异并选择「保留本地不动」
    await filterGroup.getByRole("button", { name: "本地有改动 (1)" }).click();
    const mindmapCard = page.locator("[data-triage-copy='shared:mindmap']");
    await expect(mindmapCard).toBeVisible();
    await mindmapCard.getByRole("button", { name: "展开差异对比" }).click();
    await expect(mindmapCard.getByText(/\+\s*local mindmap custom edit/)).toBeVisible();
    await mindmapCard.getByRole("button", { name: "保留本地不动" }).click();
    await expect(mindmapCard.getByText("已保留本地，暂不处理")).toBeVisible();
    expect(readFileSync(mindmapLocalMd, "utf8")).toContain("local mindmap custom edit");

    // 场景 C: 重复读取风险 (duplicate) — 保留共享目录并一键清理冗余私有副本
    await filterGroup.getByRole("button", { name: "重复读取风险 (1)" }).click();
    await page.getByRole("button", { name: "移除受管重复副本 (1)" }).click();
    await expect(page.getByText(/已移除 1 个重复副本/)).toBeVisible();
    expect(existsSync(join(codexOwn, "clone-to-worktree"))).toBe(false);
    expect(existsSync(join(shared, "clone-to-worktree", "SKILL.md"))).toBe(true);

    // 场景 D: 未接管外来项 (foreign-link) — 预览与无损接管为受管副本（外部源目录零写入）
    await filterGroup.getByRole("button", { name: "未接管外来项 (1)" }).click();
    const foreignRow = page.getByRole("row").filter({ hasText: "ext-triage-demo" });
    await expect(foreignRow).toBeVisible();
    await foreignRow.getByRole("button", { name: "预览与接管" }).click();
    await expect(page.getByRole("dialog").getByText(/备份落点/)).toBeVisible();
    await page.getByRole("button", { name: "接管为独立副本" }).click();
    await expect(filterGroup.getByRole("button", { name: "未接管外来项 (0)" })).toBeVisible();
    expect(lstatSync(join(shared, "ext-triage-demo")).isSymbolicLink()).toBe(false);
    expect(existsSync(join(shared, "ext-triage-demo", ".skill-receipt.json"))).toBe(true);
    expect(existsSync(join(extTargetDir, ".skill-receipt.json"))).toBe(false);

    // 场景 D2 (Claude P1-2): 已接管的本地独立副本 (local:adopted) 发生本地改动时，不显示会 409 的「替换为新版」，提供「备份并移除副本」
    writeFileSync(
      join(shared, "ext-triage-demo", "SKILL.md"),
      "---\nname: ext-triage-demo\n---\n# Locally edited adopted copy\n",
    );
    await page.getByRole("button", { name: "更多" }).click();
    await page.getByRole("menuitem", { name: "重新扫描本机磁盘" }).click();
    await filterGroup.getByRole("button", { name: "本地有改动 (2)" }).click();
    const adoptedCard = page.locator("[data-triage-copy='shared:ext-triage-demo']");
    await expect(adoptedCard).toBeVisible();
    await expect(adoptedCard.getByRole("button", { name: "自动备份本地修改并替换为新版" })).toHaveCount(0);
    await adoptedCard.getByRole("button", { name: "备份并移除副本" }).click();
    await adoptedCard.getByRole("button", { name: "确认备份并移除" }).click();
    await expect(filterGroup.getByRole("button", { name: "本地有改动 (1)" })).toBeVisible();
    expect(existsSync(join(shared, "ext-triage-demo"))).toBe(false);

    // 场景 E: 已退役副本 (retired + local-changed) — 预览备份落点并备份移除退役副本
    await filterGroup.getByRole("button", { name: "已退役 (1)" }).click();
    const uuCard = page.locator("[data-triage-copy='shared:uu-cli']");
    await expect(uuCard).toBeVisible();
    await expect(uuCard.getByText(/已退役.*含本地修改/)).toBeVisible();
    await uuCard.getByRole("button", { name: "备份并移除退役副本" }).click();
    await expect(uuCard.getByText(/备份落点预览/)).toBeVisible();
    await expect(uuCard.getByText(/skills[\\/]shared[\\/].*-uu-cli/)).toBeVisible();
    await uuCard.getByRole("button", { name: "确认备份并移除" }).click();

    await expect(filterGroup.getByRole("button", { name: "已退役 (0)" })).toBeVisible();
    expect(existsSync(uuDir)).toBe(false);
    const sharedBackupsAfterUu = readdirSync(join(backupRootDir, "skills", "shared"));
    const uuBackupDirName = sharedBackupsAfterUu.find((d) => d.endsWith("-uu-cli"));
    expect(uuBackupDirName).toBeTruthy();
    await expect(page.getByText(new RegExp(uuBackupDirName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeVisible();
    expect(readFileSync(join(backupRootDir, "skills", "shared", uuBackupDirName, "SKILL.md"), "utf8")).toContain(
      "retired local custom notes",
    );

    // 960px 半屏宽度下零横向溢出
    await page.setViewportSize({ width: 960, height: 900 });
    const noOverflow960 = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    );
    expect(noOverflow960).toBe(true);
    expect(consoleErrors).toEqual([]);
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Issue #287: 工作台显示完整、部分失败、恢复与归档无可检查项", async ({ page }) => {
  const sb = makeSandbox();
  const home = process.env.PARKING_AGENTS_HOME;
  let srv;
  try {
    const { addExternalSource, loadExternalSourcesRegistry, saveExternalSourcesRegistry } =
      await import("../../../scripts/skill-external-sources.mjs");
    const source = join(home, "live-source");
    mkdirSync(source);
    writeFileSync(join(source, "SKILL.md"), "---\nname: live-demo\ndescription: Local status\n---\n");
    const added = addExternalSource({ home, source, agents: ["codex"] });
    const registry = loadExternalSourcesRegistry({ home });
    registry.sources.push({
      id: "archive-fixture", kind: "archive", label: "bundle.zip", input: "bundle.zip",
      scope: "global", targets: [], skills: [{ name: "archive-demo", subdir: "." }],
    });
    saveExternalSourcesRegistry(registry, { home });
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);
    const sources = page.getByRole("region", { name: "已接入外部技能源" });
    const plan = sources.getByRole("region", { name: "更新预览" });
    const check = async (id, label, status, message) => {
      const api = page.waitForResponse(r => r.url().endsWith("/api/sources/update"));
      await sources.locator('[data-external-source="' + id + '"]').getByRole("button", { name: label }).click();
      const report = await (await api).json();
      expect(report.summary.status).toBe(status);
      await expect(plan.getByRole("heading")).toContainText(message);
      await expect(plan).toContainText(report.sources[0].checks[0].name);
      await expect(plan.getByRole("button", { name: "确认更新" })).toHaveCount(0);
    };
    const close = () => plan.getByRole("button", { name: "取消" }).click();
    await check(added.source.id, "检查更新", "complete", "检查完成");
    await expect(plan).toContainText("已是最新");
    await close();
    renameSync(source, source + "-old");
    await check(added.source.id, "检查更新", "partial_failure", "部分检查失败");
    await expect(plan).toContainText("找不到本地来源");
    await close();
    renameSync(source + "-old", source);
    await check(added.source.id, "检查更新", "complete", "检查完成");
    await expect(plan).toContainText("已是最新");
    await close();
    await expect(sources.locator('[data-external-source="archive-fixture"]')).toContainText("归档不支持更新");
    await check("archive-fixture", "查看状态", "empty", "无可检查项");
    await expect(plan).toContainText("归档不支持更新");
  } finally {
    if (srv) await new Promise(resolve => srv.server.close(resolve));
    sb.cleanup();
  }
});

function skillFiles(home, host, name) {
  const dir = join(home, host, "skills", name);
  if (!existsSync(dir)) return null;
  const files = {};
  for (const file of readdirSync(dir, { recursive: true })) {
    if (lstatSync(join(dir, file)).isFile()) files[file] = readFileSync(join(dir, file), "base64");
  }
  expect(files["SKILL.md"]).toBeTruthy();
  // Only a real directory carries a receipt for this location; a link shows its target's files.
  if (lstatSync(dir).isSymbolicLink()) return files;
  const receipt = JSON.parse(Buffer.from(files[".skill-receipt.json"], "base64"));
  expect(receipt.name).toBe(name);
  expect(receipt.target.root).toBe(dirname(dir));
  return files;
}

/** Pass "copy" whenever the test edits an installed file: through a link the edit would land in this repository. */
function installForTest(agents, skills, mode = "link") {
  const cli = spawnSync(process.execPath, [
    resolve(appDir, "../../scripts/pskills.mjs"), "install", "--agents", agents, "--skills", skills, "--mode", mode, "--json",
  ], { encoding: "utf8" });
  expect(cli.status, cli.stderr || cli.stdout).toBe(0);
  expect(JSON.parse(cli.stdout).ok).toBe(true);
}

const feedback = test.extend({
  workspace: async ({ page }, use) => {
    const sb = makeSandbox();
    const home = process.env.PARKING_AGENTS_HOME;
    let srv;
    try {
      const { saveCustomPreset } = await import("../../../scripts/skill-presets.mjs");
      saveCustomPreset({ id: "pair", title: "双目录", skills: ["gh", "mindmap"], home });
      const { startServer } = await import("../server/server.mjs");
      srv = await startServer({ port: 0, open: false, trackRuntime: false });
      const wizard = page.getByRole("region", { name: "首次开箱向导" });
      const preview = async () => {
        await wizard.getByRole("button", { name: "下一步：选择技能方案" }).click();
        await wizard.locator('[data-onboarding-preset="pair"]').click();
        await wizard.getByRole("button", { name: "下一步：预览与体检" }).click();
      };
      await use({ home, url: srv.url, wizard, preview });
    } finally {
      if (srv) await new Promise(done => srv.server.close(done));
      sb.cleanup();
    }
  },
});

feedback("#267 同名外来技能不算受管安装，补齐后显示冲突，再次预览不提交空操作", async ({ page, workspace }) => {
  const { home, url, wizard, preview } = workspace;
  const foreign = join(home, ".agents", "skills", "gh");
  mkdirSync(foreign, { recursive: true });
  const original = "---\nname: gh\ndescription: Local\n---\n# Keep this\n";
  writeFileSync(join(foreign, "SKILL.md"), original);
  let writes = 0;
  page.on("request", request => {
    if (request.url().endsWith("/api/presets/apply") && !request.postDataJSON().dryRun) writes++;
  });
  await page.goto(url);
  await expect(wizard).toBeVisible();
  await preview();
  const install = wizard.getByRole("button", { name: "一键完成安装" });
  await expect(wizard).toContainText(/gh.*(未接管|回执)/);
  expect(skillFiles(home, ".claude", "gh")).toBeNull();
  await install.click();
  const notice = page.getByRole("alert").filter({ hasText: /新建\s*3\s*份/ });
  await expect(notice).toContainText(/跳过\s*1/);
  await expect(notice).toContainText("~/.agents/skills");
  await expect(notice).toContainText(/gh.*(未接管|回执)/);
  await expect(page.locator('article[data-preset="pair"]')).toContainText("部署目标完成 3/4");
  await page.getByRole("button", { name: "查看本机状态", exact: true }).click();
  await expect(page.getByRole("navigation").getByRole("button", { name: /本机状态/ })).toHaveAttribute("aria-current", "page");
  const copies = () => [skillFiles(home, ".claude", "gh"), skillFiles(home, ".claude", "mindmap"), skillFiles(home, ".agents", "mindmap")];
  const before = copies();
  expect(before.every(Boolean)).toBe(true);
  await page.getByRole("button", { name: "开箱向导", exact: true }).click();
  await preview();
  await expect(wizard).toContainText(/无可执行变更|无需写入|没有可写入/);
  await expect(wizard).toContainText(/gh.*(未接管|回执)/);
  await expect(wizard.getByRole("button", { name: /一键完成安装/, disabled: false })).toHaveCount(0);
  await wizard.getByRole("button", { name: /本机状态/ }).click();
  await expect(page.getByRole("navigation").getByRole("button", { name: /本机状态/ })).toHaveAttribute("aria-current", "page");
  expect(writes).toBe(1);
  expect(copies()).toEqual(before);
  expect(readdirSync(foreign)).toEqual(["SKILL.md"]);
  expect(readFileSync(join(foreign, "SKILL.md"), "utf8")).toBe(original);
});

feedback("#267 已装齐的预设不再提交，零副本清单仍可保存预设", async ({ page, workspace }) => {
  const { url, home, wizard, preview } = workspace;
  installForTest("codex,claude", "gh,mindmap");
  await page.goto(url);
  await page.getByRole("button", { name: "开箱向导", exact: true }).click();
  await preview();
  await expect(wizard).toContainText(/无需补齐|无可执行变更|无需写入/);
  await expect(wizard).not.toContainText("写 0 处目录");
  await expect(wizard.getByRole("button", { name: /一键完成安装/, disabled: false })).toHaveCount(0);
  await wizard.getByRole("button", { name: "收起向导" }).click();
  await page.getByRole("button", { name: "导出 / 导入清单" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("tab", { name: /导入清单/ }).click();
  await sheet.getByLabel("配置清单 JSON").fill(JSON.stringify({
    kind: "parking-skills-profile", schemaVersion: 1, builtinSkills: [], externalSources: [],
    presets: [{ id: "friends", title: "新朋友", skills: ["gh"] }],
  }));
  await sheet.getByRole("button", { name: "1. 预检与预览" }).click();
  await expect(sheet).toContainText("新朋友");
  await sheet.getByRole("button", { name: "2. 确认导入安装" }).click();
  await expect(sheet.getByRole("alert")).toContainText(/1\s*个(自定义)?预设/);
  await expect(sheet).not.toContainText("成功安装 0");
  const store = JSON.parse(readFileSync(join(home, ".parking-agents", "presets.json"), "utf8"));
  expect(store.presets.find(p => p.id === "friends").skills).toEqual(["gh"]);
});

feedback("#267 导入确认后响应中断，实际已写入时提示核实，不能断言零写入", async ({ page, workspace }) => {
  const { home, url } = workspace;
  await page.goto(url);
  await page.getByRole("button", { name: "导出 / 导入清单" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("tab", { name: /导入清单/ }).click();
  await sheet.getByLabel("配置清单 JSON").fill(JSON.stringify({
    kind: "parking-skills-profile", schemaVersion: 1, builtinSkills: ["gh"], externalSources: [], presets: [],
  }));
  await sheet.getByRole("button", { name: "1. 预检与预览" }).click();
  await expect(sheet.getByText("哈希与预检通过")).toBeVisible();
  await page.route("**/api/profile/import", async route => {
    const response = await route.fetch();
    expect((await response.json()).summary.completed).toBe(2);
    await route.abort("failed");
  }, { times: 1 });
  const rescan = page.waitForResponse("**/api/state");
  await sheet.getByRole("button", { name: "2. 确认导入安装" }).click();
  expect((await rescan).ok()).toBe(true);
  await expect(sheet.getByRole("alert")).toBeVisible();
  for (const host of [".claude", ".agents"]) expect(skillFiles(home, host, "gh")).toBeTruthy();
  await expect(sheet).not.toContainText("零写入");
  await expect(sheet).toContainText(/无法确认|结果未知|核实|未能确认/);
  await expect(sheet.getByRole("button", { name: /确认导入安装/, disabled: false })).toHaveCount(0);
});

feedback("#267 HTTP 200 但顶层失败时，向导保留失败的技能和目录", async ({ page, workspace }) => {
  const { url, wizard, preview } = workspace;
  await page.goto(url);
  await preview();
  const confirm = wizard.getByRole("button", { name: "一键完成安装" });
  await expect(confirm).toBeEnabled();
  await page.route("**/api/presets/apply", route => route.fulfill({
    status: 200,
    json: {
      ok: false, dryRun: false, skills: ["gh", "mindmap"], summary: { completed: 0, heldBack: 0 },
      targets: ["~/.agents/skills", "~/.claude/skills"].map(display => ({
        key: display, display, ok: true, error: null, created: [], repaired: [], kept: [], removed: [],
        skippedConflict: [], skippedSource: ["gh", "mindmap"],
        skipped: ["gh", "mindmap"].map(name => ({ name, kind: "source", reason: "缺少发布文件" })),
      })),
    },
  }), { times: 1 });
  await confirm.click();
  await expect(wizard).toContainText("缺少发布文件");
  await expect(wizard).toContainText("~/.agents/skills");
  await expect(page.getByText("首次开箱配置完成")).toHaveCount(0);
});

feedback("#267 更新预设保留原副本，整组对齐只在确认后移除预设外副本", async ({ page, workspace }) => {
  const { home, url } = workspace;
  installForTest("codex,claude", "gh");
  installForTest("codex", "simplify");
  const extra = () => skillFiles(home, ".agents", "simplify");
  const original = extra();
  expect(original).toBeTruthy();
  await page.goto(url);
  const open = page.locator('article[data-preset="pair"]').getByRole("button", { name: "按预设预览安装" });
  const sheet = page.getByRole("dialog");
  const notice = sheet.getByRole("alert");
  await open.click();
  await sheet.getByRole("radio", { name: /补齐并更新已有副本/ }).check();
  await expect(notice).toContainText("保持不变 2 份");
  await sheet.getByRole("button", { name: "确认安装预设 · 2 项变更" }).click();
  await expect(notice).toContainText("本次变更 2 处目录，新建 2 份");
  await expect(notice).toContainText("保持不变 2 份");
  await sheet.getByRole("button", { name: "完成", exact: true }).click();
  const slots = () => [".agents", ".claude"].flatMap(host => ["gh", "mindmap"].map(name => skillFiles(home, host, name)));
  const before = slots();
  expect(before.every(Boolean)).toBe(true);
  for (const confirm of [false, true]) {
    await open.click();
    await sheet.getByRole("radio", { name: /整组对齐/ }).check();
    await expect(notice).toContainText("移除 1 份");
    expect(extra()).toEqual(original);
    if (!confirm) {
      await sheet.getByRole("button", { name: "取消" }).click();
      expect(extra()).toEqual(original);
      continue;
    }
    await sheet.getByRole("button", { name: "确认安装预设 · 1 项变更" }).click();
    await expect(notice).toContainText("本次变更 1 处目录，新建 0 份，更新 0 份，移除 1 份");
    await expect(notice).toContainText("保持不变 4 份");
  }
  expect(extra()).toBeNull();
  expect(slots()).toEqual(before);
});

test("#289 跨筛选的选择和共享目录只执行一次，取消卸载保留所有回执", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const sb = makeSandbox();
  const home = process.env.PARKING_AGENTS_HOME;
  let srv;
  try {
    mkdirSync(join(home, ".zcode"));
    installForTest("codex", "mindmap", "copy");
    installForTest("claude", "gh", "copy");
    const own = skillFiles(home, ".claude", "gh");
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);
    const targets = page.getByRole("button", { name: /装给 .* 个 Agent/ });
    await targets.click();
    await page.getByRole("checkbox", { name: /Claude Code/ }).first().click();
    await page.keyboard.press("Escape");
    await expect(targets).toContainText("2 个 Agent · 1 处");
    const search = page.getByPlaceholder("搜索套装、单技能或用途...");
    const bar = page.getByRole("region", { name: "批量操作" });
    const sheet = page.getByRole("dialog");
    const choose = async name => {
      await search.fill(name);
      await page.locator(`article[data-skill='${name}']`).first().getByRole("checkbox").click();
    };
    await page.getByRole("button", { name: "批量选择" }).click();
    const group = page.locator("section.sec").filter({ has: page.getByRole("button", { name: /^显示全部/ }) }).first();
    const heading = await group.getByRole("heading").first().textContent();
    expect(heading).toBeTruthy();
    await group.getByRole("button", { name: /^显示全部/ }).click();
    const expanded = page.locator("section.sec").filter({ has: page.getByRole("heading", { name: heading, exact: true }) });
    await expanded.locator("article[data-skill]").nth(6).getByRole("checkbox").click();
    await expect(bar).toContainText("已选 1 · 隐藏 0");
    await expanded.getByRole("button", { name: "收起" }).click();
    await expect(bar).toContainText("已选 1 · 隐藏 1");
    await bar.getByRole("button", { name: /全选可见项/ }).click();
    await expect(bar).toContainText("隐藏 1");
    await bar.getByRole("button", { name: "取消选择可见项" }).click();
    await expect(bar).toContainText("已选 1 · 隐藏 1");
    await bar.getByText("清空").click();
    await choose("gh");
    await choose("mindmap");
    await expect(bar).toContainText("已选 2 · 隐藏 1");
    await page.mouse.wheel(0, 900);
    await expect(bar).toContainText("已选 2 · 隐藏 1");
    await search.fill("simplify");
    await expect(bar).toContainText("已选 2 · 隐藏 2");
    await bar.getByText("查看隐藏项").click();
    await expect(page.locator("li").filter({ hasText: /^gh$/ })).toBeVisible();
    await expect(page.locator("li").filter({ hasText: /^mindmap$/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await bar.getByRole("button", { name: "安装 1" }).click();
    await expect(sheet).toContainText("将安装 1 项 · 其中隐藏 1 项");
    await expect(sheet).toContainText("mindmap（隐藏） · 已安装，无需更新");
    await expect(sheet).toContainText("共享目录 · 实际写入 1 次 · gh");
    await expect(sheet.getByText(/请求宿主.*Codex.*ZCode/)).toBeVisible();
    await sheet.screenshot({ path: testInfo.outputPath("shared-install.png") });
    await sheet.getByRole("button", { name: "确认安装 · 1 项变更" }).click();
    await sheet.getByRole("button", { name: "完成", exact: true }).click();
    const snapshot = () => ["gh", "mindmap", "simplify"].map(name => skillFiles(home, ".agents", name));
    const before = snapshot();
    expect(before.map(Boolean)).toEqual([true, true, false]);
    expect(skillFiles(home, ".claude", "gh")).toEqual(own);
    await page.reload();
    await targets.click();
    await page.getByRole("checkbox", { name: /Claude Code/ }).first().click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "批量选择" }).click();
    await choose("gh");
    await choose("mindmap");
    await choose("simplify");
    await bar.getByRole("button", { name: "卸载 2" }).click();
    await expect(sheet).toContainText("将卸载 2 项 · 其中隐藏 2 项");
    await expect(sheet).toContainText("跳过 1 项");
    await expect(sheet).toContainText("simplify · 无可卸载副本");
    await expect(sheet).toContainText("共享目录 · 实际移除 2 次");
    await expect(sheet.getByText(/移除此共享目录中的安装.*Codex.*ZCode/)).toBeVisible();
    await expect(sheet).toContainText("保留未勾选目录中的副本");
    await expect(sheet).not.toContainText("等价 CLI 命令");
    await expect(sheet).not.toContainText("将一并移除");
    await sheet.screenshot({ path: testInfo.outputPath("cancel-removal.png") });
    await sheet.getByRole("button", { name: "取消" }).click();
    expect(snapshot()).toEqual(before);
    await search.fill("gh");
    await bar.getByText("查看隐藏项").click();
    await page.getByRole("button", { name: "只保留可见选择 (1)" }).click();
    await search.clear();
    await expect(bar).toContainText("已选 1");
    await search.fill("gh");
    await expect(bar).toContainText("已选 1 · 隐藏 0");
    await bar.getByRole("button", { name: "卸载 1" }).click();
    await expect(sheet).toContainText("共享目录 · 实际移除 1 次 · gh");
    await sheet.getByRole("button", { name: "确认卸载 · 1 项变更" }).click();
    await sheet.getByRole("button", { name: "完成", exact: true }).click();
    await page.reload();
    await expect(targets).toBeVisible();
    expect(snapshot()).toEqual([null, before[1], null]);
    expect(skillFiles(home, ".claude", "gh")).toEqual(own);
    expect(existsSync(join(home, ".zcode", "skills", "gh"))).toBe(false);
    expect(existsSync(join(home, ".codex", "skills", "gh"))).toBe(false);
    writeFileSync(join(home, ".agents/skills/mindmap/SKILL.md"), "keep local changes");
    const local = snapshot();
    await page.reload();
    await page.getByRole("button", { name: "批量选择" }).click();
    await choose("mindmap");
    await choose("gh");
    await bar.getByRole("button", { name: "卸载 1" }).click();
    await expect(sheet).toContainText("mindmap（隐藏） · 本地有改动");
    await expect(sheet).toContainText("将卸载 1 项 · 其中隐藏 0 项");
    await sheet.getByRole("button", { name: "取消" }).click();
    expect(snapshot()).toEqual(local);
    expect(skillFiles(home, ".claude", "gh")).toEqual(own);
  } finally {
    if (srv) await new Promise(done => srv.server.close(done));
    sb.cleanup();
  }
});

const uninstallDialog = test.extend({
  uninstall: async ({ page }, use) => {
    const sb = makeSandbox();
    const home = process.env.PARKING_AGENTS_HOME;
    let srv;
    try {
      // Copy mode: the shared entry is a real directory, so editing it cannot reach this repository.
      installForTest("codex,claude", "mindmap", "copy");
      expect(lstatSync(join(home, ".agents", "skills", "mindmap")).isSymbolicLink()).toBe(false);
      const { startServer } = await import("../server/server.mjs");
      srv = await startServer({ port: 0, open: false, trackRuntime: false });
      await page.goto(srv.url);
      await page.getByRole("button", { name: "批量选择" }).click();
      await page.getByPlaceholder("搜索套装、单技能或用途...").fill("mindmap");
      await page.locator("article[data-skill='mindmap']").first().getByRole("checkbox").click();
      await page.getByRole("region", { name: "批量操作" }).getByRole("button", { name: "卸载 1" }).click();
      const sheet = page.getByRole("dialog");
      const claude = sheet.getByRole("checkbox", { name: "从 ~/.claude/skills 卸载" });
      const shared = sheet.getByRole("checkbox", { name: "从 ~/.agents/skills 卸载" });
      const apply = sheet.getByRole("button", { name: /^确认卸载/ });
      await expect(apply).toBeEnabled();
      await use({ home, sheet, claude, shared, apply });
    } finally {
      if (srv) await new Promise(done => srv.server.close(done));
      sb.cleanup();
    }
  },
});

uninstallDialog("卸载预览过期自动刷新后，保留用户取消勾选的目录", async ({ page, uninstall }) => {
  const { home, sheet, claude, shared, apply } = uninstall;
  const scoped = page.waitForResponse(r => r.url().endsWith("/api/skills/plan") && r.request().postDataJSON().onlyKeys?.length === 1);
  await claude.uncheck();
  await scoped;
  await expect(apply).toHaveText("确认卸载 · 1 项变更");
  writeFileSync(join(home, ".agents", "skills", "mindmap", "SKILL.md"), "edited after preview");
  await apply.click();
  await expect(sheet).toContainText("预览已过期");
  await expect(sheet).not.toContainText("正在推导");
  await expect(claude).not.toBeChecked();
  await expect(shared).toBeChecked();
  await expect(apply).toBeDisabled();
  expect(lstatSync(join(home, ".claude", "skills", "mindmap")).isSymbolicLink()).toBe(true);
});

uninstallDialog("快速取消再勾回目录时，卸载预览不停在推导中", async ({ page, uninstall }) => {
  const { sheet, claude, apply } = uninstall;
  let release;
  const held = new Promise(done => { release = done; });
  await page.route("**/api/skills/plan", async route => {
    if (route.request().postDataJSON().onlyKeys) await held;
    await route.continue();
  });
  const delayed = page.waitForRequest(r => r.url().endsWith("/api/skills/plan") && r.postDataJSON().onlyKeys?.length === 1);
  await claude.uncheck();
  await delayed;
  await expect(sheet).toContainText("正在推导");
  await claude.check();
  const settled = page.waitForResponse("**/api/skills/plan");
  release();
  await settled;
  await expect(sheet).not.toContainText("正在推导");
  await expect(apply).toHaveText("确认卸载 · 2 项变更");
  await expect(apply).toBeEnabled();
});

test("#289 按两个目录核对预设，仅补齐缺失的一个副本，保留本地差异", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const sb = makeSandbox();
  const home = process.env.PARKING_AGENTS_HOME;
  let srv;
  try {
    const { saveCustomPreset, saveCustomPresetsStore } = await import("../../../scripts/skill-presets.mjs");
    saveCustomPresetsStore({ presets: [{ id: "empty", title: "空白组", skills: [] }] }, { home });
    saveCustomPreset({ id: "pair", title: "双目录验收", skills: ["gh", "mindmap"], home });
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);
    const card = page.locator("article[data-preset='pair']");
    const empty = page.locator("article[data-preset='empty']");
    await expect(empty).toContainText("空预设");
    await expect(empty.getByRole("button", { name: "按预设预览安装" })).toBeDisabled();
    const claude = page.getByRole("checkbox", { name: "向导选择 Claude Code" });
    const codex = page.getByRole("checkbox", { name: "向导选择 Codex" });
    await claude.uncheck();
    await codex.uncheck();
    await expect(card).toContainText("未选择目标");
    await expect(card.getByRole("button", { name: "按预设预览安装" })).toBeDisabled();
    await claude.check();
    await codex.check();
    await expect(card).toContainText("未部署 · 技能装齐 0/2 · 部署目标完成 0/4");
    await card.getByRole("button", { name: "套用勾选" }).click();
    await expect(card).toContainText("未部署");
    installForTest("codex", "gh,mindmap", "copy");
    await page.reload();
    await expect(card).toContainText("部分部署 · 技能装齐 0/2 · 部署目标完成 2/4");
    installForTest("claude", "gh", "copy");
    writeFileSync(join(home, ".agents", "skills", "mindmap", "SKILL.md"), "local edit");
    await page.reload();
    await expect(card).toContainText("技能装齐 1/2 · 部署目标完成 3/4");
    await expect(card).toContainText("本地有改动 · mindmap");
    const slots = () => [".agents", ".claude"].flatMap(host => ["gh", "mindmap"].map(name => skillFiles(home, host, name)));
    const before = slots();
    expect(before.map(Boolean)).toEqual([true, true, true, false]);
    await card.getByRole("button", { name: "按预设预览安装" }).click();
    const sheet = page.getByRole("dialog");
    const fill = sheet.getByRole("radio", { name: /仅补齐缺少的副本/ });
    await expect(fill).toBeChecked();
    await sheet.getByRole("radio", { name: /补齐并更新已有副本/ }).check();
    await expect(sheet).toContainText("~/.agents/skills");
    await expect(sheet).toContainText("mindmap · 本地有改动");
    await fill.check();
    await expect(sheet).toContainText("补齐 mindmap");
    await expect(sheet).toContainText("~/.claude/skills");
    await expect(sheet).not.toContainText("~/.agents/skills");
    await sheet.screenshot({ path: testInfo.outputPath("fill-preset.png") });
    await sheet.getByRole("button", { name: "确认安装预设 · 1 项变更" }).click();
    await sheet.getByRole("button", { name: "完成", exact: true }).click();
    await page.reload();
    await expect(card).toContainText("技能装齐 2/2 · 部署目标完成 4/4");
    await expect(card).toContainText("本地有改动 · mindmap");
    const after = slots();
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(after[3]).toBeTruthy();
  } finally {
    if (srv) await new Promise(done => srv.server.close(done));
    sb.cleanup();
  }
});
