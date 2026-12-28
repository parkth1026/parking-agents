#!/usr/bin/env node
// lint-doc.mjs — 正式文档确定性发布门禁（仅拦脚手架、占位、emoji、调用方禁词/必含词与超限；零外部依赖）
// 退出码：0 = 通过；1 = 存在阻断项；2 = 用法错误或文件不可读

import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const USAGE = `用法:
  node scripts/lint-doc.mjs <markdown文件> [选项]

选项:
  --file <path>              指定待检文件路径（可替代位置参数）
  --appendix-heading <text>  指定附录起始标题前缀（默认: "## 附录"），用于区分正文与附录
  --max-body-h2 <N>          正文（附录前）二级标题（##）数量上限
  --max-body-han <N>         正文（附录前）汉字数量上限
  --forbid <a,b,c>           全文禁词列表（逗号分隔，可重复传入）
  --forbid-exact <literal>   全文精确禁词（不按逗号拆分，适用于含逗号金额如 531,000）
  --forbid-body <a,b,c>      正文禁词列表（仅查附录前，逗号分隔，可重复传入）
  --require <a,b,c>          全文必含词列表（逗号分隔，可重复传入）
  --allow-emoji              允许文档包含 emoji（默认阻断）
  --fail-on-warn             兼容保留参数（确定性门禁当前无主观文风告警）
  --json                     输出结构化 JSON（schemaVersion: 1）
  -h, --help                 显示本帮助`;

function parseCsvList(value) {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseArgs(argv) {
  const opts = {
    file: null,
    appendixHeading: "## 附录",
    maxBodyH2: null,
    maxBodyHan: null,
    forbid: [],
    forbidBody: [],
    requireTerms: [],
    allowEmoji: false,
    failOnWarn: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
      continue;
    }
    if (arg === "--allow-emoji") {
      opts.allowEmoji = true;
      continue;
    }
    if (arg === "--fail-on-warn") {
      opts.failOnWarn = true;
      continue;
    }
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    if (arg === "--file") {
      if (i + 1 >= argv.length) throw new Error("--file 缺少路径参数");
      opts.file = argv[++i];
      continue;
    }
    if (arg === "--appendix-heading") {
      if (i + 1 >= argv.length) throw new Error("--appendix-heading 缺少标题参数");
      opts.appendixHeading = argv[++i];
      continue;
    }
    if (arg === "--max-body-h2") {
      if (i + 1 >= argv.length) throw new Error("--max-body-h2 缺少数字参数");
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 0) throw new Error("--max-body-h2 必须是非负整数");
      opts.maxBodyH2 = n;
      continue;
    }
    if (arg === "--max-body-han") {
      if (i + 1 >= argv.length) throw new Error("--max-body-han 缺少数字参数");
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 0) throw new Error("--max-body-han 必须是非负整数");
      opts.maxBodyHan = n;
      continue;
    }
    if (arg === "--forbid") {
      if (i + 1 >= argv.length) throw new Error("--forbid 缺少词表参数");
      opts.forbid.push(...parseCsvList(argv[++i]));
      continue;
    }
    if (arg === "--forbid-exact") {
      if (i + 1 >= argv.length) throw new Error("--forbid-exact 缺少精确词参数");
      const exact = argv[++i];
      if (exact) opts.forbid.push(exact);
      continue;
    }
    if (arg === "--forbid-body") {
      if (i + 1 >= argv.length) throw new Error("--forbid-body 缺少词表参数");
      opts.forbidBody.push(...parseCsvList(argv[++i]));
      continue;
    }
    if (arg === "--require") {
      if (i + 1 >= argv.length) throw new Error("--require 缺少词表参数");
      opts.requireTerms.push(...parseCsvList(argv[++i]));
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`未知选项: ${arg}`);
    }
    if (!opts.file) {
      opts.file = arg;
    } else {
      throw new Error(`多余的位置参数: ${arg}`);
    }
  }

  return opts;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripFrontmatter(lines) {
  if (lines.length === 0 || lines[0].trim() !== "---") {
    return { startLine: 0 };
  }
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      return { startLine: i + 1 };
    }
  }
  return { startLine: 0 };
}

