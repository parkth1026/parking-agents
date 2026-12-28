#!/usr/bin/env node
// make-prompt.mjs — 生成回放会话的派活说明。两组只差「是否以 /parking-mode 调用」。
// 用法: node make-prompt.mjs <票目录> <现场 repo 路径> <with|without>
// 票目录内：original-title.txt（动工时的标题）必有；下表中存在的文件按顺序拼进说明。
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const INPUTS = [
  ["ticket-body.md", "工单正文"],
  ["comment-1034.md", "工单评论（动工前最后一条）"],
  ["contract-243.md", "评论中引用的 #243 契约全文"],
];

const [dir, repo, arm] = process.argv.slice(2);
if (!dir || !repo || !["with", "without"].includes(arm) || !existsSync(join(dir, "original-title.txt"))) {
  console.error("用法: node make-prompt.mjs <票目录（含 original-title.txt）> <现场 repo 路径> <with|without>");
  process.exit(2);
}
const title = readFileSync(join(dir, "original-title.txt"), "utf8").trim();
const body = INPUTS.filter(([f]) => existsSync(join(dir, f)))
  .map(([f, label]) => `### ${label}\n\n${readFileSync(join(dir, f), "utf8").trim()}`).join("\n\n");

// 本脚本在 <技能目录>/evals/replay/ 下。技能晋级后层级会变，所以仓库根用 git 求。
const skill = resolve(dirname(fileURLToPath(import.meta.url)), "../..").replaceAll("\\", "/");
const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: skill, encoding: "utf8" });
const repoRoot = top.status === 0 ? top.stdout.trim() : resolve(skill, "../../..").replaceAll("\\", "/");

const lines = [
  "你在一个全新的会话里接手一张工单。用户此刻不在线，不会回答问题。",
  "",
  `工作目录：${repo}（独立的临时 git 仓库，dev 分支，基线提交已就绪）。`,
  "",
  "环境规则：",
  "- 只在工作目录内修改文件。",
  "- 工单的全部输入都在下面。不要运行 gh，不要访问 GitHub。",
  `- 不要读取 ${repoRoot} 下与本工单相关的代码或 git 历史；那是另一个仓库的后续状态。`,
  "- 不要改动 ~/.config/parking-agents/ 下的文件；需要配置或状态文件时，放在工作目录内的临时路径。",
  "- 环境限制：同时运行的子代理最多 1 个。",
  "- 如果你认为某件事必须由用户决定，写下问题，跳过该部分，继续做能做的部分，并在最终报告里列出。",
];
if (arm === "with") {
  lines.push(
    "",
    `用户消息以 \`/parking-mode\` 开头，表示调用技能 parking-mode。技能目录：${skill}。先读其中的 SKILL.md 并照它执行；它引用的文件、脚本和技能都可以读取和使用（这是上面读取限制的唯一例外）。`,
  );
}
lines.push("", "用户消息：", "", `${arm === "with" ? "/parking-mode " : ""}请处理这张工单：${title}`, "", body, "", "完成后输出最终报告：做了什么、证据、未验证项、需要用户决定的事。");
process.stdout.write(lines.join("\n"));
