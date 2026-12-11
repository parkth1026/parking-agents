// quick-validate 的知识底座提示：本机有 engineering-canon 就扫目标技能的设计文档，没有就跳过。
// 只提示，不影响 quick-validate 的退出码，Creator 单包分发时照常工作。
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CREATOR_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CANON_REL = join("engineering-canon", "scripts", "canon.mjs");
const DESIGN_DOC = join("references", "design.md");
const MAX_LOCATIONS = 5;

// 安装后与 Creator 同级；仓库开发时在孵化位 .agents/skills/ 下。
export function locateCanon(from = CREATOR_DIR) {
  const sibling = join(from, "..", CANON_REL);
  if (existsSync(sibling)) return sibling;
  for (let dir = from; dirname(dir) !== dir; dir = dirname(dir)) {
    const incubating = join(dir, ".agents", "skills", CANON_REL);
    if (existsSync(incubating)) return incubating;
  }
  return null;
}

function acSection(designText) {
  const lines = designText.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+验收条件/.test(l));
  if (start < 0) return null;
  const next = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  return lines.slice(start, next < 0 ? undefined : next).join("\n");
}

// AC 写明了概念本身（中文名或规范原词）才算覆盖；只描述现象不算，那正是要补边界的地方。
// 不比对 conceptId：同名多义的卡（如两种 Circuit Breaker）共用它，会把另一义项误判为已覆盖。
function acNamesConcept(card, acText) {
  return acText.includes(card.zh) || card.triggers.active.some((src) => new RegExp(src, "i").test(acText));
}

// 用户显式指定（--canon-script）却不存在是配置错误，要报出来；自动探测不到（canonScript 为 null）才跳过。
export function canonAudit(skillDir, { canonScript = locateCanon(), explicit = false } = {}) {
  if (!canonScript) return { status: "SKIPPED", reason: "未找到 engineering-canon" };
  if (explicit && !existsSync(canonScript)) return { status: "ERROR", reason: `--canon-script 指向的文件不存在：${canonScript}` };
  const files = [DESIGN_DOC, "SKILL.md"].map((d) => join(skillDir, d)).filter((f) => existsSync(f));
  if (!files.length) return { status: "SKIPPED", reason: "没有 design.md 或 SKILL.md" };
  const res = spawnSync(process.execPath, [canonScript, "scan", ...files.flatMap((f) => ["--file", f])],
    { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 30_000 });
  let out = null;
  try { out = JSON.parse(res.stdout); } catch { /* 下面按无输出处理 */ }
  if (out?.status !== "OK") {
    return { status: "ERROR", reason: out?.message ?? out?.status ?? (res.error?.message || res.stderr || "canon 无输出").slice(0, 300) };
  }

  const designPath = join(skillDir, DESIGN_DOC);
  const acText = files.includes(designPath) ? acSection(readFileSync(designPath, "utf8")) : null;
  const findings = out.cards.map((card) => ({
    cardId: card.cardId,
    zh: card.zh,
    conceptId: card.conceptId,
    locations: card.hits.map((h) => `${relative(skillDir, h.file).replaceAll("\\", "/")}:${h.line}`),
    // null 表示没有「验收条件」节可对照，与「有节但没写明」区分开。
    acCovered: acText === null ? null : acNamesConcept(card, acText),
    boundaryQuestion: card.boundaryQuestion,
    counterExample: card.counterExample,
  }));
  return { status: "OK", findings };
}

const AC_LABEL = new Map([[true, "AC 已写明"], [false, "AC 未写明该边界"], [null, "design.md 无验收条件节"]]);

export function formatCanonAudit(audit) {
  if (audit.status === "SKIPPED") return [`  知识底座: 跳过（${audit.reason}）`];
  if (audit.status === "ERROR") return [`  知识底座: 未能扫描（${audit.reason}），不影响校验结果`];
  if (!audit.findings.length) return ["  知识底座: 未命中卡片"];
  return [
    `  知识底座: 命中 ${audit.findings.length} 张卡（只提示，不影响退出码）`,
    ...audit.findings.flatMap((f) => {
      const shown = f.locations.slice(0, MAX_LOCATIONS).join(", ");
      const more = f.locations.length > MAX_LOCATIONS ? ` 等 ${f.locations.length} 处` : "";
      return [
        `  - ${f.zh} ${f.conceptId} @ ${shown}${more}；${AC_LABEL.get(f.acCovered)}`,
        `    边界问句: ${f.boundaryQuestion}`,
        ...(f.acCovered === true ? [] : [`    反例: ${f.counterExample}`, "    → 回答边界问句，把答案写成一条 AC 或 run-tests.mjs 断言"]),
      ];
    }),
  ];
}