function findAppendixLine(lines, startLine, appendixHeading) {
  if (!appendixHeading) return lines.length;
  let inFence = false;
  for (let i = startLine; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && trimmed.startsWith(appendixHeading)) {
      return i;
    }
  }
  return lines.length;
}

const SCAFFOLD_PATTERNS = [
  {
    rule: "placeholder",
    re: /\b(?:TODO|TBD|FIXME)\b|【待[^】]{0,16}】|\[(?:TODO|TBD|待)[^\]]{0,24}\]|待核补|待补充/g,
    message: "包含未清理的草稿占位符",
  },
  {
    rule: "presenter-cue",
    re: /[（(]\s*(?:约|预计|~|～)?\s*\d+(?:\.\d+)?\s*(?:分钟|min)\s*[)）]|(?:口播|讲|时长)\s*(?:约|~|～)?\s*\d+(?:\.\d+)?\s*(?:分钟|min)/gi,
    message: "包含面向作者本人的口播时长提示",
  },
  {
    rule: "author-scaffold",
    re: /阅读导引|一稿两用|会前待核补|会前补\s*\d+\s*次|写作提纲|草稿自用|仅供内部审阅/g,
    message: "包含作者自用脚手架表述",
  },
  {
    rule: "part-heading",
    re: /^#{1,6}\s+Part\s+\d+\b/gi,
    message: "标题残留内部 Part 编号，应改为正式中文标题",
  },
];

const EMOJI_RE = /[\u2600-\u27BF]|[\uD83C-\uDBFF][\uDC00-\uDFFF]/g;

