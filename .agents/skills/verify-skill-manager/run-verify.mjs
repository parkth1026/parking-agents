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
  commands: [],
  observations: {},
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

function makeSandbox() {
  const sandbox = mkdtempSync(join(tmpdir(), "verify-skill-manager-"));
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
  const saved = {};
  for (const [k, v] of Object.entries(envPatch)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  return {
    sandbox,
    home,
    restore() {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(sandbox, { recursive: true, force: true });
    },
  };
}

async function drive(page, featureId) {
  const nav = page.getByRole("navigation", { name: "主导航" });
  if (featureId === "browse-catalog") {
    await page.getByRole("heading", { name: "技能仓库" }).waitFor({ timeout: 15000 });
    await page.getByText("Parking Skills", { exact: true }).first().waitFor();
    await nav.getByRole("button", { name: /Global Instructions/ }).click();
    await nav.getByRole("button", { name: /技能仓库/ }).click();
    await page.getByRole("heading", { name: "技能仓库" }).waitFor();
    await nav.getByRole("button", { name: /本机状态/ }).click();
    await page.getByRole("button", { name: /Parking Skills/ }).click();
    await page.getByRole("heading", { name: "技能仓库" }).waitFor();
    proof.observations.heading = "技能仓库";
    return;
  }
  if (featureId === "edit-prompts") {
    await nav.getByRole("button", { name: /Global Instructions/ }).click();
    await page.getByText(/Global Instructions|指令|CLAUDE|AGENTS/i).first().waitFor({ timeout: 15000 });
    proof.observations.promptsVisible = true;
    return;
  }
  if (featureId === "local-status") {
    await nav.getByRole("button", { name: /本机状态/ }).click();
    await page.locator("body").waitFor();
    const current = nav.getByRole("button", { name: /本机状态/ });
    await current.waitFor();
    proof.observations.statusOpened = true;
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
  if (doctorOnly && !externalUrl) {
    await doctor();
    proof.result = "PASS";
    saveProof();
    console.log(`doctor PASS\nevidence: ${runDir}`);
    return;
  }
  if (doctorOnly && externalUrl) {
    await doctor({ url: externalUrl, token: externalToken });
    proof.result = "PASS";
    saveProof();
    console.log(`doctor PASS\nevidence: ${runDir}`);
    return;
  }

  let sb = null;
  let srv = null;
  try {
    await doctor();
    sb = makeSandbox();
    const serverUrl = `${pathToFileURL(join(appDir, "server", "server.mjs")).href}?t=${Date.now()}`;
    const { startServer } = await import(serverUrl);
    srv = await startServer({ port: 0, open: false, trackRuntime: false });
    proof.observations.launch = { url: srv.url, port: srv.port, pid: process.pid };
    await doctor({ url: srv.url, token: srv.token, pid: process.pid });

    const require = createRequire(join(appDir, "package.json"));
    const { chromium } = require("playwright");
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const consoleErrors = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    proof.result = "FAIL";
    await page.goto(srv.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await drive(page, feature);
    await capture(page);
    proof.observations.consoleErrors = consoleErrors;
    if (consoleErrors.length) {
      throw new Error(`console errors: ${consoleErrors.join("; ")}`);
    }
    proof.result = "PASS";
    await browser.close();
  } catch (err) {
    proof.result = "FAIL";
    proof.observations.error = String(err?.stack || err);
    saveProof();
    throw err;
  } finally {
    if (srv?.server) {
      await new Promise((r) => srv.server.close(r));
    }
    if (sb) sb.restore();
    saveProof();
  }
  console.log(`${feature} ${proof.result}\nevidence: ${runDir}`);
  if (proof.result !== "PASS") process.exit(1);
}

main().catch((err) => {
  console.error(err);
  saveProof();
  process.exit(1);
});
