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
function replaceOnce(text, needle, replacement) {
  if (text.indexOf(needle) < 0 || text.indexOf(needle) !== text.lastIndexOf(needle)) {
    throw new Error(`INCONCLUSIVE: expected one occurrence of ${needle}`);
  }
  return text.replace(needle, () => replacement);
}

const statusCheck = 'await verifyPage(page, "本机状态");';
const homeButton = 'await page.getByRole("button", { name: /Parking Skills/ }).click();';
const omitStatus = option === "--omit-status";
const source = omitStatus
  ? replaceOnce(original.replaceAll("\r\n", "\n"), statusCheck + "\n    " + homeButton, homeButton)
  : original;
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
report.excludedOverrides = Object.keys(process.env).filter(key => overrides.has(key.toUpperCase()));

function watch(mode) {
  const nav = 'nav[aria-label="主导航"]';
  const label = el => el.innerText.trim().replace(/\s*\d+$/, "");
  const visible = selector => [...document.querySelectorAll(selector)].filter(el =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    el.offsetWidth && el.offsetHeight);
  const actual = () => ({
    active: visible(nav + ' button[aria-current="page"]').map(label).join(", "),
    heading: visible("h1").map(el => el.innerText.trim()).join(", "),
    emptyEditor: visible(".page").some(el => el.innerText.trim() === "暂无已登记的全局指令文件。"),
  });
  const clicks = [];
  window.navigationRecord = () => ({ clicks, final: actual() });
  document.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const brand = button.innerText.includes("Parking Skills");
    if (!brand && !button.closest(nav)) return;
    const target = brand ? "技能仓库" : label(button);
    const blocked = !brand && (mode === "block-all" || (mode === "block-status" && target === "本机状态"));
    if (blocked) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    clicks.push({ target, blocked, before: actual() });
  }, true);
}

function atPage(page, name) {
  if (page.active !== name) return false;
  if (name === editor && !page.heading) return page.emptyEditor;
  return page.heading === (name === status ? "本机状态与冲突精修中心" : name);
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
  const located = replaceOnce(program, "import.meta.url", JSON.stringify(pathToFileURL(runner).href));
  const isolated = replaceOnce(located, 'join(root, "artifacts", "verify-skill-manager")', JSON.stringify(path));
  const injected = replaceOnce(isolated, hook, `proof.overrides = ${JSON.stringify([...overrides])}.filter(key => key in process.env);
      await page.addInitScript(${watch}, ${JSON.stringify(mode)});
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
  const { result, trace, observations, overrides: inherited } = JSON.parse(readFileSync(row.proof, "utf8"));
  Object.assign(row, { result, trace, failedPage: observations.failedPage });
  const health = observations.doctor?.health;
  const { aria, screen } = observations.evidence ?? {};
  if (!aria || !screen || !existsSync(aria) || !existsSync(screen)) return row;
  if (inherited?.length !== 0 || !trace || child.status == null || !health?.ok || health.pid !== observations.launch?.pid
    || health.port !== observations.launch.port || observations.consoleErrors?.length) return row;
  const { clicks, final } = trace;
  const blocked = clicks.findIndex(c => c.blocked);
  if (clicks.some((c, i) => c.target !== route[i])) {
    row.verdict = "WRONG_STEP";
    return row;
  }
  const failed = result === "FAIL" && child.status === 1 && row.failedPage;
  if (failed && (stop < 0 || clicks.length <= stop)) {
    row.verdict = stop < 0 ? "UNEXPECTED_FAILURE" : "WRONG_STEP";
    return row;
  }
  if (blocked !== stop || !clicks.length) return row;
  for (let i = 0; i < (stop < 0 ? clicks.length : stop + 1); i++) {
    const previous = route[i - 1] ?? home;
    if (!atPage(clicks[i].before, previous)) {
      row.verdict = "WRONG_STEP";
      return row;
    }
  }
  if (result === "PASS" && child.status === 0 && clicks.length === route.length) {
    const arrived = route.every((name, i) => atPage(clicks[i + 1]?.before ?? final, name));
    if (stop < 0) row.verdict = arrived ? "OK" : "WRONG_STEP";
    else if (!arrived) row.verdict = "MISSED";
  } else if (failed) {
    const expectedFailure = row.failedPage === route[stop] && clicks.length === stop + 1
      && final.active === clicks[stop].before.active && final.active !== route[stop];
    row.verdict = expectedFailure ? "DETECTED" : "WRONG_STEP";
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
