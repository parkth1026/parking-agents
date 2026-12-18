#!/usr/bin/env node
/**
 * Launch → doctor → drive one feature → evidence → cleanup for skill-manager UI.
 * From repo root: node .agents/skills/verify-skill-manager/run-verify.mjs [--feature browse-catalog]
 */
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import http from "node:http";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const appDir = join(root, "apps", "skill-manager");
const evidenceRoot = join(root, "artifacts", "verify-skill-manager");

const args = process.argv.slice(2);
const doctorOnly = args.includes("--doctor");
const featureIdx = args.indexOf("--feature");
const feature = featureIdx >= 0 ? args[featureIdx + 1] : "browse-catalog";
const urlIdx = args.indexOf("--url");
const tokenIdx = args.indexOf("--token");
const externalUrl = urlIdx >= 0 ? args[urlIdx + 1] : null;
const externalToken = tokenIdx >= 0 ? args[tokenIdx + 1] : null;

const FEATURES = new Set(["browse-catalog", "edit-prompts", "local-status"]);
if (!FEATURES.has(feature)) {
  console.error(`ERROR: unknown feature '${feature}' (want: ${[...FEATURES].join(", ")})`);
  process.exit(2);
}

mkdirSync(evidenceRoot, { recursive: true });
const runDir = mkdtempSync(join(evidenceRoot, "run-"));
const proof = {
  result: "NOT_RUN",
  feature,
  runDir,
  commands: [`node .agents/skills/verify-skill-manager/run-verify.mjs ${doctorOnly ? "--doctor" : "--feature " + feature}`],
  platform: process.platform,
  node: process.version,
  observations: { steps: [], consoleErrors: [] },
};

function saveProof() {
  writeFileSync(join(runDir, "proof.json"), `${JSON.stringify(proof, null, 2)}\n`, "utf8");
}

function fetchJson(url, headers = {}) {
  return new Promise((resolvePromise, reject) => {
    const u = new URL(url);
    const req = http.request(
      {
        host: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method: "GET",
        headers: { host: u.host, ...headers },
        timeout: 3000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          try {
            resolvePromise({ status: res.statusCode, json: JSON.parse(body), body });
          } catch {
            resolvePromise({ status: res.statusCode, json: null, body });
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("health timeout"));
    });
    req.on("error", reject);
    req.end();
  });
}

function doctor({ url, token, pid } = {}) {
  const dist = join(appDir, "dist", "index.html");
  if (!existsSync(dist)) {
    throw new Error(`missing build: ${dist}`);
  }
  const require = createRequire(join(appDir, "package.json"));
  try {
    require.resolve("@playwright/test");
  } catch {
    throw new Error("@playwright/test not resolvable under apps/skill-manager");
  }
  proof.observations.doctor = { dist: true, playwright: true };
  if (!url) return;
  return fetchJson(`${url.replace(/\/$/, "")}/api/health`).then((h) => {
    if (h.status !== 200 || h.json?.ok !== true) {
      throw new Error(`health failed: status=${h.status} body=${h.body}`);
    }
    if (pid != null && h.json.pid !== pid) {
      throw new Error(`health pid mismatch: got ${h.json.pid} want ${pid}`);
    }
    proof.observations.doctor.health = h.json;
    if (token) proof.observations.doctor.hasToken = true;
  });
}

