import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