function lintDocument(content, opts) {
  const lines = content.split(/\r?\n/);
  const { startLine } = stripFrontmatter(lines);
  const appendixLine = findAppendixLine(lines, startLine, opts.appendixHeading);

  const blocking = [];
  const warnings = [];

  let bodyH2Count = 0;
  let allH2Count = 0;
  let bodyHanCount = 0;
  let allHanCount = 0;
  let inFence = false;
  let fenceMarker = "";

  const nonFrontmatterLines = [];
  const bodyLinesRaw = [];

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const isBody = i < appendixLine;
    const trimmed = line.trim();

    nonFrontmatterLines.push({ lineNo, line, isBody });
    if (isBody) bodyLinesRaw.push({ lineNo, line });

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fenceMatch[1][0];
      } else if (trimmed.startsWith(fenceMarker.repeat(3))) {
        inFence = false;
        fenceMarker = "";
      }
      continue;
    }

    const hanMatches = line.match(/[\u4e00-\u9fff]/g);
    const hanInLine = hanMatches ? hanMatches.length : 0;
    allHanCount += hanInLine;
    if (isBody) bodyHanCount += hanInLine;

    if (inFence) {
      continue;
    }

    if (/^##\s+/.test(line)) {
      allH2Count++;
      if (isBody) bodyH2Count++;
    }

    for (const pat of SCAFFOLD_PATTERNS) {
      pat.re.lastIndex = 0;
      let m;
      while ((m = pat.re.exec(line)) !== null) {
        blocking.push({
          rule: pat.rule,
          line: lineNo,
          match: m[0],
          message: pat.message,
        });
      }
    }

    if (!opts.allowEmoji) {
      EMOJI_RE.lastIndex = 0;
      let m;
      while ((m = EMOJI_RE.exec(line)) !== null) {
        blocking.push({
          rule: "emoji",
          line: lineNo,
          match: m[0],
          message: "正式文档禁止使用 emoji",
        });
      }
    }
  }

  for (const term of opts.forbid) {
    const re = new RegExp(escapeRegExp(term), "g");
    for (const { lineNo, line } of nonFrontmatterLines) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line)) !== null) {
        blocking.push({
          rule: "forbid",
          line: lineNo,
          match: m[0],
          message: `命中全文禁词「${term}」`,
        });
      }
    }
  }

  for (const term of opts.forbidBody) {
    const re = new RegExp(escapeRegExp(term), "g");
    for (const { lineNo, line } of bodyLinesRaw) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line)) !== null) {
        blocking.push({
          rule: "forbid-body",
          line: lineNo,
          match: m[0],
          message: `命中正文禁词「${term}」`,
        });
      }
    }
  }

  const fullTextNoFm = nonFrontmatterLines.map((x) => x.line).join("\n");
  for (const term of opts.requireTerms) {
    if (!fullTextNoFm.includes(term)) {
      blocking.push({
        rule: "require",
        line: null,
        match: term,
        message: `缺少必含词「${term}」`,
      });
    }
  }

  if (opts.maxBodyH2 !== null && bodyH2Count > opts.maxBodyH2) {
    blocking.push({
      rule: "max-body-h2",
      line: null,
      match: String(bodyH2Count),
      message: `正文一级章节（##）共 ${bodyH2Count} 个，超过上限 ${opts.maxBodyH2}`,
    });
  }

  if (opts.maxBodyHan !== null && bodyHanCount > opts.maxBodyHan) {
    blocking.push({
      rule: "max-body-han",
      line: null,
      match: String(bodyHanCount),
      message: `正文汉字共 ${bodyHanCount} 字，超过上限 ${opts.maxBodyHan}`,
    });
  }

  const ok = blocking.length === 0 && (!opts.failOnWarn || warnings.length === 0);

  return {
    ok,
    schemaVersion: 1,
    stats: {
      bodyH2: bodyH2Count,
      allH2: allH2Count,
      bodyHan: bodyHanCount,
      allHan: allHanCount,
      hasAppendix: appendixLine < lines.length,
      appendixStartLine: appendixLine < lines.length ? appendixLine + 1 : null,
      bytes: Buffer.byteLength(content, "utf8"),
    },
    blocking,
    warnings,
  };
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`参数错误: ${err.message}\n\n${USAGE}`);
    process.exit(2);
  }

  if (opts.help) {
    console.log(USAGE);
    process.exit(0);
  }

  if (!opts.file) {
    console.error(`缺少待检文件路径\n\n${USAGE}`);
    process.exit(2);
  }

  const targetPath = resolve(opts.file);
  if (!existsSync(targetPath) || !statSync(targetPath).isFile()) {
    console.error(`文件不存在或不是常规文件: ${targetPath}`);
    process.exit(2);
  }

  const content = readFileSync(targetPath, "utf8");
  const result = lintDocument(content, opts);
  result.file = targetPath;

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const status = result.ok ? "PASS" : "FAIL";
    console.log(`${status} ${targetPath}`);
    console.log(
      `stats: bodyH2=${result.stats.bodyH2}, allH2=${result.stats.allH2}, bodyHan=${result.stats.bodyHan}, allHan=${result.stats.allHan}, hasAppendix=${result.stats.hasAppendix}`
    );
    if (result.blocking.length > 0) {
      console.log(`blocking (${result.blocking.length}):`);
      for (const b of result.blocking) {
        const loc = b.line ? `L${b.line}` : "doc";
        console.log(`  [${b.rule}] ${loc}: ${b.message} -> "${b.match}"`);
      }
    }
    if (result.warnings.length > 0) {
      console.log(`warnings (${result.warnings.length}):`);
      for (const w of result.warnings) {
        const loc = w.line ? `L${w.line}` : "doc";
        console.log(`  [${w.rule}] ${loc}: ${w.message} -> "${w.match}"`);
      }
    }
  }

  process.exit(result.ok ? 0 : 1);
}

main();
