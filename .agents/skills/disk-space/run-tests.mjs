#!/usr/bin/env node
// run-tests.mjs — disk-space 的回归测试（升级/改动后必跑）
// 惯例：check() 计数器 + 黑盒执行（跑脚本再比对输出）。黄金输入在 fixtures/（目录树规格、测试规则、安装器替身）；
// 目录树按规格在系统临时目录现建现删，期望值写在本文件各条断言旁。
// 文件大小全用 4096 的整数倍，NTFS 与 ext4 上磁盘占用都等于文件长度，可以逐字节比对。
// 需要本机已装 dust；没装时相关用例记 skip（测试不替用户装软件）。
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { classifyPath, newContext } from "./scripts/lib/classify.mjs";
import { resolveDust } from "./scripts/lib/dust-bin.mjs";
import { BUILTIN_RULES, cleanText, probeLocations, rulesForPlatform, validateRules } from "./scripts/lib/rules.mjs";
import { expandEnv, IS_WIN, isUnder, samePath, toNative, toPosix } from "./scripts/lib/paths.mjs";

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(SKILL_DIR, "scripts");
const K = 4096;

let pass = 0;
let fail = 0;
function check(name, cond, detail = "") {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`FAIL   ${name}${detail ? `  ← ${detail}` : ""}`);
  }
}
let skipped = 0;
const skip = (name, why) => {
  skipped++;
  console.log(`  skip ${name}：${why}`);
};
const read = (rel) => readFileSync(join(SKILL_DIR, rel), "utf8");

// analyze 的 JSON 行里，规则以 id 字符串给出
const ruleId = (r) => (typeof r?.rule === "string" ? r.rule : r?.rule?.id);

