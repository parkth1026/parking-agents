#!/usr/bin/env node
/**
 * weknora 离线结构与回归自测（CI 安全）。
 * 不调用 weknora 二进制、网络、参考仓或安装器，不含任何站点字面量。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const POST_LOCK_MARK = '晚于 v0.9.1';
const NEGATIVE_MARK = '反例';

const READ_GUARD = ['Viewer', 'KBAccessRead', 'retrieve'];
const WRITE_GUARD = ['OwnedWikiKBOrAdmin', 'KBAccessWrite', 'ingest'];
const LOCKED_ROUTES = [
  ['GET /api/v1/knowledgebase/{}/wiki/pages', READ_GUARD],
  ['GET /api/v1/knowledgebase/{}/wiki/pages/{}', READ_GUARD],
  ['GET /api/v1/knowledgebase/{}/wiki/revisions/{}', READ_GUARD],
  ['GET /api/v1/knowledgebase/{}/wiki/folders', READ_GUARD],
  ['GET /api/v1/knowledgebase/{}/wiki/index', READ_GUARD],
  ['GET /api/v1/knowledgebase/{}/wiki/graph', READ_GUARD],
  ['GET /api/v1/knowledgebase/{}/wiki/stats', READ_GUARD],
  ['GET /api/v1/knowledgebase/{}/wiki/search', READ_GUARD],
  ['GET /api/v1/knowledgebase/{}/wiki/lint', READ_GUARD],
  ['GET /api/v1/knowledgebase/{}/wiki/issues', READ_GUARD],
  ['POST /api/v1/knowledgebase/{}/wiki/pages', WRITE_GUARD],
  ['POST /api/v1/knowledgebase/{}/wiki/revert', WRITE_GUARD],
  ['POST /api/v1/knowledgebase/{}/wiki/folders', WRITE_GUARD],
  ['POST /api/v1/knowledgebase/{}/wiki/rebuild-links', WRITE_GUARD],
  ['POST /api/v1/knowledgebase/{}/wiki/auto-fix', WRITE_GUARD],
  ['PUT /api/v1/knowledgebase/{}/wiki/move-page', WRITE_GUARD],
  ['PUT /api/v1/knowledgebase/{}/wiki/pages/{}', WRITE_GUARD],
  ['PUT /api/v1/knowledgebase/{}/wiki/folders/{}', WRITE_GUARD],
  ['PUT /api/v1/knowledgebase/{}/wiki/issues/{}/status', WRITE_GUARD],
  ['DELETE /api/v1/knowledgebase/{}/wiki/pages/{}', WRITE_GUARD],
  ['DELETE /api/v1/knowledgebase/{}/wiki/folders/{}', WRITE_GUARD],
  ['POST /api/v1/wiki-search', ['Viewer', '逐库授权校验', 'retrieve']],
];

let passed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) passed += 1;
  else failures.push(`${name}${detail ? `: ${detail}` : ''}`);
}

const fileCache = new Map();
const read = (rel) => {
  if (!fileCache.has(rel)) fileCache.set(rel, readFileSync(join(SKILL_DIR, rel), 'utf8'));
  return fileCache.get(rel);
};
const listFiles = (dir = SKILL_DIR) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full);
    return [relative(SKILL_DIR, full).replaceAll('\\', '/')];
  });

function commandSegments(line) {
  const segments = [[]];
  let token = null;
  let quote = null;
  const flush = () => {
    if (token !== null) segments.at(-1).push(token);
    token = null;
  };
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = null;
      else token += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      token ??= '';
    } else if (/\s/.test(char)) {
      flush();
    } else if (char === '#' && token === null) {
      break;
    } else if (/[|&;]/.test(char)) {
      flush();
      segments.push([]);
    } else {
      token = (token ?? '') + char;
    }
  }
  flush();
  return segments.filter((segment) => segment.length);
}

// 1. 必含文件与引用文件范围
const required = ['SKILL.md', 'references/wiki.md', 'references/design.md', 'agents/openai.yaml', 'run-tests.mjs'];
for (const file of required) check(`file-exists:${file}`, existsSync(join(SKILL_DIR, file)));
const refFiles = listFiles(join(SKILL_DIR, 'references')).sort();
check('exact-reference-files', JSON.stringify(refFiles) === JSON.stringify(['references/design.md', 'references/wiki.md']), refFiles.join(', '));

// 2. SKILL.md frontmatter 与触发边界
const skillMd = read('SKILL.md');
const fmMatch = skillMd.match(/^---\r?\n([\s\S]*?)\r?\n---/);
check('skill-frontmatter-present', Boolean(fmMatch));
const fm = fmMatch?.[1] ?? '';
const name = fm.match(/^name:\s*(.+)$/m)?.[1]?.trim();
const desc = fm.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? '';
check('frontmatter-name', name === 'weknora', String(name));
check('frontmatter-description-bounds', desc.length > 0 && desc.length <= 1024 && !/[<>]/.test(desc), `len=${desc.length}`);
check('frontmatter-context-triggered', !/disable-model-invocation:\s*true/.test(fm));
check('description-scope', desc.includes('Wiki') && desc.includes('治理') && desc.includes('weknora api') && desc.includes('编排'), desc);
check('delegates-official-skills', skillMd.includes('weknora-shared') && skillMd.includes('weknora-rag-search'));
check(
  'documents-discovery-and-defaults',
  skillMd.includes('weknora kb list') &&
    skillMd.includes('weknora agent list') &&
    skillMd.includes('meta.has_more') &&
    skillMd.includes('default_kb_id') &&
    skillMd.includes('MSYS_NO_PATHCONV=1'),
);
check(
  'documents-confirm-gate-nuance',
  skillMd.includes('非 TTY') &&
    skillMd.includes('stderr') &&
    /只有 `POST` 没有内置确认门/.test(skillMd) &&
    !/POST[^。；\n]{0,12}退出\s*10/.test(skillMd),
);

// 3. 引用路径可解析
for (const doc of ['SKILL.md', 'references/wiki.md']) {
  const body = read(doc);
  for (const match of body.matchAll(/`(references\/[A-Za-z0-9_.-]+)`/g)) {
    check(`ref-exists:${doc}->${match[1]}`, existsSync(join(SKILL_DIR, match[1])));
  }
}

// 4. openai.yaml 元数据
const openaiYaml = read('agents/openai.yaml');
check('openai-display-name', /display_name:\s*"?weknora"?/.test(openaiYaml));
check('openai-short-description', /short_description:\s*"?.+"?/.test(openaiYaml));
check('openai-default-prompt', /default_prompt:.*\$weknora(?:\s|$|")/.test(openaiYaml));
check('openai-allows-implicit', !/allow_implicit_invocation:\s*false/.test(openaiYaml));

// 5. design.md 四节、AC 与版本三元组
const designMd = read('references/design.md');
for (const heading of ['## 意图与触发场景', '## 设计取舍', '## 验收条件', '## 迭代记录']) {
  check(`design-heading:${heading}`, designMd.includes(heading));
}
check('design-trigger-mode', /触发模式：语境触发/.test(designMd));
check('design-ac-ids', /AC-1/.test(designMd) && /AC-6/.test(designMd));
check('design-version-trio', designMd.includes('tested_against: v0.10') && designMd.includes('v0.9.1') && designMd.includes('dev'));

// 6. wiki.md 22 条锁定路由与可选路由标记
const wikiMd = read('references/wiki.md');
const shape = (route) => route.replace(/\{[^}]+\}|:[a-z_]+/g, '{}');
const wikiLines = wikiMd.split(/\r?\n/);
const routePattern = /`(GET|POST|PUT|PATCH|DELETE) (\/api\/v1\/(?:knowledgebase\/[^`?\s]*\/wiki\/[^`?\s]+|wiki-search))[^`]*`/g;
const docSet = new Set();
const routeCols = new Map();
for (const line of wikiLines) {
  if (line.includes(POST_LOCK_MARK)) continue;
  const cols = line.startsWith('|') ? line.split('|').map((c) => c.trim()) : null;
  for (const m of line.matchAll(routePattern)) {
    const shaped = shape(`${m[1]} ${m[2]}`);
    docSet.add(shaped);
    if (cols && !routeCols.has(shaped)) routeCols.set(shaped, cols);
  }
}
const wantedRoutes = LOCKED_ROUTES.map(([route]) => route);
const wantedSet = new Set(wantedRoutes);
const missingRoutes = wantedRoutes.filter((r) => !docSet.has(r));
const extraRoutes = [...docSet].filter((r) => !wantedSet.has(r));
check('wiki-routes-exact-22', LOCKED_ROUTES.length === 22 && missingRoutes.length === 0 && extraRoutes.length === 0,
  `missing=[${missingRoutes.join('; ')}] extra=[${extraRoutes.join('; ')}]`);
for (const [route, [role, access, scope]] of LOCKED_ROUTES) {
  const cols = routeCols.get(route);
  const guardCol = cols?.[2] ?? '';
  const scopeCol = cols?.[3] ?? '';
  check(
    `wiki-route-guard:${route}`,
    Boolean(cols && guardCol.includes(role) && guardCol.includes(access) && scopeCol.includes(scope) && scopeCol.includes('full access')),
    cols ? `${guardCol} | ${scopeCol}` : 'missing row',
  );
}
for (const optRoute of ['GET /api/v1/knowledgebase/{kb_id}/wiki/documents', 'POST /api/v1/knowledgebase/{kb_id}/wiki/retry']) {
  const line = wikiLines.find((l) => l.includes(optRoute));
  check(`wiki-post-lock-marked:${optRoute}`, Boolean(line && line.includes(POST_LOCK_MARK)), line ?? 'missing');
}
check('wiki-rbac-and-403', ['Viewer', 'KBAccessRead', 'OwnedWikiKBOrAdmin', 'KBAccessWrite', 'retrieve', 'ingest', 'full access', '403'].every((s) => wikiMd.includes(s)));
check('wiki-search-contract', wikiMd.includes('knowledge_base_ids') && wikiMd.includes('PostgreSQL') && wikiMd.includes('SQLite'));
const graphParams = routeCols.get('GET /api/v1/knowledgebase/{}/wiki/graph')?.[4] ?? '';
check('wiki-graph-modes', graphParams.includes('`overview`') && graphParams.includes('`ego`'), graphParams);
check('wiki-graph-ego-requires-center', /`center`[^、]*`mode=ego`[^、]*必填/.test(graphParams), graphParams);
const searchStart = wikiLines.findIndex((l) => l.startsWith('## 5. '));
const searchEnd = wikiLines.findIndex((l, i) => i > searchStart && l.startsWith('## '));
const searchBackendLines = searchStart < 0 ? [] : wikiLines.slice(searchStart, searchEnd < 0 ? undefined : searchEnd);
for (const [label, route, status, exitCode] of [
  ['get', /`GET [^`]*\/wiki\/search`/, 500, 7],
  ['post', /`POST [^`]*\/wiki-search`/, 400, 5],
]) {
  const line = searchBackendLines.find((l) => route.test(l)) ?? '';
  check(`wiki-invalid-regex-${label}`, new RegExp(`HTTP ${status}\\b`).test(line) && new RegExp(`退出 ${exitCode}(?!\\d)`).test(line), line || 'missing');
}
check('wiki-msys-guard', wikiMd.includes('MSYS_NO_PATHCONV=1'));

// 7. 确认规则与已知错误回归（同时扫描代码块与行内反引号命令）
for (const doc of ['SKILL.md', 'references/wiki.md']) {
  const content = read(doc);
  check(`no-stale-help-claim:${doc}`, !/Only -X DELETE is confirmation-gated|只有 DELETE 需要确认/.test(content));
  const fences = [];
  const prose = content.replace(/```(?:bash|sh)\r?\n([\s\S]*?)```/g, (_, code) => {
    fences.push(code);
    return '';
  });
  const lines = fences.flatMap((c) => c.replace(/\\\r?\n/g, ' ').split(/\r?\n/));
  for (const proseLine of prose.split(/\r?\n/)) {
    const cleaned = proseLine.replace(/`[^`]+`\s*[（(][^）)]*反例[^）)]*[）)]/g, '');
    if (cleaned.includes(NEGATIVE_MARK)) continue;
    for (const match of cleaned.matchAll(/`([^`]+)`/g)) lines.push(match[1]);
  }
  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.includes(NEGATIVE_MARK)) continue;
    for (const seg of commandSegments(rawLine)) {
      let hasMsys = false;
      while (/^[A-Z_][A-Z0-9_]*=/.test(seg[0] ?? '')) {
        if (seg[0] === 'MSYS_NO_PATHCONV=1') hasMsys = true;
        seg.shift();
      }
      if (seg[0] !== 'weknora' || seg[1] !== 'api') continue;
      const rest = seg.slice(2);
      const flags = new Map();
      const positionals = [];
      for (let i = 0; i < rest.length; i += 1) {
        const tok = rest[i];
        if (tok === '--dry-run' || tok === '-y' || tok === '--yes' || tok === '--help' || tok === '-h') flags.set(tok, true);
        else if (['-X', '--method', '-d', '--data', '--input', '-F', '--field'].includes(tok)) flags.set(tok, rest[++i]);
        else if (tok.startsWith('-')) flags.set(tok, true);
        else positionals.push(tok);
      }
      if (rest.length === 0 || flags.has('--help') || flags.has('-h')) continue;
      check(`api-has-msys:${doc}`, hasMsys, rawLine);
      check(`api-single-positional:${doc}`, positionals.length === 1 && positionals[0].startsWith('/api/v1/'), rawLine);
      const explicitMethod = flags.get('-X') ?? flags.get('--method');
      const bodyPayload = flags.get('-d') ?? flags.get('--data') ?? '';
      const hasBody = ['-d', '--data', '--input', '-F', '--field'].some((f) => flags.has(f));
      if (hasBody) check(`api-body-explicit-method:${doc}`, Boolean(explicitMethod), rawLine);
      const method = explicitMethod ?? 'GET';
      const isReadOnlySearch = method === 'POST' && positionals[0] === '/api/v1/wiki-search';
      if (isReadOnlySearch) {
        check(`api-wiki-search-has-kb:${doc}`, /"knowledge_base_ids?"\s*:/.test(bodyPayload), rawLine);
      } else if (method === 'GET') {
        check(`api-get-no-dry-run:${doc}`, !flags.has('--dry-run'), rawLine);
      } else {
        check(`api-write-requires-dry-run:${doc}`, flags.has('--dry-run') && !flags.has('-y') && !flags.has('--yes'), rawLine);
      }
    }
  }
}

// 8. 通用常量正则检查（禁止站点字面量）
const constantRules = [
  ['uuid', /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i],
  ['private-ip', /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b/],
  ['drive-path', /(?<![A-Za-z])[A-Za-z]:[\\/](?![\\/])/],
  ['unix-home-path', /\/(?:home|Users)\/[A-Za-z0-9._-]+\//],
];
for (const file of listFiles()) {
  const body = read(file);
  for (const [label, re] of constantRules) {
    check(`no-${label}:${file}`, !re.test(body));
  }
}

if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  console.error(`${passed} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`PASS weknora run-tests: ${passed} checks`);
