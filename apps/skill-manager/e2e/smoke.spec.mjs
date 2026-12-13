import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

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
    CLAUDE_CONFIG_DIR: "",
    CODEX_HOME: "",
    GROK_HOME: "",
    GEMINI_CLI_HOME: "",
    COPILOT_HOME: "",
    OPENCODE_CONFIG_DIR: "",
    OPENCODE_CONFIG: "",
    PI_CODING_AGENT_DIR: "",
  };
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
