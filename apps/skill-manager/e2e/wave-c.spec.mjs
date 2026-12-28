import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { AGENTS, SKILL_LOCATIONS } from "../../../scripts/agent-registry.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, "..");

function makeSandbox() {
  const root = mkdtempSync(join(tmpdir(), "sm-e2e-wave-c-"));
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
    home,
    backup,
    cleanup() {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("Wave C: ProfileSheet 单次导出不风暴、切范围报错清陈旧 JSON，且编辑导入输入立即清空旧预检", async ({ page }) => {
  const sb = makeSandbox();
  const home = sb.home;
  const shared = join(home, ".agents", "skills");
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    const { installSkill, resolveSkillDir } = await import("../../../scripts/skill-install-copy.mjs");
    expect(
      installSkill({
        targetRoot: shared,
        skill: resolveSkillDir(resolve(appDir, "../../skills/pub/mindmap")),
      }).action,
    ).toBe("installed");

    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    let exportCalls = 0;
    page.on("request", (req) => {
      if (req.url().endsWith("/api/profile/export")) exportCalls += 1;
    });

    await page.goto(srv.url);
    await page.getByRole("button", { name: "批量选择" }).click();
    await page.getByPlaceholder("搜索套装、单技能或用途...").fill("mindmap");
    await page.locator("article[data-skill='mindmap']").first().getByRole("checkbox").click();

    await page.getByRole("button", { name: "导出 / 导入清单" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.locator("pre").first()).toContainText('"mindmap"');
    await page.waitForTimeout(250);
    expect(exportCalls).toBe(1);

    await page.route(
      "**/api/profile/export",
      (route) => route.fulfill({ status: 500, json: { error: "模拟导出失败" } }),
      { times: 1 },
    );
    await sheet.getByRole("button", { name: "本机全部已装受管技能" }).click();
    await expect(sheet.getByText("模拟导出失败")).toBeVisible();
    await expect(sheet.locator("pre")).toHaveCount(0);

    await sheet.getByRole("tab", { name: /导入清单/ }).click();

    const textarea = sheet.getByLabel("配置清单 JSON");
    const firstProfile = JSON.stringify({
      kind: "parking-skills-profile",
      schemaVersion: 1,
      builtinSkills: ["mindmap"],
      externalSources: [],
      presets: [],
    });
    await textarea.fill(firstProfile);
    await sheet.getByRole("button", { name: "1. 预检与预览" }).click();
    await expect(sheet.getByText("哈希与预检通过")).toBeVisible();
    await expect(sheet.getByText("mindmap", { exact: true })).toBeVisible();

    await textarea.fill(
      JSON.stringify({
        kind: "parking-skills-profile",
        schemaVersion: 1,
        builtinSkills: ["gh"],
        externalSources: [],
        presets: [],
      }),
    );
    await expect(sheet.getByText("导入预检报告")).toHaveCount(0);
    await sheet.getByRole("button", { name: "1. 预检与预览" }).click();
    await expect(sheet.getByText("哈希与预检通过")).toBeVisible();
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Wave C: CopyDetails 与 ForeignSkillSheet 在 409 preview_changed 后自动刷新，不再永久卡死", async ({ page }) => {
  const sb = makeSandbox();
  const home = sb.home;
  const shared = join(home, ".agents", "skills");
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    const { installSkill, resolveSkillDir } = await import("../../../scripts/skill-install-copy.mjs");
    const mindmapSrc = resolve(appDir, "../../skills/pub/mindmap");
    expect(installSkill({ targetRoot: shared, skill: resolveSkillDir(mindmapSrc) }).action).toBe("installed");
    const mindmapLocalMd = join(shared, "mindmap", "SKILL.md");
    writeFileSync(mindmapLocalMd, "---\nname: mindmap\n---\nlocal edit v1\n");

    const foreignDir = join(shared, "foreign-stale-demo");
    mkdirSync(foreignDir, { recursive: true });
    writeFileSync(
      join(foreignDir, "SKILL.md"),
      "---\nname: foreign-stale-demo\ndescription: foreign v1\n---\n# v1\n",
    );

    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    page.on("dialog", (d) => d.accept());

    await page.goto(srv.url);
    await page.getByLabel("副本状态").selectOption("local-changed");
    await page.locator("article[data-skill='mindmap']").first().click();
    const detailSheet = page.getByRole("dialog");
    await expect(detailSheet.getByRole("button", { name: "备份并替换" })).toBeVisible();

    writeFileSync(mindmapLocalMd, "---\nname: mindmap\n---\nlocal edit v2 after scan\n");
    const firstActionRes = page.waitForResponse((r) => r.url().endsWith("/api/copy/action"));
    const autoStateRefresh = page.waitForResponse((r) => r.url().endsWith("/api/state"));
    await detailSheet.getByRole("button", { name: "备份并替换" }).click();
    expect((await firstActionRes).status()).toBe(409);
    expect((await autoStateRefresh).ok()).toBe(true);
    await expect(detailSheet).toContainText("预览已过期");

    const secondActionRes = page.waitForResponse((r) => r.url().endsWith("/api/copy/action"));
    await detailSheet.getByRole("button", { name: "备份并替换" }).click();
    expect((await secondActionRes).status()).toBe(200);
    await expect(detailSheet).toContainText("原副本保存在");
    expect(readFileSync(mindmapLocalMd)).toEqual(readFileSync(join(mindmapSrc, "SKILL.md")));
    await page.keyboard.press("Escape");

    await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: /本机状态/ }).click();
    const foreignRow = page.getByRole("row").filter({ hasText: "foreign-stale-demo" });
    await expect(foreignRow).toBeVisible();
    await foreignRow.getByRole("button", { name: "预览与接管" }).click();

    const foreignSheet = page.getByRole("dialog");
    const adoptBtn = foreignSheet.getByRole("button", { name: "接管为独立副本" });
    await expect(adoptBtn).toBeEnabled();

    writeFileSync(
      join(foreignDir, "SKILL.md"),
      "---\nname: foreign-stale-demo\ndescription: foreign v2 changed\n---\n# v2\n",
    );
    const firstAdoptRes = page.waitForResponse((r) => r.url().endsWith("/api/foreign/adopt"));
    const autoReinspect = page.waitForResponse((r) => r.url().includes("/api/foreign/inspect"));
    await adoptBtn.click();
    expect((await firstAdoptRes).status()).toBe(409);
    expect((await autoReinspect).ok()).toBe(true);
    await expect(foreignSheet).toContainText("预览已过期");
    await expect(adoptBtn).toBeEnabled();

    const secondAdoptRes = page.waitForResponse((r) => r.url().endsWith("/api/foreign/adopt"));
    await adoptBtn.click();
    expect((await secondAdoptRes).status()).toBe(200);
    await expect(foreignSheet).toHaveCount(0);
    expect(existsSync(join(foreignDir, ".skill-receipt.json"))).toBe(true);
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Wave C: ExternalSourceSheet 在 add 返回 { ok: false, blocked: false } 时展示失败与明细，绝不显示「外部技能安装完成」", async ({ page }) => {
  const sb = makeSandbox();
  const home = sb.home;
  const extDir = join(home, "ext-fail-source");
  mkdirSync(extDir, { recursive: true });
  writeFileSync(
    join(extDir, "SKILL.md"),
    "---\nname: ext-fail-demo\ndescription: External failure UI fixture\n---\n# Demo\n",
  );

  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);

    await page.getByRole("button", { name: "添加外部技能" }).first().click();
    const sheet = page.getByRole("dialog");
    await sheet.getByPlaceholder(/owner\/repo/).fill(extDir);
    await sheet.getByRole("button", { name: "1. 体检预览" }).click();
    await expect(sheet.getByText("元数据合法")).toBeVisible();

    await page.route(
      "**/api/sources/add",
      (route) =>
        route.fulfill({
          status: 200,
          json: {
            ok: false,
            blocked: false,
            dryRun: false,
            preview: "mock-preview",
            source: {
              id: "dir:ext-fail-demo",
              kind: "dir",
              label: "ext-fail-source",
              input: extDir,
              url: null,
              ref: null,
              commit: null,
              scope: "global",
              projectDir: null,
            },
            candidates: [{ name: "ext-fail-demo", subdir: "." }],
            doctor: {
              ok: true,
              blocked: false,
              status: "ok",
              summary: {
                status: "ok",
                totalCandidates: 1,
                blockers: 0,
                warnings: 0,
                toolNameWarnings: 0,
                executables: 0,
                collisions: 0,
              },
              toolNameWarnings: [],
              executables: [],
              collisions: [],
              skills: [],
            },
            installedSkills: [],
            targets: [
              {
                key: "shared",
                locationIds: ["shared"],
                path: join(home, ".agents", "skills"),
                display: "~/.agents/skills",
                created: [],
                repaired: [],
                kept: [],
                removed: [],
                skippedConflict: [],
                skippedSource: ["ext-fail-demo"],
                skipped: [{ name: "ext-fail-demo", kind: "source", reason: "源目录打包失败" }],
                ok: false,
                error: "EACCES: permission denied",
              },
            ],
          },
        }),
      { times: 1 },
    );

    await sheet.getByRole("button", { name: "2. 确认安装" }).click();
    await expect(sheet.getByText("外部技能安装完成")).toHaveCount(0);
    await expect(sheet.getByText("外部技能安装失败")).toBeVisible();
    await expect(sheet).toContainText("EACCES: permission denied");
    await expect(sheet).toContainText("源目录打包失败");
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Wave C: LocalStatusView 在共享目录链接索引损坏时展示降级保护警告横幅", async ({ page }) => {
  const sb = makeSandbox();
  const home = sb.home;
  const shared = join(home, ".agents", "skills");
  mkdirSync(join(shared, ".skill-install"), { recursive: true });
  writeFileSync(join(shared, ".skill-install", "canonical-links.json"), "{corrupt-json");

  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);
    await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: /本机状态/ }).click();
    await expect(page.getByText("检测到共享目录链接索引损坏，已降级保护共享写入")).toBeVisible();
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Wave C: PresetApplySheet 对未知非 zeroWrite 409 触发刷新与不确定结果警告，对 zeroWrite 409 保持确定性零写入提示", async ({ page }) => {
  const sb = makeSandbox();
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    await page.goto(srv.url);

    const skipBtn = page.getByRole("button", { name: /跳过引导|收起向导/ });
    if (await skipBtn.isVisible()) await skipBtn.click();

    const presetCard = page.locator("article[data-preset]").first();
    await expect(presetCard).toBeVisible();
    await presetCard.getByRole("button", { name: "按预设预览安装" }).click();

    const sheet = page.getByRole("dialog");
    const confirmBtn = sheet.getByRole("button", { name: /确认安装预设/ });
    await expect(confirmBtn).toBeEnabled();

    let stateCalls = 0;
    page.on("request", (req) => {
      if (req.url().endsWith("/api/state")) stateCalls += 1;
    });
    await page.route(
      "**/api/presets/apply",
      (route) =>
        route.fulfill({
          status: 409,
          json: { error: "预写校验阻断测试", code: "conflict", zeroWrite: true },
        }),
      { times: 1 },
    );
    const stateBeforeZeroWrite = stateCalls;
    await confirmBtn.click();
    await expect(sheet.getByText(/预写校验阻断测试/)).toBeVisible();
    await expect(sheet.getByText(/无法确认写入结果/)).toHaveCount(0);
    await page.waitForTimeout(200);
    expect(stateCalls).toBe(stateBeforeZeroWrite);

    await page.route(
      "**/api/presets/apply",
      (route) =>
        route.fulfill({
          status: 409,
          json: { error: "历史记录锁正被占用", code: "history_conflict" },
        }),
      { times: 1 },
    );
    const refreshAfterAmbiguous = page.waitForResponse((r) => r.url().endsWith("/api/state"));
    await confirmBtn.click();
    expect((await refreshAfterAmbiguous).ok()).toBe(true);
    await expect(sheet.getByText(/无法确认写入结果/)).toBeVisible();
    await expect(sheet.getByText(/历史记录锁正被占用/)).toBeVisible();
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Wave C: SavePresetDialog 保存返回 historyWarning 时关闭弹窗后仍展示可见警告，LocationsOverviewCard 清空目录也展示 historyWarning", async ({ page }) => {
  const sb = makeSandbox();
  const home = sb.home;
  const shared = join(home, ".agents", "skills");
  let srv;
  try {
    const { startServer } = await import("../server/server.mjs");
    const { installSkill, resolveSkillDir } = await import("../../../scripts/skill-install-copy.mjs");
    expect(
      installSkill({
        targetRoot: shared,
        skill: resolveSkillDir(resolve(appDir, "../../skills/pub/mindmap")),
      }).action,
    ).toBe("installed");

    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    page.on("dialog", (d) => d.accept());
    await page.goto(srv.url);

    await page.getByRole("button", { name: "保存当前选择为预设" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByPlaceholder("例如: my-daily-pack").fill("warn-pack");
    await dialog.getByPlaceholder("例如: 我的主力工作台").fill("带历史警告的预设");

    const presetWarning = "变更已写入磁盘，但操作历史记录失败：模拟历史锁冲突(preset)";
    await page.route(
      "**/api/presets/save",
      async (route) => {
        const res = await route.fetch();
        const json = await res.json();
        await route.fulfill({
          status: res.status(),
          json: { ...json, historyWarning: presetWarning },
        });
      },
      { times: 1 },
    );

    await dialog.getByRole("button", { name: "保存预设" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(presetWarning)).toBeVisible();

    await page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: /本机状态/ }).click();
    await page.getByRole("tab", { name: /技能目录/ }).click();
    const dirWarning = "变更已写入磁盘，但操作历史记录失败：模拟历史锁冲突(dir-clear)";
    await page.route(
      "**/api/skills/apply",
      async (route) => {
        const res = await route.fetch();
        const json = await res.json();
        await route.fulfill({
          status: res.status(),
          json: { ...json, historyWarning: dirWarning },
        });
      },
      { times: 1 },
    );
    const clearBtn = page.getByRole("button", { name: /清空本仓/ }).first();
    await expect(clearBtn).toBeVisible();
    await clearBtn.click();
    await page.getByRole("button", { name: "确认清空" }).click();
    await expect(page.getByText(dirWarning)).toBeVisible();
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});

