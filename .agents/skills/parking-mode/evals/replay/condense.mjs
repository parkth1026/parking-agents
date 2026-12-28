#!/usr/bin/env node
// condense.mjs — 把子代理会话 jsonl 压成可读的会话记录（Markdown）。
// 用法: node condense.mjs <agent-xxx.jsonl> [--label 标签] [--public]
// 输出: 模型、工具调用时间线（每步截断）、最终报告全文。
// --public：入公开仓用。去掉工具返回内容（可能含本机真实会话原文），本机路径换成占位符。
import { existsSync, readFileSync } from "node:fs";

const USAGE = "用法: node condense.mjs <agent-xxx.jsonl> [--label 标签] [--public]";
const args = process.argv.slice(2);
const file = args[0];
const labelAt = args.indexOf("--label");
const label = labelAt === -1 ? "session" : args[labelAt + 1];
const isPublic = args.includes("--public");
if (!file || !existsSync(file) || !label || label.startsWith("--")) { console.error(USAGE); process.exit(2); }

// 先替换更长的前缀。盘符有 `G:` 与 Git Bash 的 `/g` 两种写法；分隔符可能是 /、\ 或 JSON 转义后的 \\。
const DRIVE = String.raw`(?:[A-Z]:|/[a-z])`;
const SEP = String.raw`[\\/]+`;
const SEG = String.raw`[^\\/\s"]+`;
const LOCAL_PATHS = [
  [String.raw`${DRIVE}${SEP}GIT${SEP}AI_WorkFlow${SEP}parking-agents-manual`, "<REPO>"],
  [String.raw`${DRIVE}${SEP}GIT${SEP}AI_WorkFlow`, "<WORKSPACE>"],
  [String.raw`${DRIVE}${SEP}Users${SEP}${SEG}${SEP}AppData${SEP}Local${SEP}Temp${SEP}${SEG}`, "<TMP>"],
  [String.raw`${DRIVE}${SEP}Users${SEP}${SEG}`, "~"],
].map(([re, to]) => [new RegExp(re, "gi"), to]);
const redact = (s) => (isPublic ? LOCAL_PATHS.reduce((acc, [re, to]) => acc.replace(re, to), s) : s);
const clip = (s, n) => { const t = redact(String(s ?? "")).replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };

const metaFile = file.replace(/\.jsonl$/, ".meta.json");
const meta = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, "utf8")) : {};
const entries = readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)).filter((e) => e.type === "assistant" || e.type === "user");

// 工具输入里最能说明动作的字段，按优先级取第一个存在的。
const KEY_FIELDS = ["command", "file_path", "pattern", "skill", "url", "prompt", "description"];
const describe = (input = {}) => {
  const key = KEY_FIELDS.find((k) => input[k] !== undefined);
  return key ? `${key}=${clip(input[key], 300)}` : clip(JSON.stringify(input), 300);
};

const out = [`# 会话记录：${label}`, ""];
if (isPublic) out.push("> 公开版：工具返回内容已去除，本机路径已换成占位符。完整记录只留在本机。", "");
out.push(`- 模型：${meta.model ?? "未知"}`, `- 子代理类型：${meta.agentType ?? "未知"}`, "", "## 工具调用时间线", "");
let step = 0;
let lastText = "";
for (const e of entries) {
  const content = Array.isArray(e.message?.content) ? e.message.content : [];
  for (const b of content) {
    if (e.type === "assistant" && b.type === "text" && b.text.trim()) lastText = b.text;
    if (e.type === "assistant" && b.type === "tool_use") out.push(`${++step}. **${b.name}** ${describe(b.input)}`);
    if (e.type === "user" && b.type === "tool_result" && !isPublic) {
      const text = Array.isArray(b.content) ? b.content.map((c) => c.text ?? "").join(" ") : b.content;
      out.push(`   - ${b.is_error ? "ERROR" : "→"} ${clip(text, 200)}`);
    }
  }
}
out.push("", "## 最终报告", "", redact(lastText.trim()) || "（无）", "");
process.stdout.write(out.join("\n"));
