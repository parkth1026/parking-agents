#!/usr/bin/env node
// 测试替身：模拟 `npx -y lmfpd@<版本> …` 的两种调用形态，返回 fixtures 里的真实（脱敏）报告，不联网、不跑 codex。
// 设了 FAKE_NPX_LOG 时，每次调用追加一行 JSON（参数、是否经环境变量收到密钥），供测试断言传参方式。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2); // 形如 ["-y", "lmfpd@latest", ...lmfpd 参数]
const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const reportByModel = {
  "gpt-6.3-astra": "lmfpd-healthy-astra.json",
  "gpt-6.2-astra": "lmfpd-lowconf-astra.json",
  "gpt-6-sol": "lmfpd-substituted-sol.json",
  "gpt-6.1-terra": "lmfpd-partial-terra.json",
};

if (process.env.FAKE_NPX_LOG) fs.appendFileSync(process.env.FAKE_NPX_LOG, `${JSON.stringify({ args, hasApiKeyEnv: Boolean(process.env.API_KEY), codexHome: process.env.CODEX_HOME ?? null })}\n`);
// FAKE_NPX_SIDE=downgraded 时，astra 也返回“被替换”报告，用来模拟被整体路由到 luna 的账号。
if (process.env.FAKE_NPX_SIDE === "downgraded" && value("-m") === "gpt-6.3-astra") reportByModel["gpt-6.3-astra"] = "lmfpd-substituted-sol.json";
// FAKE_NPX_SIDE=restricted 时返回“后端拒绝该模型、没有有效样本”的报告。
if (process.env.FAKE_NPX_SIDE === "restricted" && value("-m") !== "gpt-6-luna") reportByModel[value("-m")] = "lmfpd-unavailable.json";

// FAKE_NPX_SIDE=echo-key 时模拟 lmfpd 失败：stderr 与 --output 文件都回显收到的密钥，stdout 为空。
if (process.env.FAKE_NPX_SIDE === "echo-key") {
  fs.writeFileSync(value("--output"), JSON.stringify({ outputs: [], error: `rejected key=${process.env.API_KEY}` }));
  process.stderr.write(`request failed: key=${process.env.API_KEY}`);
  process.exitCode = 1;
} else if (args.includes("--input")) {
  const sample = JSON.parse(fs.readFileSync(value("--input"), "utf8"))[0];
  const hit = JSON.parse(fs.readFileSync(path.join(here, "per-sample-table.json"), "utf8"))[sample.text.slice(0, 16)];
  process.stdout.write(JSON.stringify({ analysis: { prediction: hit?.model ?? "unknown", results: hit ? [{ model: hit.model, score: hit.score }] : [] } }));
} else {
  const text = fs.readFileSync(path.join(here, reportByModel[value("-m")] ?? "lmfpd-healthy-astra.json"), "utf8");
  if (value("--output")) fs.writeFileSync(value("--output"), text);
  process.stdout.write(text);
}