test("Wave C: 归档最后一个退役副本时 history.json 失败后，SkillDetailSheet 卸载但顶层横幅仍保留 historyWarning 与备份路径且不承诺历史页恢复", async ({ page }) => {
  const sb = makeSandbox();
  const home = sb.home;
  const shared = join(home, ".agents", "skills");
  let srv;
  try {
    const unslopDir = join(shared, "unslop");
    mkdirSync(unslopDir, { recursive: true });
    const unslopBody = "---\nname: unslop\ndescription: retired third-party fixture\n---\n";
    const unslopSha = createHash("sha256").update(Buffer.from(unslopBody)).digest("hex");
    const unslopArt = `sha256:${createHash("sha256").update(`SKILL.md\0${unslopSha}\n`).digest("hex")}`;
    writeFileSync(join(unslopDir, "SKILL.md"), `${unslopBody}\nlocal retired edit to keep\n`);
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

    mkdirSync(join(sb.backup, "history.json", "blocker"), { recursive: true });

    const { startServer } = await import("../server/server.mjs");
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    page.on("dialog", (d) => d.accept());
    await page.goto(srv.url);

    await page.getByLabel("副本状态").selectOption("retired");
    const unslopRow = page.getByRole("row").filter({ hasText: "unslop" });
    await expect(unslopRow).toBeVisible();
    await unslopRow.getByRole("button", { name: "查看差异与归档" }).click();

    const detailSheet = page.getByRole("dialog");
    const archiveBtn = detailSheet.getByRole("button", { name: "备份并移除退役副本" });
    await expect(archiveBtn).toBeVisible();

    const actionResPromise = page.waitForResponse((r) => r.url().endsWith("/api/copy/action"));
    const stateRefreshPromise = page.waitForResponse((r) => r.url().endsWith("/api/state"));
    await archiveBtn.click();

    const actionRes = await actionResPromise;
    expect(actionRes.status()).toBe(200);
    const actionJson = await actionRes.json();
    expect(actionJson.action).toBe("archived");
    expect(actionJson.historyEntry).toBeNull();
    expect(typeof actionJson.backup).toBe("string");
    expect(existsSync(actionJson.backup)).toBe(true);
    expect(actionJson.historyWarning).toContain("变更已写入磁盘，但操作历史记录失败");
    expect((await stateRefreshPromise).ok()).toBe(true);

    await expect(detailSheet).toHaveCount(0);
    await expect(unslopRow).toHaveCount(0);
    expect(existsSync(unslopDir)).toBe(false);

    const warningBanner = page.getByRole("alert").filter({ hasText: "操作历史记录提示" });
    await expect(warningBanner).toBeVisible();
    await expect(warningBanner).toContainText(actionJson.historyWarning);
    await expect(warningBanner).toContainText(actionJson.backup);
    await expect(warningBanner).not.toContainText("可在「历史」页");
    await expect(warningBanner).not.toContainText("可在历史页恢复");
  } finally {
    if (srv) await new Promise((done) => srv.server.close(done));
    sb.cleanup();
  }
});
