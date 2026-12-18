import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AGENTS, SKILL_LOCATIONS } from "../../../scripts/agent-registry.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const entry = ".agents/skills/verify-skill-manager/run-verify.mjs";
const runner = join(root, entry);
const output = join(root, "artifacts", "verify-skill-manager");
mkdirSync(output, { recursive: true });
const dir = mkdtempSync(join(output, "navigation-"));
console.log("evidence:", dir);
const digest = data => createHash("sha256").update(data).digest("hex");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const [, , option] = process.argv;
if (process.argv.length > 3 || ![undefined, "--baseline", "--omit-status"].includes(option)) {
  throw new Error("Use --baseline or --omit-status or no argument");
}
const baseline = option === "--baseline";
const original = baseline ? git("show", "4d075716173eabd2f87e723dabe1a2a43ccf6329:" + entry) : readFileSync(runner, "utf8");
const statusCheck = 'await verifyPage(page, "本机状态");';
const omitStatus = option === "--omit-status";
const source = omitStatus ? original.replace(statusCheck, "") : original;
if (omitStatus && source === original) throw new Error("INCONCLUSIVE: missing status check");
const home = "技能仓库";
const editor = "Global Instructions";
const status = "本机状态";
const routes = {
  "browse-catalog": [editor, home, status, home],
  "edit-prompts": [editor],
  "local-status": [status],
};
const report = {
  revision: git("rev-parse", "HEAD").trim(), entry, baseline, omitStatus, runner: digest(source),
  platform: process.platform, node: process.version, rows: [],
};
const dist = join(root, "apps/skill-manager/dist");
if (existsSync(dist)) {
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile()).map(file => join(file.parentPath, file.name)).sort();
  report.build = digest(JSON.stringify(files.map(file => [file.slice(dist.length + 1), digest(readFileSync(file))])));
}
const configs = [...AGENTS.map(a => a.configRoot), ...SKILL_LOCATIONS.map(loc => loc.root)];
const overrides = new Set(configs.flatMap(c => [...c?.envVars ?? [], ...c?.envFileVars ?? []]));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !overrides.has(key.toUpperCase())));

function watch(mode) {
  const actual = () => ({
    active: document.querySelector('nav [aria-current="page"]')?.innerText.split("\n")[0],
    heading: [...document.querySelectorAll("h1")].find(el => el.getClientRects().length)?.innerText,
  });
  const clicks = [];
  window.navigationRecord = () => ({ clicks, final: actual() });
  document.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const brand = button.innerText.includes("Parking Skills");
    if (!brand && !button.closest("nav")) return;
    const target = brand ? "技能仓库" : button.innerText.split("\n")[0];
    const blocked = !brand && (mode === "block-all" || (mode === "block-status" && target === "本机状态"));
    if (blocked) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    clicks.push({ target, blocked, before: actual() });
  }, true);
}

function run(mode, feature) {
  const route = routes[feature];
  const stop = mode === "block-all" ? 0 : mode === "block-status" ? route.indexOf(status) : -1;
  const expected = stop < 0 ? "PASS" : "FAIL";
  const row = { mode, feature, route, expected, failureAt: route[stop], verdict: "INCONCLUSIVE" };
  const path = join(dir, mode + "-" + feature);
  mkdirSync(path);
  const hook = "await page.goto(srv.url,";
  const program = feature === "browse-catalog" ? source : original;
  row.runner = digest(program);
  const injected = program
    .replaceAll("import.meta.url", () => JSON.stringify(pathToFileURL(runner).href))
    .replace('join(root, "artifacts", "verify-skill-manager")', () => JSON.stringify(path))
    .replace(hook, `await page.addInitScript(${watch}, ${JSON.stringify(mode)});
      const close = browser.close.bind(browser);
      browser.close = async () => {
        try { proof.trace = await page.evaluate(() => window.navigationRecord()); }
        finally { await close(); }
      };
      ${hook}`);
  const child = spawnSync(process.execPath, ["--input-type=module", "-", "--feature", feature], {
    cwd: root, env, input: injected, encoding: "utf8", timeout: 90000, windowsHide: true,
  });
  row.exit = child.status;
  row.stderr = child.error?.message ?? child.stderr;
  const runs = readdirSync(path);
  if (runs.length !== 1) return row;
  row.proof = join(path, runs[0], "proof.json");
  if (!existsSync(row.proof)) return row;
  const { result, trace, observations } = JSON.parse(readFileSync(row.proof, "utf8"));
  Object.assign(row, { result, trace, failedPage: observations.failedPage });
  const health = observations.doctor?.health;
  const { aria, screen } = observations.evidence ?? {};
  if (!aria || !screen || !existsSync(aria) || !existsSync(screen)) return row;
  if (!trace || child.status == null || !health?.ok || health.pid !== observations.launch?.pid
    || health.port !== observations.launch.port || observations.consoleErrors?.length) return row;
  const { clicks, final } = trace;
  const blocked = clicks.findIndex(c => c.blocked);
  if (blocked !== stop || !clicks.length || clicks.some((c, i) => c.target !== route[i])) return row;
  for (let i = 0; i < (stop < 0 ? clicks.length : stop + 1); i++) {
    const previous = route[i - 1] ?? home;
    if (clicks[i].before.active !== previous || !clicks[i].before.heading?.includes(previous)) return row;
  }
  if (result === "PASS" && child.status === 0 && clicks.length === route.length) {
    const arrived = route.every((name, i) => {
      const page = clicks[i + 1]?.before ?? final;
      return page.active === name && page.heading?.includes(name);
    });
    if (arrived && stop < 0) row.verdict = "OK";
    if (!arrived && stop >= 0) row.verdict = "MISSED";
  } else if (stop >= 0 && result === "FAIL" && child.status === 1 && row.failedPage === route[stop]
    && clicks.length === stop + 1 && final.active === clicks[stop].before.active && final.active !== route[stop]) {
    row.verdict = "DETECTED";
  }
  return row;
}

for (const mode of ["normal", "block-all", "block-status", "restored"]) {
  for (const feature of Object.keys(routes)) {
    const row = run(mode, feature);
    report.rows.push(row);
    console.log(mode, feature, row.expected, row.result, row.exit, row.verdict, row.failureAt ?? "");
    writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n");
    if (row.verdict !== (row.expected === "PASS" ? "OK" : "DETECTED")) process.exitCode = 1;
  }
}