async function configureSandbox(sandbox, saved) {
  const { AGENTS, SKILL_LOCATIONS } = await import(pathToFileURL(join(root, "scripts", "agent-registry.mjs")));
  const home = join(sandbox, "home");
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(join(home, ".agents", "skills"), { recursive: true });
  mkdirSync(join(home, ".parking-agents"), { recursive: true });
  const envPatch = {
    PARKING_AGENTS_HOME: home,
    PARKING_AGENTS_BACKUP_DIR: join(sandbox, "backups"),
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, ".config"),
  };
  mkdirSync(envPatch.PARKING_AGENTS_BACKUP_DIR, { recursive: true });
  mkdirSync(envPatch.XDG_CONFIG_HOME, { recursive: true });
  const roots = [...AGENTS.map(a => a.configRoot), ...SKILL_LOCATIONS.map(loc => loc.root)];
  for (const config of roots) {
    for (const key of [...config?.envVars ?? [], ...config?.envFileVars ?? []]) envPatch[key] = undefined;
  }
  for (const [k, v] of Object.entries(envPatch)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function observePage({ expected, wait }) {
  const visible = selector => [...document.querySelectorAll(selector)].filter(el =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    el.offsetWidth && el.offsetHeight);
  const active = visible('nav[aria-label="主导航"] button[aria-current="page"]')
    .map(el => el.innerText.trim().replace(/\s*\d+$/, "")).join(", ");
  const heading = visible("h1").map(el => el.innerText.trim()).join(", ");
  const empty = "暂无已登记的全局指令文件。";
  let content;
  let title = expected;
  if (expected === "技能仓库") {
    content = visible("main article[data-suite], main article[data-skill]")
      .map(el => el.innerText.trim()).find(Boolean)?.slice(0, 120);
  } else if (expected === "Global Instructions") {
    content = visible('.page textarea[aria-label]:enabled:not([readonly])')[0]?.getAttribute("aria-label");
    if (!content && visible(".page").some(el => el.innerText.trim() === empty)) {
      content = empty;
      title = "";
    }
  } else {
    title = "本机状态与冲突精修中心";
    content = visible('.page fieldset[aria-label="异常类型筛选"]')[0]?.innerText.trim()
      || visible(".page td code").map(el => el.innerText.trim()).find(path => /[\\/]skills$/.test(path));
  }
  const matched = active === expected && heading === title && Boolean(content);
  if (wait && !matched) return false;
  return { expected, active, heading, content: content ?? null, matched };
}

async function verifyPage(page, expected) {
  let step;
  try {
    const result = await page.waitForFunction(observePage, { expected, wait: true }, { timeout: 10000, polling: 100 });
    step = await result.jsonValue();
  } catch (err) {
    if (err.name !== "TimeoutError") throw err;
    step = await page.evaluate(observePage, { expected });
  }
  proof.observations.steps.push(step);
  if (!step.matched) {
    const error = new Error(`页面不符 ${JSON.stringify(step)}`);
    if (step.active || step.heading) error.failedPage = expected;
    throw error;
  }
}

async function drive(page, featureId) {
  const nav = page.getByRole("navigation", { name: "主导航" });
  if (featureId === "browse-catalog") {
    await verifyPage(page, "技能仓库");
    await nav.getByRole("button", { name: /Global Instructions/ }).click();
    await verifyPage(page, "Global Instructions");
    await nav.getByRole("button", { name: /技能仓库/ }).click();
    await verifyPage(page, "技能仓库");
    await nav.getByRole("button", { name: /本机状态/ }).click();
    await verifyPage(page, "本机状态");
    await page.getByRole("button", { name: /Parking Skills/ }).click();
    await verifyPage(page, "技能仓库");
  } else if (featureId === "edit-prompts") {
    await nav.getByRole("button", { name: /Global Instructions/ }).click();
    await verifyPage(page, "Global Instructions");
  } else {
    await nav.getByRole("button", { name: /本机状态/ }).click();
    await verifyPage(page, "本机状态");
  }
}

async function capture(page) {
  const text = await page.locator("body").innerText();
  writeFileSync(join(runDir, "aria.txt"), text, "utf8");
  await page.screenshot({ path: join(runDir, "screen.png"), fullPage: true });
  proof.observations.evidence = {
    aria: join(runDir, "aria.txt"),
    screen: join(runDir, "screen.png"),
  };
}

async function main() {
  if (doctorOnly) {
    await doctor({ url: externalUrl, token: externalToken });
    proof.result = "PASS";
    saveProof();
    console.log(`doctor PASS\nevidence: ${runDir}`);
    return;
  }

  const saved = {};
  let sandbox, browser, page;
  let srv = null;
  try {
    await doctor();
    const require = createRequire(join(appDir, "package.json"));
    const { chromium } = require("playwright");
    sandbox = mkdtempSync(join(tmpdir(), "verify-skill-manager-"));
    proof.observations.sandbox = sandbox;
    await configureSandbox(sandbox, saved);
    const serverUrl = `${pathToFileURL(join(appDir, "server", "server.mjs")).href}?t=${Date.now()}`;
    const { startServer } = await import(serverUrl);
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    proof.observations.launch = { url: srv.url, port: srv.port, pid: process.pid };
    await doctor({ url: srv.url, token: srv.token, pid: process.pid });

    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { consoleErrors } = proof.observations;
    page.on("crash", () => consoleErrors.push("page crashed"));
    page.on("pageerror", (err) => consoleErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    proof.result = "FAIL";
    await page.goto(srv.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await drive(page, feature);
    await capture(page);
    if (consoleErrors.length) throw new Error(`console errors: ${consoleErrors.join("; ")}`);
  } catch (err) {
    if (page && !page.isClosed()) {
      await capture(page).catch(error => { proof.observations.captureError = String(error); });
    }
    throw err;
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      try {
        if (srv?.server) await new Promise(resolve => srv.server.close(resolve));
      } finally {
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        if (sandbox) rmSync(sandbox, { recursive: true, force: true, maxRetries: 3 });
      }
    }
  }
  proof.result = "PASS";
  saveProof();
  console.log(`${feature} PASS\nevidence: ${runDir}`);
}

main().catch((err) => {
  proof.result = "FAIL";
  if (err.failedPage && !proof.observations.consoleErrors.length) {
    proof.observations.failedPage = err.failedPage;
  }
  proof.observations.error = String(err?.stack || err);
  console.error(err, "\nevidence:", runDir);
  saveProof();
  process.exit(1);
});