// hook：可选的 `--import` 预载脚本（fixtures/fake-installer.mjs），用来把 dust 藏起来、替掉包管理器
function run(script, args, env = process.env, hook = null) {
  const r = spawnSync(process.execPath, [...(hook ? ["--import", pathToFileURL(hook).href] : []), join(SCRIPTS, script), ...args], { encoding: "utf8", env, cwd: TMP });
  let json = null;
  try {
    json = JSON.parse(r.stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? "");
  } catch {
    json = null;
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

// 本仓根：向上找含 scripts/skill-links.mjs 的目录；装到别处时为 null，跳过依赖仓库布局的检查
function findRepoRoot(from) {
  let cur = from;
  for (;;) {
    if (existsSync(join(cur, "scripts", "skill-links.mjs"))) return cur;
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

const TMP = mkdtempSync(join(tmpdir(), "disk-space-tests-"));
// 夹具设置中途抛异常也要清掉临时目录；用例中途建的东西（subst 盘符）先撤掉
const undo = [];
process.on("exit", () => {
  for (const f of undo) {
    try {
      f();
    } catch {
      /* 撤不掉也没有下一步，照常清目录 */
    }
  }
  rmSync(TMP, { recursive: true, force: true });
});
const HOME = join(TMP, "home");
mkdirSync(HOME, { recursive: true });
// 隔离：HOME/USERPROFILE 指向临时目录，读不到本机真实的 ~/.config 规则文件。
// SKILL_ENV 指向 fixtures/rules-iso.json：系统临时目录本身在 AppData 下，夹具会从真实的 AppData 祖先继承「不动」，
// 其中一条测试规则把这条内置规则改成名不中的 match，其余规则原样参与。
const ISO_RULES = join(SKILL_DIR, "fixtures", "rules-iso.json");
const ISO = { ...process.env, HOME, USERPROFILE: HOME, SKILL_ENV: ISO_RULES };

// 内置的已知位置探测指向真实机器上的缓存（npm-cache 可能有几 GB、几十万文件）。
// 测试里把它们清空，只留测试规则自己的探测，结果不随机器变、也不多花时间。
const NO_PROBE = BUILTIN_RULES.filter((r) => r.probe).map((r) => ({ id: r.id, probe: { win32: [], posix: [] } }));

// ───── 夹具 ─────
const FX = join(TMP, "fx");
// 扫描根之外的数据目录，FX 下有一个指向它的目录链接
const OUT = join(TMP, "outside");
const TREE = JSON.parse(read("fixtures/tree.json"));
const SZ = TREE.files;
const B = (blocks) => blocks * K;
const EXPECTED_BYTES = Object.values(SZ).reduce((a, b) => a + b, 0) * K;
mkdirSync(FX, { recursive: true });
mkdirSync(OUT, { recursive: true });
for (const [rel, blocks] of Object.entries(SZ)) {
  const p = join(FX, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, Buffer.alloc(blocks * K, 1));
}
for (const rel of TREE.readOnly) chmodSync(join(FX, rel), 0o444);
const FX_PATH = (rel) => join(FX, rel);
// 两个目录链接：一个指向扫描根之外（是搬迁），一个指向根内部（不是）。dust 扫描 FX 时都不展开
writeFileSync(join(OUT, "data.bin"), Buffer.alloc(TREE.outsideBlocks * K, 1));
symlinkSync(OUT, FX_PATH("link-out"), IS_WIN ? "junction" : "dir");
symlinkSync(FX_PATH("keepme"), FX_PATH("link-inside"), IS_WIN ? "junction" : "dir");
// 第 4 层还有一个指向扫描根之外的：按盘符扫描时迁走的目录都在深层
mkdirSync(FX_PATH("deep/a/b"), { recursive: true });
symlinkSync(OUT, FX_PATH("deep/a/b/link-deep"), IS_WIN ? "junction" : "dir");

const DUST = resolveDust();

// 把 dust 藏起来，验「没装 dust」的分支：HOME、AppData、ProgramData 指向空目录，PATH 只留系统目录；
// 读注册表 PATH 的那一步由安装器替身 fixtures/fake-installer.mjs 应答成空。本机把 dust 装在哪都不影响结果
const HIDDEN_HOME = join(TMP, "home-hidden");
const FAKE_BIN = join(HIDDEN_HOME, ".local", "bin", IS_WIN ? "dust.exe" : "dust");
const MINIMAL_PATH = IS_WIN ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` : "/usr/bin:/bin";
const HIDDEN = { ...process.env, HOME: HIDDEN_HOME, USERPROFILE: HIDDEN_HOME, LOCALAPPDATA: join(HIDDEN_HOME, "AppData", "Local"), APPDATA: join(HIDDEN_HOME, "AppData", "Roaming"), ProgramData: join(TMP, "ProgramData"), PATH: MINIMAL_PATH, DS_FAKE_LOG: join(TMP, "fake-installer.log") };
delete HIDDEN.DUST_BIN;
delete HIDDEN.SKILL_ENV;
const HOOK = join(SKILL_DIR, "fixtures", "fake-installer.mjs");

console.log("== AC-1 quick-validate ==");
const REPO = findRepoRoot(SKILL_DIR);
const QV = REPO && join(REPO, "skills", "workflow", "parking-skill-creator", "scripts", "quick-validate.mjs");
if (QV && existsSync(QV)) {
  const r = spawnSync(process.execPath, [QV, SKILL_DIR], { encoding: "utf8" });
  check("AC-1 quick-validate PASS", r.status === 0, (r.stdout + r.stderr).trim().split(/\r?\n/).slice(-6).join(" | "));
} else {
  skip("AC-1", "找不到 parking-skill-creator 的 quick-validate.mjs");
}

console.log("== AC-2 路由与引用 ==");
const SKILL = read("SKILL.md");
const routed = [...SKILL.matchAll(/\]\((playbooks\/[^)]+\.md)\)/g)].map((m) => m[1]);
const playbooks = readdirSync(join(SKILL_DIR, "playbooks")).filter((f) => f.endsWith(".md")).map((f) => `playbooks/${f}`);
check("AC-2 路由表引用的 playbook 都存在", routed.length > 0 && routed.every((p) => existsSync(join(SKILL_DIR, p))), routed.join(", "));
check("AC-2 playbooks/ 下每个文件都被路由表引用", playbooks.every((p) => routed.includes(p)), playbooks.filter((p) => !routed.includes(p)).join(", "));
const refs = [...SKILL.matchAll(/\]\((references\/[^)]+\.md)\)/g)].map((m) => m[1]);
check("AC-2 SKILL.md 引用的 references 都存在", refs.length > 0 && refs.every((p) => existsSync(join(SKILL_DIR, p))), refs.join(", "));
const stubPath = join(REPO ?? SKILL_DIR, ".claude", "skills", "disk-space", "SKILL.md");
if (REPO && existsSync(stubPath)) {
  const stub = readFileSync(stubPath, "utf8");
  const fm = (t) => ({ name: /^name:\s*(.+)$/m.exec(t)?.[1], description: /^description:\s*(.+)$/m.exec(t)?.[1] });
  check("AC-2 .claude stub 的 name 与 description 与正文一致", fm(stub).name === fm(SKILL).name && fm(stub).description === fm(SKILL).description);
} else {
  skip("AC-2 .claude stub", "不在本仓布局内或 stub 不存在");
}

console.log("== AC-3 内置规则表合法（直接读规则表的数据检查） ==");
const errs = validateRules(BUILTIN_RULES);
check(`AC-3 ${BUILTIN_RULES.length} 条内置规则全部合法`, errs.length === 0, errs.slice(0, 5).join(" | "));
check("AC-3 每条规则都有 match 或 probe", BUILTIN_RULES.every((r) => r.match || r.probe));
const locs = probeLocations(BUILTIN_RULES);
const notAbsolute = locs.filter((l) => {
  const p = expandEnv(l.path);
  return !p || !isAbsolute(p);
});
check(`AC-3 当前平台的已知位置 ${locs.length} 个都能展开成绝对路径`, locs.length > 0 && notAbsolute.length === 0, notAbsolute.map((l) => `${l.rule.id}:${l.path}`).join(", "));
if (!DUST) {
  skip("AC-5 ~ AC-8", "本机没有 dust；运行 node scripts/ensure-dust.mjs 安装后重跑");
} else {
  console.log(`== AC-5 analyze（dust ${DUST.version}） ==`);
  const a = run("analyze.mjs", [FX, "--no-probe", "--json"], ISO);
  check("AC-5 analyze 退出码 0 且输出 JSON", a.status === 0 && a.json !== null, a.stderr.trim());
  if (a.json) {
    const g = Object.fromEntries(a.json.groups.map((x) => [x.id, x]));
    check("AC-5 node_modules 两个实例合计 35 块，嵌套的不重复", g["node-modules"]?.bytes === B(35) && g["node-modules"]?.count === 2, JSON.stringify(g["node-modules"]));
    check("AC-5 只有带 Cargo.toml 的 target 进 cargo-target", g["cargo-target"]?.bytes === B(30) && g["cargo-target"]?.count === 1);
    check("AC-5 .cache/pip 命中 pip-cache，pip/cache 不命中", g["pip-cache"]?.bytes === B(7) && !Object.keys(g).some((id) => g[id].items.some((it) => /pip[\\/]cache/i.test(it.path))));
    // 目录自身也可能有占用（NTFS 目录索引），所以合计允许比文件长度之和多一点
    check("AC-5 合计与夹具文件长度相差不超过 64 KiB", Math.abs(a.json.totalBytes - EXPECTED_BYTES) <= 64 * 1024, `${a.json.totalBytes} vs ${EXPECTED_BYTES}`);
    const safeExpected = B(35 + 30 + 7 + 2);
    const toolExpected = IS_WIN ? B(11) : 0;
    check("AC-5 分级合计正确（可再生 / 走工具）", a.json.totals.safe === safeExpected && a.json.totals.tool === toolExpected, JSON.stringify(a.json.totals));
    check("AC-5 需确认含下载目录里的安装包", a.json.totals.ask === B(13), JSON.stringify(a.json.totals));
    check("AC-5 行按大小降序", a.json.rows.every((r, i, arr) => i === 0 || arr[i - 1].bytes >= r.bytes));
    check("AC-5 SKILL_ENV 指向的文件被读为规则文件", a.json.localRules.path === ISO_RULES && a.json.localRules.count === 3);
    const d1 = run("analyze.mjs", [FX, "--depth", "1", "--no-probe", "--json", "--show", "500"], ISO);
    check("AC-5 --depth 1 只返回第 1 层", d1.json?.rows.length > 0 && d1.json.rows.every((r) => r.depth === 1));
    const sumTop = d1.json?.rows.reduce((s, r) => s + r.bytes, 0);
    check("AC-5 第 1 层各项之和等于合计", d1.json?.rowsOmitted === 0 && Math.abs(sumTop - d1.json?.totalBytes) <= 64 * 1024, `${sumTop} vs ${d1.json?.totalBytes}（${d1.json?.rows.length} 行）`);
    check("AC-5 默认只给前 25 行，rowsOmitted 说明还少几行", a.json.rows.length === 25 && a.json.rowsOmitted > 0 && a.json.rowsOmitted + a.json.rows.length <= a.json.rowsScanned, `${a.json.rows.length} + ${a.json.rowsOmitted} / ${a.json.rowsScanned}`);
    const human = run("analyze.mjs", [FX, "--no-probe", "--min-size", "1k"], ISO);
    check("AC-5 人读报告含各小节", ["一、空间去向", "二、同类汇总", "合计：可再生"].every((s) => human.stdout.includes(s)));
    check("AC-5 人读报告不列「不动」级容器", !human.stdout.includes("个  不动  "));
    check("AC-5 指向扫描根之外的目录链接被列出并带目标", a.json.links.some((l) => samePath(l.link, FX_PATH("link-out")) && samePath(l.target, OUT)), JSON.stringify(a.json.links));
    check("AC-5 指向扫描根内部的链接不列（不是搬迁）", !a.json.links.some((l) => samePath(l.link, FX_PATH("link-inside"))), JSON.stringify(a.json.links));
    check("AC-5 目录链接在扫描树里不展开", !a.json.rows.some((r) => samePath(r.path, FX_PATH("link-out")) && r.bytes >= B(6)));
    check("AC-5 深层的目录联接也被列出并带目标", a.json.links.some((l) => samePath(l.link, FX_PATH("deep/a/b/link-deep")) && samePath(l.target, OUT)), JSON.stringify(a.json.links));
    const bad = run("analyze.mjs", [join(TMP, "nope")], ISO);
    check("AC-5 路径不存在退出码 2", bad.status === 2, String(bad.status));
  }

  console.log("== AC-4 分级规则（经 analyze 与 clean 的输出验证） ==");
  // classifyPath 吃 dust 给的正斜杠路径（与 analyze 相同）；本机分隔符的路径由 cleanText 内部转换
  const hitRule = (p, platform = process.platform) => classifyPath(p, rulesForPlatform(BUILTIN_RULES, platform), newContext())?.rule.id ?? null;
  // 这几个目录在 AC-5 的整树扫描之后才建，不改上面的合计
  for (const rel of ["guard/inner/a.bin", "guard/node_modules/x.js", "la/Temp/t.bin"]) {
    const p = FX_PATH(rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, Buffer.alloc(K, 1));
  }
  const guardCfg = join(HOME, "guard.json");
  writeFileSync(guardCfg, JSON.stringify({ rules: [...NO_PROBE, { id: "fx-guard", what: "测试", note: "测试", tier: "keep", match: { name: "guard" } }] }));
  const inherit = run("clean.mjs", [FX_PATH("guard/inner"), "--json"], { ...ISO, SKILL_ENV: guardCfg });
  const inheritWhy = inherit.json?.refused?.[0]?.why ?? "";
  check("AC-4 没命中规则的目录从最近的祖先继承「不动」，clean.mjs 因此拒绝", inherit.status === 4 && inheritWhy.includes("fx-guard") && inheritWhy.includes("继承"), (inherit.stdout || inherit.stderr).trim().slice(0, 160));
  const direct = run("analyze.mjs", [FX_PATH("guard"), "--no-probe", "--json"], { ...ISO, SKILL_ENV: guardCfg });
  const directRow = direct.json?.rows.find((r) => samePath(r.path, FX_PATH("guard/node_modules")));
  check("AC-4 直接命中优先于从祖先继承（guard 下的 node_modules 仍是可再生）", ruleId(directRow) === "node-modules" && directRow?.tier === "safe", JSON.stringify(directRow));
  const innerRow = direct.json?.rows.find((r) => samePath(r.path, FX_PATH("guard/inner")));
  check("AC-4 继承「不动」的行照列并标 inherited，下钻靠它找到下一层", innerRow?.tier === "keep" && innerRow?.inherited === true && ruleId(innerRow) === "fx-guard", JSON.stringify(innerRow));
  check("AC-4 盘根的 .pnpm-store 也是 pnpm 包仓（项目在别的盘时 pnpm 另建的）", hitRule("G:/.pnpm-store") === "pnpm-store" && hitRule("/data/.pnpm-store") === "pnpm-store");
  check("AC-4 不在 %LOCALAPPDATA% 下的 npm-cache 也是 npm 缓存（改过 cache 目录的）", hitRule("G:/npm-cache") === "npm-cache" && hitRule("/home/u/npm-cache") === "npm-cache" && hitRule("/home/u/proj/_cacache") === null);
  check("AC-4 项目里的 node_modules 是可再生，全局 npm 前缀下的是程序本体（更保守的分级优先）", hitRule("D:/proj/shop/node_modules") === "node-modules" && hitRule("C:/Users/u/AppData/Roaming/npm/node_modules") === "node-modules-app" && hitRule("/opt/app/resources/app/node_modules") === "node-modules-app");
  if (IS_WIN) check("AC-4 已安装程序目录下的 node_modules 是程序本体", ["C:/Users/u/AppData/Local/Programs/orca/resources/node_modules", "C:/Program Files (x86)/ASUS/ArmouryDevice/View/x/resources/node_modules"].every((p) => hitRule(p) === "node-modules-app"));
  if (IS_WIN) {
    const copilotBase = toPosix(process.env.LOCALAPPDATA || "C:/Users/u/AppData/Local");
    check("AC-4 Copilot CLI 多版本解包目录命中 copilot-cli-pkg（需确认），锁目录仍继承不动", hitRule(`${copilotBase}/copilot/pkg/win32-x64/1.0.80`) === "copilot-cli-pkg" && hitRule(`${copilotBase}/copilot/pkg/win32-x64/.session-operation-locks`) === "win-appdata");
  }
  const recycle = BUILTIN_RULES.find((r) => r.id === "win-recycle-bin");
  check("AC-4 清理方式里的 {drive} 换成该项所在的盘符，多块盘各写一条", cleanText(recycle, [toNative("G:/$RECYCLE.BIN")], "win32") === "Clear-RecycleBin -DriveLetter G -Force" && cleanText(recycle, [toNative("C:/$RECYCLE.BIN"), toNative("G:/$RECYCLE.BIN")], "win32") === "Clear-RecycleBin -DriveLetter C -Force；Clear-RecycleBin -DriveLetter G -Force" && cleanText(BUILTIN_RULES.find((r) => r.id === "node-modules"), [toNative("G:/x/node_modules")]) === "直接删目录");
  // UE 工程产物：在 AC-5 整树扫描之后建，不改上面的合计
  const ue = (rel) => FX_PATH(`ueproj/${rel}`);
  for (const rel of ["Game.uproject", "Plugins/P/P.uplugin", "Intermediate/x.bin", "Plugins/P/Intermediate/x.bin", "DerivedDataCache/x.bin", "Saved/Cooked/x.bin", "Saved/Packages/x.bin", "Saved/StagedBuilds/x.bin", "Saved/VideoCaptures/x.bin"]) {
    mkdirSync(dirname(ue(rel)), { recursive: true });
    writeFileSync(ue(rel), rel.endsWith(".bin") ? Buffer.alloc(K, 1) : "{}");
  }
  mkdirSync(FX_PATH("other/Intermediate"), { recursive: true });
  writeFileSync(FX_PATH("other/Intermediate/x.bin"), Buffer.alloc(K, 1));
  mkdirSync(FX_PATH("srcengine/Engine/Intermediate"), { recursive: true });
  check("AC-4 UE 工程产物：工程 / 插件 / 引擎的 Intermediate、DerivedDataCache、Cooked 可再生，StagedBuilds / Packages / VideoCaptures 需确认，没有 .uproject 也不在 Engine 下的 Intermediate 不命中",
    hitRule(toPosix(ue("Intermediate"))) === "ue-intermediate" && hitRule(toPosix(ue("Plugins/P/Intermediate"))) === "ue-intermediate" && hitRule(toPosix(FX_PATH("srcengine/Engine/Intermediate"))) === "ue-intermediate" && hitRule(toPosix(ue("DerivedDataCache"))) === "ue-ddc" && hitRule(toPosix(ue("Saved/Cooked"))) === "ue-saved-cooked" && hitRule(toPosix(ue("Saved/Packages"))) === "ue-saved-staged" && hitRule(toPosix(ue("Saved/StagedBuilds"))) === "ue-saved-staged" && hitRule(toPosix(ue("Saved/VideoCaptures"))) === "ue-saved-media" && hitRule(toPosix(FX_PATH("other/Intermediate"))) !== "ue-intermediate");
  if (IS_WIN) {
    // 扫描根本身不进行，所以扫它的上级
    const la = run("analyze.mjs", [FX_PATH("la"), "--no-probe", "--json"], { ...ISO, SKILL_ENV: guardCfg, LOCALAPPDATA: FX_PATH("la") });
    const laRow = la.json?.rows.find((r) => samePath(r.path, FX_PATH("la/Temp")));
    check("AC-4 %LOCALAPPDATA%/Temp 命中「可再生」", ruleId(laRow) === "win-temp-user" && laRow?.tier === "safe", JSON.stringify(laRow));
  }

  console.log("== AC-6 本机规则解析链 ==");
  const cfgDir = join(HOME, "cfg");
  mkdirSync(cfgDir, { recursive: true });
  const localRules = {
    rules: [
      ...NO_PROBE,
      { id: "fx-probe", what: "测试探针", tier: "safe", note: "测试用", match: { name: "keepme" }, probe: { win32: [FX_PATH("keepme"), FX_PATH("link-out")], posix: [toPosix(FX_PATH("keepme")), toPosix(FX_PATH("link-out"))] } },
      { id: "node-modules", tier: "ask", note: "本机把依赖目录改成需确认" },
    ],
  };
  const asFile = join(HOME, "rules.json");
  writeFileSync(asFile, JSON.stringify(localRules));
  const f1 = run("analyze.mjs", [FX_PATH("proj"), "--json"], { ...ISO, SKILL_ENV: asFile });
  check("AC-6 SKILL_ENV 指向文件：读到全部本机规则（2 条测试规则 + 清空探测的覆盖）", f1.json?.localRules.count === localRules.rules.length && f1.json.localRules.path === asFile, f1.stderr.trim());
  check("AC-6 内置的已知位置探测被本机规则清空，只剩测试探针", f1.json?.probes.length === 2 && f1.json.probes.every((p) => p.rule === "fx-probe"), JSON.stringify(f1.json?.probes.map((p) => p.rule)));
  check("AC-6 链接形式的已知位置带着目标", f1.json?.probes.some((p) => p.link !== null && samePath(p.link, OUT)), JSON.stringify(f1.json?.probes.map((p) => p.link)));
  const fxAll = run("analyze.mjs", [FX, "--json"], { ...ISO, SKILL_ENV: asFile });
  check("AC-6 扫描根之下的普通位置不重复探测，链接位置照样探测", fxAll.json?.probes.length === 1 && fxAll.json.probes[0].link !== null, JSON.stringify(fxAll.json?.probes.map((p) => [p.path, p.link])));
  check("AC-6 本机同 id 覆盖内置分级（node_modules 变需确认）", f1.json?.groups.find((g) => g.id === "node-modules")?.tier === "ask" && f1.json.totals.ask === B(15));
  check("AC-6 本机规则的已知位置被探测并计入合计（cargo-target 30 + keepme 3 + 链接 6）", f1.json?.probes.some((p) => p.rule === "fx-probe" && p.bytes === B(3)) && f1.json.totals.safe === B(39), JSON.stringify(f1.json?.totals));
  writeFileSync(join(cfgDir, "disk-space.json"), JSON.stringify({ rules: [...NO_PROBE, localRules.rules.at(-1)] }));
  const f2 = run("analyze.mjs", [FX_PATH("proj"), "--no-probe", "--json"], { ...ISO, SKILL_ENV: cfgDir });
  check("AC-6 SKILL_ENV 指向目录：读 <目录>/disk-space.json", f2.json?.localRules.count === NO_PROBE.length + 1 && f2.json.localRules.path === join(cfgDir, "disk-space.json"));
  mkdirSync(join(HOME, "cfg"), { recursive: true });
  writeFileSync(join(HOME, "cfg", "tilde.json"), JSON.stringify({ rules: [localRules.rules.at(-1)] }));
  const fTilde = run("analyze.mjs", [FX_PATH("proj"), "--no-probe", "--json"], { ...ISO, SKILL_ENV: "~/cfg/tilde.json" });
  check("AC-6 $SKILL_ENV 支持 ~ 开头", fTilde.json?.localRules.path === join(HOME, "cfg", "tilde.json"), fTilde.json?.localRules.path);
  writeFileSync(asFile, "{ not json");
  const f3 = run("analyze.mjs", [FX_PATH("proj"), "--no-probe", "--json"], { ...ISO, SKILL_ENV: asFile });
  check("AC-6 规则文件不是合法 JSON：警告且不崩溃", f3.status === 0 && f3.json?.warnings.some((w) => w.includes("不是合法 JSON")) && f3.json.groups.find((g) => g.id === "node-modules")?.tier === "safe");
  writeFileSync(asFile, JSON.stringify({ rules: [{ id: "Bad Id", tier: "nope" }] }));
  const f4 = run("analyze.mjs", [FX_PATH("proj"), "--no-probe", "--json"], { ...ISO, SKILL_ENV: asFile });
  check("AC-6 规则字段不合法：整份忽略并警告，内置规则照常生效", f4.status === 0 && f4.json?.warnings.some((w) => w.includes("不合法")) && f4.json.localRules.count === 0 && f4.json.groups.find((g) => g.id === "node-modules")?.tier === "safe");
  writeFileSync(asFile, JSON.stringify({ rules: ["not-an-object"] }));
  const f5 = run("analyze.mjs", [FX_PATH("proj"), "--no-probe", "--json"], { ...ISO, SKILL_ENV: asFile });
  check("AC-6 规则条目不是对象：整份忽略并警告", f5.status === 0 && f5.json?.warnings.some((w) => w.includes("不是对象")));
  // 会匹配一切的 match 写法必须被拒绝：否则它会盖掉从祖先继承的「不动」
  // 空字符串会匹配一切（盘根的名字就是空串），空数组字段等于没写约束，同样要拒
  for (const [label, match] of [["字符串", "Cache"], ["空对象", {}], ["数字", 5], ["布尔", true], ["空数组", []], ["不认识的字段", { undr: "C:/" }], ["空字符串", { ancestor: "" }], ["空白字符串", { parent: "  " }], ["空数组字段", { name: [] }], ["空数组的 under", { under: [] }]]) {
    writeFileSync(asFile, JSON.stringify({ rules: [{ id: "fx-all", what: "测试", note: "测试", tier: "safe", match }] }));
    const badMatch = run("analyze.mjs", [FX_PATH("guard"), "--no-probe", "--json"], { ...ISO, SKILL_ENV: asFile });
    check(`AC-6 match 是${label}的规则被拒绝：整份忽略并警告`, badMatch.status === 0 && badMatch.json?.warnings.some((w) => w.includes("不合法")) && badMatch.json.localRules.count === 0, JSON.stringify(badMatch.json?.warnings));
  }
  writeFileSync(asFile, JSON.stringify({ rules: [{ id: "fx-all", what: "测试", note: "测试", tier: "safe", match: { name: "inner" } }] }));
  const okMatch = run("analyze.mjs", [FX_PATH("guard"), "--no-probe", "--json"], { ...ISO, SKILL_ENV: asFile });
  const okRow = okMatch.json?.rows.find((r) => samePath(r.path, FX_PATH("guard/inner")));
  check("AC-6 match 写成对象时照常生效", okMatch.json?.warnings.length === 0 && okMatch.json.localRules.count === 1 && ruleId(okRow) === "fx-all", `${JSON.stringify(okMatch.json?.warnings)} ${JSON.stringify(okRow)}`);
  // 已知位置只量所扫的盘上的：别的盘上的位置列进 probesSkippedOffDrive，不去量
  const otherRoot = IS_WIN ? "ZYXWVUTSRQPONMLKJIHGFED".split("").map((l) => `${l}:\\`).find((p) => existsSync(p) && p.slice(0, 2).toUpperCase() !== toPosix(FX).slice(0, 2).toUpperCase()) : null;
  if (IS_WIN && !otherRoot) skip("AC-5 别的盘上的已知位置不量", "本机只有一个盘");
  else {
    const farCfg = join(HOME, "far-probe.json");
    writeFileSync(farCfg, JSON.stringify({ rules: [...NO_PROBE, { id: "fx-far", what: "测试", note: "测试", tier: "safe", probe: { win32: [join(otherRoot ?? "C:", "Windows")], posix: ["/tmp/__disk-space-no-such-dir__"] } }] }));
    const far = run("analyze.mjs", [FX_PATH("proj"), "--json"], { ...ISO, SKILL_ENV: farCfg });
    check(IS_WIN ? "AC-5 不在所扫的盘上的已知位置不量，列进 probesSkippedOffDrive" : "AC-5 不存在的已知位置不量", IS_WIN ? far.json?.probesSkippedOffDrive.length === 1 && far.json.probes.length === 0 && far.json.warnings.length === 0 : far.json?.probesSkippedOffDrive.length === 0 && far.json.probes.length === 0, JSON.stringify({ skipped: far.json?.probesSkippedOffDrive, probes: far.json?.probes, warnings: far.json?.warnings }));
  }
  const nest = run("measure.mjs", [FX_PATH("proj"), FX_PATH("proj/target"), "--json"], ISO);
  const nestRows = Object.fromEntries((nest.json?.rows ?? []).map((r) => [toPosix(r.path), r]));
  check("AC-6 measure 的路径互相包含时也能各自量出", nestRows[toPosix(FX_PATH("proj"))]?.apparentBytes === B(46) && nestRows[toPosix(FX_PATH("proj/target"))]?.apparentBytes === B(30), JSON.stringify(nest.json?.rows));

  console.log("== AC-7 measure ==");
  const m = run("measure.mjs", [FX_PATH("proj"), FX_PATH("keepme"), "--cold", "0", "--json"], ISO);
  const mrows = Object.fromEntries((m.json?.rows ?? []).map((r) => [toPosix(r.path), r]));
  check("AC-7 文件长度合计等于夹具字节数", mrows[toPosix(FX_PATH("proj"))]?.apparentBytes === B(46) && mrows[toPosix(FX_PATH("keepme"))]?.apparentBytes === B(3), JSON.stringify(m.json?.rows));
  check("AC-7 文件数正确", mrows[toPosix(FX_PATH("proj"))]?.files === 4 && mrows[toPosix(FX_PATH("keepme"))]?.files === 1);
  writeFileSync(join(TMP, "zero.bin"), "");
  const zero = run("measure.mjs", [join(TMP, "zero.bin"), "--json"], ISO);
  check("AC-7 0 字节的文件也计 1 个文件", zero.json?.rows?.[0]?.files === 1 && zero.json?.rows?.[0]?.apparentBytes === 0, JSON.stringify(zero.json?.rows?.[0]));
  // 同名且多层父目录同名的路径（类似跨盘对等目录 C:\Users\u\go 与 E:\Users\u\go）：dust 会追加多个 (父目录) 后缀
  for (const [sub, blocks] of [["dup-a/u/same/a.bin", 2], ["dup-b/u/same/b.bin", 3]]) {
    mkdirSync(dirname(join(TMP, sub)), { recursive: true });
    writeFileSync(join(TMP, sub), Buffer.alloc(blocks * K, 1));
  }
  const dup = run("measure.mjs", [join(TMP, "dup-a/u/same"), join(TMP, "dup-b/u/same"), "--json"], ISO);
  const dupRows = Object.fromEntries((dup.json?.rows ?? []).map((r) => [toPosix(r.path), r]));
  check("AC-7 同名且多层父目录同名的路径也能各自量出", dupRows[toPosix(join(TMP, "dup-a/u/same"))]?.files === 1 && dupRows[toPosix(join(TMP, "dup-b/u/same"))]?.files === 1 && dupRows[toPosix(join(TMP, "dup-a/u/same"))]?.apparentBytes === B(2) && dupRows[toPosix(join(TMP, "dup-b/u/same"))]?.apparentBytes === B(3), JSON.stringify(dup.json?.rows));
  check("AC-7 新建文件没有旧于 0 天的字节", mrows[toPosix(FX_PATH("proj"))]?.oldBytes === 0 && mrows[toPosix(FX_PATH("proj"))]?.oldPct === 0);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  check("AC-7 最新修改是今天", mrows[toPosix(FX_PATH("proj"))]?.latestDate?.startsWith(today) === true, mrows[toPosix(FX_PATH("proj"))]?.latestDate);
  const mHuman = run("measure.mjs", [FX_PATH("proj"), "--cold", "0"], ISO);
  check("AC-7 人读表头含旧于列", mHuman.stdout.includes("旧于 0 天"));
  const fake = run("measure.mjs", [FX_PATH("proj"), "--json", "--dust", process.execPath], ISO);
  check("AC-7 --dust 指到不是 dust 的程序：量不到就给空值，不崩溃", fake.status === 0 && fake.json?.rows?.[0]?.diskBytes === null, (fake.stderr || fake.stdout).trim());

  console.log("== AC-8 clean 的护栏与执行 ==");
  const dry = run("clean.mjs", [FX_PATH("proj/node_modules"), FX_PATH("ro")], ISO);
  check("AC-8 不加 --yes 只预览，文件还在", dry.status === 0 && existsSync(FX_PATH("proj/node_modules/a/index.js")) && dry.stdout.includes("预览"));
  const dryJson = run("clean.mjs", [FX_PATH("proj/node_modules"), FX_PATH("ro"), "--json"], ISO);
  check("AC-8 预览时 --json 给出将删什么", dryJson.json?.preview === true && dryJson.json?.planned?.length === 2 && dryJson.json.planned[0].bytes === B(15) && dryJson.json.planned[0].rule === "node-modules" && dryJson.json.estimatedBytes === B(19) && dryJson.json.deleted.length === 0, dryJson.stdout.slice(0, 300));
  const driveRoot = IS_WIN ? dirname(FX).slice(0, 3) : "/";
  const refuse = run("clean.mjs", [driveRoot, FX_PATH("proj/node_modules"), "--json"], ISO);
  check("AC-8 盘根被拒绝：整体不删、退出码 4", refuse.status === 4 && refuse.json?.refused?.[0]?.why === "盘根" && refuse.json.deleted.length === 0 && existsSync(FX_PATH("proj/node_modules/a/index.js")), refuse.stdout.trim());
  for (const form of IS_WIN ? ["C:\\", "C:/", "\\\\?\\C:", "\\\\?\\C:\\", "\\\\server\\share", "\\\\server\\share\\", "/"] : ["/"]) {
    const r = run("clean.mjs", [form, "--json"], ISO);
    check(`AC-8 盘根写法 ${form} 被拒绝`, r.status === 4 && r.json?.refused?.[0]?.why === "盘根", (r.stdout || r.stderr).trim().slice(0, 160));
  }
  // 不是盘根的写法不能按盘根拒绝（它们各自走到「不存在」「UNC」或预览）
  const notRoot = (IS_WIN ? ["C:\\x", "C:\\x\\", "\\\\server\\share\\x", "C", "\\\\?\\C:\\x"] : ["x", "/x"]).every((form) => run("clean.mjs", [form, "--json"], ISO).json?.refused?.[0]?.why !== "盘根");
  check("AC-8 不是盘根的写法不按盘根拒绝", notRoot);
  const keepCfg = join(HOME, "keep.json");
  writeFileSync(keepCfg, JSON.stringify({ rules: [{ id: "fx-keep", what: "测试", tier: "keep", note: "测试", match: { name: "keepme" } }] }));
  const refuseKeep = run("clean.mjs", [FX_PATH("keepme")], { ...ISO, SKILL_ENV: keepCfg });
  check("AC-8 「不动」级路径被拒绝", refuseKeep.status === 4 && existsSync(FX_PATH("keepme/important.bin")) && refuseKeep.stdout.includes("不动"));
  const homeRefuse = run("clean.mjs", [HOME], ISO);
  check("AC-8 用户主目录被拒绝", homeRefuse.status === 4 && existsSync(HOME));
  const linkRefuse = run("clean.mjs", [FX_PATH("link-out")], ISO);
  check("AC-8 目录链接被拒绝并说明目标，目标数据还在", linkRefuse.status === 4 && linkRefuse.stdout.includes("链接") && existsSync(join(OUT, "data.bin")) && existsSync(FX_PATH("link-out")));
  mkdirSync(FX_PATH("tooldir"), { recursive: true });
  writeFileSync(FX_PATH("tooldir/t.bin"), Buffer.alloc(2 * K, 1));
  const toolRefuse = run("clean.mjs", [FX_PATH("tooldir")], ISO);
  check("AC-8 「走工具」级路径被拒绝（手删会坏状态）", toolRefuse.status === 4 && toolRefuse.stdout.includes("走工具") && existsSync(FX_PATH("tooldir/t.bin")), toolRefuse.stdout.trim());
  // 规则文件坏掉时，写在本机规则里的「不动」全部失效；删除脚本必须停下，不能按内置规则照常放行
  const brokenCfg = join(HOME, "broken-rules.json");
  writeFileSync(brokenCfg, '{ "rules": [{ "id": "fx-keep", "tier": "keep", "match": { "name": "keepme" } ');
  const broken = run("clean.mjs", [FX_PATH("keepme")], { ...ISO, SKILL_ENV: brokenCfg });
  check("AC-8 本机规则文件不是合法 JSON：整体拒绝，退出码 4，说明原因", broken.status === 4 && (broken.stdout + broken.stderr).includes("本机规则文件") && existsSync(FX_PATH("keepme/important.bin")), (broken.stdout + broken.stderr).trim().slice(0, 200));
  const brokenJson = run("clean.mjs", [FX_PATH("keepme"), "--json"], { ...ISO, SKILL_ENV: brokenCfg });
  check("AC-8 规则文件坏掉时 --json 也带着原因，什么都没删", brokenJson.status === 4 && brokenJson.json?.ruleWarnings?.length > 0 && brokenJson.json.deleted.length === 0, brokenJson.stdout.slice(0, 200));
  writeFileSync(brokenCfg, JSON.stringify({ rules: [{ id: "fx-keep", what: "测试", note: "测试", tier: "Keep", match: { name: "keepme" } }] }));
  const badTier = run("clean.mjs", [FX_PATH("keepme")], { ...ISO, SKILL_ENV: brokenCfg });
  check("AC-8 规则字段写错：整体拒绝", badTier.status === 4 && (badTier.stdout + badTier.stderr).includes("本机规则文件") && existsSync(FX_PATH("keepme/important.bin")), (badTier.stdout + badTier.stderr).trim().slice(0, 200));
  if (IS_WIN) {
    // subst 出来的盘符是另一条路径上的别名：规则只认规范名，别名绕不过
    const letter = "ZYXWVUTSRQPONMLKJ".split("").find((l) => !existsSync(`${l}:\\`));
    const SUBST = `${letter}:`;
    const substExe = join(process.env.SystemRoot, "System32", "subst.exe");
    if (!letter) skip("AC-8 subst 盘别名", "没有空闲盘符");
    else if (spawnSync(substExe, [SUBST, FX]).status !== 0) skip("AC-8 subst 盘别名", "本机建不了 subst 盘");
    else {
      undo.push(() => spawnSync(substExe, [SUBST, "/D"]));
      const byName = run("clean.mjs", [`${SUBST}\\keepme`], ISO);
      check("AC-8 subst 盘上的别名：按名字命中的规则照样拒绝", byName.status === 4 && byName.stdout.includes("fx-keep") && existsSync(FX_PATH("keepme/important.bin")), byName.stdout.trim());
      // 规则按真实路径的前缀写时，别名写法对不上，要靠真实路径复核来拦。按名字命中的 fx-keep 要拿掉，否则第一步就拦下了
      const underCfg = join(HOME, "under-rules.json");
      const isoRules = JSON.parse(read("fixtures/rules-iso.json")).rules.filter((r) => r.id !== "fx-keep");
      writeFileSync(underCfg, JSON.stringify({ rules: [...isoRules, { id: "fx-under", what: "测试", note: "测试", tier: "keep", match: { name: "keepme", under: toPosix(FX) } }] }));
      const byReal = run("clean.mjs", [`${SUBST}\\keepme`], { ...ISO, SKILL_ENV: underCfg });
      check("AC-8 subst 盘上的别名：按真实路径复核后拒绝，报出实际指向", byReal.status === 4 && byReal.stdout.includes("fx-under") && byReal.stdout.includes("实际指向") && existsSync(FX_PATH("keepme/important.bin")), byReal.stdout.trim());
      spawnSync(substExe, [SUBST, "/D"]);
    }
  }
  // 相对目标的符号链接：analyze 报出的目标要是绝对路径（本机建不了符号链接就跳过）
  let hasRelLink = true;
  try {
    symlinkSync(join("..", "outside-rel"), FX_PATH("rel-link"), "file");
  } catch {
    hasRelLink = false;
    skip("AC-8 相对目标的符号链接", "本机建不了符号链接");
  }
  if (hasRelLink) {
    const relRun = run("analyze.mjs", [FX, "--no-probe", "--json"], ISO);
    const relLink = relRun.json?.links.find((l) => samePath(l.link, FX_PATH("rel-link")));
    check("AC-8 相对目标的符号链接读回绝对路径", relLink && samePath(relLink.target, join(TMP, "outside-rel")), JSON.stringify(relLink));
  }
  // 拒绝用例一律不加 --yes：护栏万一失效，也只走到预览
  if (IS_WIN) {
    // 同一目录的别名写法。规则只认规范名，别名不能绕过拒绝
    const aliasKeep = run("clean.mjs", [`\\\\?\\${FX_PATH("keepme")}`], ISO);
    check("AC-8 \\\\?\\ 前缀的「不动」级别名被拒绝，数据还在", aliasKeep.status === 4 && existsSync(FX_PATH("keepme/important.bin")), aliasKeep.stdout.trim());
    if (existsSync("C:\\PROGRA~1")) {
      const aliasShort = run("clean.mjs", ["C:\\PROGRA~1"], ISO);
      check("AC-8 8.3 短名别名被拒绝，报出实际指向", aliasShort.status === 4 && aliasShort.stdout.includes("实际指向 C:\\Program Files"), aliasShort.stdout.trim());
    } else skip("AC-8 8.3 短名别名", "本机 C 盘没有 8.3 短名");
    const aliasUnc = run("clean.mjs", ["\\\\localhost\\c$\\Windows"], ISO);
    check("AC-8 UNC 写法被拒绝", aliasUnc.status === 4 && aliasUnc.stdout.includes("UNC"), aliasUnc.stdout.trim());
  }
  const del = run("clean.mjs", [FX_PATH("proj/node_modules"), FX_PATH("ro"), FX_PATH("not-there"), "--yes", "--json"], ISO);
  check("AC-8 --yes 删除两个目录（含只读文件），不存在的跳过", del.status === 0 && !existsSync(FX_PATH("proj/node_modules")) && !existsSync(FX_PATH("ro")) && del.json?.deleted.length === 2 && del.json.skippedMissing.length === 1, JSON.stringify(del.json));
  check("AC-8 删除前的估算等于两项大小之和（node_modules 15 + ro 4）", del.json?.estimatedBytes === B(19), String(del.json?.estimatedBytes));
  check("AC-8 删除后量一次剩余空间", Number.isInteger(del.json?.freedBytes));
  const again = run("clean.mjs", [FX_PATH("proj/node_modules"), "--yes", "--json"], ISO);
  check("AC-8 重跑幂等：已删的跳过，退出码 0", again.status === 0 && again.json?.deleted.length === 0);
  mkdirSync(FX_PATH("dup/x"), { recursive: true });
  writeFileSync(FX_PATH("dup/a.bin"), Buffer.alloc(2 * K, 1));
  writeFileSync(FX_PATH("dup/x/b.bin"), Buffer.alloc(3 * K, 1));
  const nest1 = run("clean.mjs", [FX_PATH("dup/x"), FX_PATH("dup"), "--yes", "--json"], ISO);
  check("AC-8 清单里的下级随上级一起删，不重复计", nest1.status === 0 && nest1.json?.deleted.length === 1 && nest1.json.skippedNested.length === 1 && nest1.json.estimatedBytes === B(5) && !existsSync(FX_PATH("dup")), JSON.stringify(nest1.json));
  mkdirSync(FX_PATH("dup2/x"), { recursive: true });
  writeFileSync(FX_PATH("dup2/x/b.bin"), Buffer.alloc(3 * K, 1));
  const nest2 = run("clean.mjs", [FX_PATH("dup2"), FX_PATH("dup2/x"), "--yes", "--json"], ISO);
  check("AC-8 上级排在前面时，下级同样不重复计", nest2.status === 0 && nest2.json?.deleted.length === 1 && nest2.json.skippedNested.length === 1 && !existsSync(FX_PATH("dup2")), JSON.stringify(nest2.json));
}

console.log("== AC-9 drives ==");
const dv = run("drives.mjs", ["--json"]);
check("AC-9 输出卷数组，字段齐全", Array.isArray(dv.json) && dv.json.length > 0 && dv.json.every((v) => v.id && Number.isFinite(v.sizeBytes) && Number.isFinite(v.freeBytes) && ["ok", "warn", "critical"].includes(v.status)), dv.stderr.trim());
const dvAllHot = run("drives.mjs", ["--json", "--warn", "0", "--critical", "0"]);
check("AC-9 阈值 0 时全部告急", dvAllHot.json?.every((v) => v.status === "critical"));
const dvAllOk = run("drives.mjs", ["--json", "--warn", "100", "--critical", "100"]);
check("AC-9 阈值 100 时全部正常", dvAllOk.json?.every((v) => v.status === "ok"));
const dvBad = run("drives.mjs", ["--warn", "abc"]);
check("AC-9 非法阈值退出码 2", dvBad.status === 2);
if (IS_WIN) {
  const dvMinPath = run("drives.mjs", ["--json"], { ...process.env, PATH: MINIMAL_PATH });
  check("AC-9 PATH 上没有 PowerShell 目录时仍能列出卷", Array.isArray(dvMinPath.json) && dvMinPath.json.length > 0, dvMinPath.stderr.trim());
}

console.log("== AC-10 ensure-dust 检测 ==");
if (DUST) {
  const e = run("ensure-dust.mjs", ["--check", "--json"]);
  check("AC-10 --check 报告 found 与版本号", e.status === 0 && e.json?.found === true && /^\d+\.\d+\.\d+$/.test(e.json.version), e.stdout.trim());
  check("AC-10 给出可执行的绝对路径", existsSync(e.json.path), e.json?.path);
  const viaEnv = run("ensure-dust.mjs", ["--check", "--json"], { ...process.env, DUST_BIN: DUST.bin });
  check("AC-10 $DUST_BIN 优先", viaEnv.json?.source === "DUST_BIN" && viaEnv.json.found === true);
  // 当前目录里放一个假的 dust（其实是 node，--version 也能过版本号的格式）：按名字启动、先搜当前目录的写法会选中它
  const planted = join(TMP, IS_WIN ? "dust.exe" : "dust");
  copyFileSync(process.execPath, planted);
  const noGuardVar = { ...process.env };
  delete noGuardVar.NoDefaultCurrentDirectoryInExePath;
  const nearFake = run("ensure-dust.mjs", ["--check", "--json"], noGuardVar);
  // 断言不拿 DUST.bin 当期望值：解析逻辑一旦退化成按名字启动，它自己也会跟着变
  const nearPath = nearFake.json?.path ?? "";
  check("AC-10 当前目录里有假的 dust 时仍选真的那个", nearFake.json?.found === true && isAbsolute(nearPath) && !isUnder(TMP, nearPath) && nearFake.json?.version === DUST.version, `${nearPath}（版本 ${nearFake.json?.version}）vs ${DUST.bin}（版本 ${DUST.version}）`);
  rmSync(planted, { force: true });
  // PATH 上拿掉 dust 后仍要找到：走常见安装目录。把 dust 复制到隔离 HOME 的 ~/.local/bin，不依赖本机把它装在哪
  const fakeBin = join(HOME, ".local", "bin", IS_WIN ? "dust.exe" : "dust");
  mkdirSync(dirname(fakeBin), { recursive: true });
  copyFileSync(DUST.bin, fakeBin);
  const offPath = run("ensure-dust.mjs", ["--check", "--json"], { ...ISO, PATH: MINIMAL_PATH, DUST_BIN: join(TMP, "no-dust") });
  check("AC-10 PATH 上没有 dust 时仍能从安装目录找到", offPath.json?.found === true && samePath(offPath.json?.path, fakeBin), offPath.stdout.trim());
  const badMethod = run("ensure-dust.mjs", ["--method", "nope"]);
  check("AC-10 未知安装方式退出码 2", badMethod.status === 2);
} else {
  skip("AC-10", "本机没有 dust");
}

console.log("== AC-11 自动安装（用安装器替身，真安装器不跑） ==");
if (DUST) {
  const PM = IS_WIN ? "winget" : process.platform === "darwin" ? "brew" : "apt-get";
  // 第二种也可用：安装器失败时会轮到它，超时时不该轮到它
  const PM2 = IS_WIN ? "choco" : process.platform === "darwin" ? "cargo" : "dnf";
  const LOG = HIDDEN.DS_FAKE_LOG;
  // 上一次「装上」的 dust 先拿掉，否则这一次一上来就找到了，验不到「没装」
  const hidden = (mode) => {
    rmSync(FAKE_BIN, { force: true });
    rmSync(LOG, { force: true });
    return { ...HIDDEN, DS_FAKE_PM: PM, DS_FAKE_PM2: PM2, DS_FAKE_MODE: mode, DS_FAKE_SRC: DUST.bin, DS_FAKE_BIN: FAKE_BIN };
  };
  const calls = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").split(/\r?\n/).filter(Boolean) : []);
  const installs = () => calls().filter((l) => / install/.test(l));
  const ok = run("ensure-dust.mjs", ["--json"], hidden("ok"), HOOK);
  check("AC-11 没装时经包管理器装上，并验证到版本号", ok.status === 0 && ok.json?.installed === true && ok.json?.method === PM && ok.json?.version === DUST.version && samePath(ok.json?.path, FAKE_BIN), ok.stdout.trim());
  check("AC-11 只运行了被测的那一个安装器", installs().length === 1 && installs()[0].startsWith(`${PM} install`), calls().join(" | "));
  const failed = run("ensure-dust.mjs", ["--json"], hidden("fail"), HOOK);
  check("AC-11 安装器失败：退出码 1，不报告已安装，给出手动命令", failed.status === 1 && failed.json?.installed === false && /install/.test(failed.json?.hint ?? ""), failed.stdout.trim().slice(0, 300));
  check("AC-11 第一种失败后换下一种：两种安装方式与各自的退出码都记进 attempts", failed.json?.attempts?.length === 2 && failed.json.attempts.every((a, i) => a.method === [PM, PM2][i] && a.status === 1) && installs().length === 2, JSON.stringify(failed.json?.attempts));
  const noop = run("ensure-dust.mjs", ["--json"], hidden("noop"), HOOK);
  check("AC-11 安装器说成功却找不到 dust：不报告已安装", noop.status === 1 && noop.json?.installed === false, noop.stdout.trim().slice(0, 300));
  const slow = run("ensure-dust.mjs", ["--json"], hidden("timeout"), HOOK);
  check("AC-11 安装超时：不再运行第二种安装器，提示安装器可能还在运行", slow.status === 1 && installs().length === 1 && installs()[0].startsWith(`${PM} install`) && /超时/.test(slow.json?.hint ?? ""), `${calls().join(" | ")} || ${slow.json?.hint}`);
  const plan = run("ensure-dust.mjs", ["--dry-run", "--json"], hidden("ok"), HOOK);
  check("AC-11 --dry-run 只出计划：不运行安装器，退出码 3", plan.status === 3 && /将运行/.test(plan.json?.hint ?? "") && installs().length === 0, `${plan.json?.hint} || ${calls().join(" | ")}`);
  const off = run("ensure-dust.mjs", ["--method", IS_WIN ? "brew" : "winget", "--json"], hidden("ok"), HOOK);
  check("AC-11 --method 指到本平台不支持的方式：退出码 2，说明原因", off.status === 2 && /本平台/.test(off.json?.hint ?? ""), off.stdout.trim().slice(0, 200));
} else {
  skip("AC-11", "本机没有 dust，「装上并验证版本」没有可对照的真 dust");
}

console.log("== AC-12 没装 dust 时（把 dust 藏起来实测） ==");
rmSync(FAKE_BIN, { force: true });
for (const script of ["analyze.mjs", "measure.mjs", "clean.mjs"]) {
  const r = run(script, [FX_PATH("proj")], HIDDEN, HOOK);
  check(`AC-12 没装 dust：${script} 退出码 3 并提示运行 ensure-dust`, r.status === 3 && /ensure-dust/.test(r.stdout + r.stderr), (r.stdout + r.stderr).trim().slice(0, 160));
}
const absent = run("ensure-dust.mjs", ["--check", "--json"], HIDDEN, HOOK);
check("AC-12 没装 dust：ensure-dust --check 退出码 3，给出手动安装命令", absent.status === 3 && absent.json?.found === false && /install/.test(absent.json?.hint ?? ""), (absent.stdout || absent.stderr).trim().slice(0, 160));
const dryAbsent = run("ensure-dust.mjs", ["--dry-run", "--json"], HIDDEN, HOOK);
check("AC-12 没装 dust：没有可用的安装器时 --dry-run 不安装，退出码 3 并给出手动命令", dryAbsent.status === 3 && dryAbsent.json?.installed === false && /install/.test(dryAbsent.json?.hint ?? ""), (dryAbsent.stdout || dryAbsent.stderr).trim().slice(0, 200));

console.log("== AC-14 迁移步骤（Windows；命令取自 migrate-knowledge.md，原样填路径） ==");
if (!IS_WIN || !DUST) {
  skip("AC-14", IS_WIN ? "本机没有 dust" : "只在 Windows 上验 robocopy 与目录联接");
} else {
  const KM = read("references/migrate-knowledge.md");
  const robocopyLine = /^robocopy "<源>" "<目标>" \/E .*$/m.exec(KM)?.[0];
  const mklinkCmd = /`(cmd \/c mklink \/J "<原路径>" "<新位置>")`/.exec(KM)?.[1];
  check("AC-14 知识文档里有 robocopy 与 mklink 两条命令", Boolean(robocopyLine && mklinkCmd));
  if (robocopyLine && mklinkCmd) {
    const MIG = join(TMP, "mig");
    const SRC = join(MIG, "src");
    const DST = join(MIG, "dst");
    const OLD = `${SRC}.old`;
    mkdirSync(SRC, { recursive: true });
    for (const [rel, blocks] of [["a.bin", 5], ["sub/b.bin", 7], ["中文目录/c.bin", 3], ["ro.bin", 2]]) {
      mkdirSync(dirname(join(SRC, rel)), { recursive: true });
      writeFileSync(join(SRC, rel), Buffer.alloc(blocks * K, 1));
    }
    chmodSync(join(SRC, "ro.bin"), 0o444);
    mkdirSync(join(SRC, "empty"));
    // 源目录里放一个目录联接：/XJ 不该把它指向的数据复制一份
    symlinkSync(OUT, join(SRC, "link"), "junction");
    const sys = (name) => join(process.env.SystemRoot, "System32", name);
    const inShell = (line) => spawnSync(line, { shell: true, encoding: "utf8", cwd: TMP });
    const copy = inShell(robocopyLine.replace(/^robocopy /, `"${sys("robocopy.exe")}" `).replace("<源>", SRC).replace("<目标>", DST).replace("<日志文件>", join(MIG, "robocopy.log")));
    check("AC-14 robocopy 成功（退出码小于 8）", copy.status !== null && copy.status < 8, `退出码 ${copy.status}；日志：${existsSync(join(MIG, "robocopy.log")) ? readFileSync(join(MIG, "robocopy.log"), "utf8").trim().split(/\r?\n/).slice(-6).join(" | ").slice(0, 400) : "无"}`);
    const cmp = run("measure.mjs", [SRC, DST, "--json"], ISO);
    const byPath = Object.fromEntries((cmp.json?.rows ?? []).map((r) => [toPosix(r.path), r]));
    check("AC-14 校验：源与目标的文件长度合计、文件数相等（17 块、4 个文件）", byPath[toPosix(SRC)]?.apparentBytes === B(17) && byPath[toPosix(DST)]?.apparentBytes === B(17) && byPath[toPosix(SRC)]?.files === 4 && byPath[toPosix(DST)]?.files === 4, JSON.stringify(cmp.json?.rows));
    check("AC-14 /XJ：源里的目录联接没有被复制", !existsSync(join(DST, "link")));
    check("AC-14 空目录与只读属性也复制了", existsSync(join(DST, "empty")) && (statSync(join(DST, "ro.bin")).mode & 0o200) === 0);
    renameSync(SRC, OLD);
    const link = inShell(mklinkCmd.replace(/^cmd /, `"${sys("cmd.exe")}" `).replace("<原路径>", SRC).replace("<新位置>", DST));
    check("AC-14 切换：源改名后建目录联接，原路径仍读得到文件", link.status === 0 && lstatSync(SRC).isSymbolicLink() && existsSync(join(SRC, "a.bin")), (link.stdout + link.stderr).trim().slice(0, 200));
    const preview = run("clean.mjs", [OLD], ISO);
    check("AC-14 删 .old 前先预览，文件还在", preview.status === 0 && preview.stdout.includes("预览") && existsSync(join(OLD, "a.bin")), preview.stdout.trim().slice(0, 200));
    const gone = run("clean.mjs", [OLD, "--yes", "--json"], ISO);
    check("AC-14 删掉 .old 后，联接与目标数据完好", gone.status === 0 && !existsSync(OLD) && existsSync(join(SRC, "a.bin")) && existsSync(join(DST, "sub", "b.bin")) && existsSync(join(OUT, "data.bin")), JSON.stringify(gone.json));
  }
}

console.log(`\n${pass} passed, ${fail} failed, ${skipped} skipped`);
if (skipped && !fail) console.log("有跳过的用例：这次全绿不代表被跳过的能力可用。");
process.exit(fail ? 1 : 0);
