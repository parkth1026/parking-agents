#!/usr/bin/env node
// build-page.mjs — 生成或更新原生 HTML 单文件页。
// 保留页面自己的导航、语言按钮与正文，重写公共区（标志、主题、页头）。
// 用法：node scripts/build-page.mjs <page.html> --title <标题> [--top <锚点>] [--new]
// 只依赖 Node 内置模块；资源按本脚本位置解析，与当前工作目录无关。
import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const assets = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
const HEADER_END = "<!-- /showcase:header -->";
const NAV_START = "<!-- navigation -->";
const NAV_END = "<!-- /navigation -->";
const LANG_GROUP = /<div class="lang"[^>]*>[\s\S]*?<\/div>/;

// 文本模式读取：换行统一为 LF，再去首尾空白。
function read(name) {
  return readFileSync(join(assets, name), "utf8").replace(/\r\n?/g, "\n").trim();
}

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}

function count(text, needle) {
  return text.split(needle).length - 1;
}

// 把页面中一对 `<!-- showcase:<name> -->` 边界内的内容换成 replacement；边界必须各出现一次。
function region(source, name, replacement) {
  const start = `<!-- showcase:${name} -->`;
  const end = `<!-- /showcase:${name} -->`;
  if (count(source, start) !== 1 || count(source, end) !== 1) {
    throw new Error(`Expected one ${name} region`);
  }
  const startAt = source.indexOf(start);
  const tail = source.slice(startAt + start.length);
  const endAt = tail.indexOf(end);
  return source.slice(0, startAt) + start + "\n" + replacement + "\n" + end + tail.slice(endAt + end.length);
}

function splitOnce(text, separator) {
  const parts = text.split(separator);
  if (parts.length !== 2) throw new Error(`Expected exactly one ${separator}`);
  return parts;
}

function build(page, title, top) {
  const headerEndAt = page.indexOf(HEADER_END);
  const head = headerEndAt === -1 ? page : page.slice(0, headerEndAt);
  const [, rest] = splitOnce(head, NAV_START);
  const [nav, controls] = splitOnce(rest, NAV_END);

  const logo = readFileSync(join(assets, "51world.svg")).toString("base64");
  let header = read("header.html")
    .replaceAll("{{logo}}", "data:image/svg+xml;base64," + logo)
    .replaceAll("{{title}}", escapeHtml(title))
    .replaceAll("{{top}}", escapeHtml(top))
    .replaceAll("{{navigation}}", nav);

  // 沿用旧页面已有的语言按钮顺序；旧繁中按钮补上语言标签。
  const existing = controls.match(LANG_GROUP);
  if (existing) {
    let languages = existing[0];
    if (languages.includes('data-lang="zh-HK"') && !languages.includes("data-language-label=")) {
      languages = languages.replaceAll('data-lang="zh-HK"', 'data-lang="zh-HK" data-language-label="語言"');
    }
    header = header.replace(LANG_GROUP, () => languages);
  }

  let css = read("showcase.css");
  if (header.includes('data-lang="zh-HK"')) {
    css += "\nhtml:not([lang=zh-HK]) .hk{display:none!important}";
  }
  const theme = `<style>\n${css}\n</style>\n<script>\n${read("showcase.js")}\n</script>`;
  return region(region(page, "theme", theme), "header", header);
}

function usage(message) {
  console.error(`error: ${message}`);
  console.error("usage: node scripts/build-page.mjs <page.html> --title <标题> [--top <锚点>] [--new]");
  process.exit(2);
}

function main() {
  let parsed;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      strict: true,
      options: { title: { type: "string" }, top: { type: "string", default: "top" }, new: { type: "boolean" } },
    });
  } catch (err) {
    usage(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) usage("expected one <page.html>");
  if (!values.title) usage("--title is required");
  const [page] = positionals;

  const source = values.new
    ? read("page.html").replaceAll("{{title}}", escapeHtml(values.title))
    : readFileSync(page, "utf8");
  const result = Buffer.from(build(source, values.title, values.top), "utf8");

  if (values.new) {
    // 独占创建：已有文件时失败，不覆盖。
    const fd = openSync(page, "wx");
    try {
      writeSync(fd, result);
    } finally {
      closeSync(fd);
    }
  } else {
    writeFileSync(page, result);
  }
}

try {
  main();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
