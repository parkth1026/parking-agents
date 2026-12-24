#!/usr/bin/env node
/**
 * weknora-cli 离线结构与回归自测（CI 安全）。
 * 不调用 weknora 二进制、网络、参考仓或安装器，不含任何站点字面量。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const POST_LOCK_MARK = '晚于 v0.9.1';
const NEGATIVE_MARK = '反例';

const LOCKED_ROUTES = [
  'GET /api/v1/knowledgebase/{}/wiki/pages',
  'GET /api/v1/knowledgebase/{}/wiki/pages/{}',
  'GET /api/v1/knowledgebase/{}/wiki/revisions/{}',
  'GET /api/v1/knowledgebase/{}/wiki/folders',
  'GET /api/v1/knowledgebase/{}/wiki/index',
  'GET /api/v1/knowledgebase/{}/wiki/graph',
  'GET /api/v1/knowledgebase/{}/wiki/stats',
  'GET /api/v1/knowledgebase/{}/wiki/search',
  'GET /api/v1/knowledgebase/{}/wiki/lint',
  'GET /api/v1/knowledgebase/{}/wiki/issues',
  'POST /api/v1/knowledgebase/{}/wiki/pages',
  'POST /api/v1/knowledgebase/{}/wiki/revert',
  'POST /api/v1/knowledgebase/{}/wiki/folders',
  'POST /api/v1/knowledgebase/{}/wiki/rebuild-links',
  'POST /api/v1/knowledgebase/{}/wiki/auto-fix',
  'PUT /api/v1/knowledgebase/{}/wiki/move-page',
  'PUT /api/v1/knowledgebase/{}/wiki/pages/{}',
  'PUT /api/v1/knowledgebase/{}/wiki/folders/{}',
  'PUT /api/v1/knowledgebase/{}/wiki/issues/{}/status',
  'DELETE /api/v1/knowledgebase/{}/wiki/pages/{}',
  'DELETE /api/v1/knowledgebase/{}/wiki/folders/{}',
  'POST /api/v1/wiki-search',
];

let passed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) passed += 1;
  else failures.push(`${name}${detail ? `: ${detail}` : ''}`);
}

const read = (rel) => readFileSync(join(SKILL_DIR, rel), 'utf8');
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
check('frontmatter-name', name === 'weknora-cli', String(name));
check('frontmatter-description-bounds', desc.length > 0 && desc.length <= 1024 && !/[<>]/.test(desc), `len=${desc.length}`);
check('frontmatter-context-triggered', !/disable-model-invocation:\s*true/.test(fm));
check('description-scope', desc.includes('Wiki') && desc.includes('治理') && desc.includes('weknora api') && desc.includes('编排'), desc);
check('delegates-official-skills', skillMd.includes('weknora-shared') && skillMd.includes('weknora-rag-search'));
check('documents-discovery-and-defaults', skillMd.includes('meta.has_more') && skillMd.includes('default_kb_id') && skillMd.includes('MSYS_NO_PATHCONV=1'));

// 3. 引用路径可解析
for (const doc of ['SKILL.md', 'references/wiki.md']) {
  const body = read(doc);
  for (const match of body.matchAll(/`(references\/[A-Za-z0-9_.-]+)`/g)) {
    check(`ref-exists:${doc}->${match[1]}`, existsSync(join(SKILL_DIR, match[1])));
  }
}

// 4. openai.yaml 元数据
const openaiYaml = read('agents/openai.yaml');
check('openai-display-name', /display_name:\s*"?weknora-cli"?/.test(openaiYaml));
check('openai-short-description', /short_description:\s*"?.+"?/.test(openaiYaml));
check('openai-default-prompt', /default_prompt:.*\$weknora-cli/.test(openaiYaml));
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
const documented = wikiMd
  .split(/\r?\n/)
  .filter((line) => !line.includes(POST_LOCK_MARK))
  .flatMap((line) => [...line.matchAll(/`(GET|POST|PUT|PATCH|DELETE) (\/api\/v1\/(?:knowledgebase\/[^`?\s]*\/wiki\/[^`?\s]+|wiki-search))[^`]*`/g)])
  .map((m) => shape(`${m[1]} ${m[2]}`));
const wantedSet = new Set(LOCKED_ROUTES);
const docSet = new Set(documented);
const missingRoutes = LOCKED_ROUTES.filter((r) => !docSet.has(r));
const extraRoutes = [...docSet].filter((r) => !wantedSet.has(r));
check('wiki-routes-exact-22', LOCKED_ROUTES.length === 22 && missingRoutes.length === 0 && extraRoutes.length === 0,
  `missing=[${missingRoutes.join('; ')}] extra=[${extraRoutes.join('; ')}]`);
for (const optRoute of ['GET /api/v1/knowledgebase/{kb_id}/wiki/documents', 'POST /api/v1/knowledgebase/{kb_id}/wiki/retry']) {
  const line = wikiMd.split(/\r?\n/).find((l) => l.includes(optRoute));
  check(`wiki-post-lock-marked:${optRoute}`, Boolean(line && line.includes(POST_LOCK_MARK)), line ?? 'missing');
}
check('wiki-rbac-and-403', ['Viewer', 'KBAccessRead', 'OwnedWikiKBOrAdmin', 'KBAccessWrite', 'retrieve', 'ingest', 'full access', '403'].every((s) => wikiMd.includes(s)));
check('wiki-search-contract', wikiMd.includes('knowledge_base_ids') && wikiMd.includes('PostgreSQL') && wikiMd.includes('SQLite'));
check('wiki-msys-guard', wikiMd.includes('MSYS_NO_PATHCONV=1'));

// 7. 确认规则与已知错误回归
for (const doc of ['SKILL.md', 'references/wiki.md']) {
  const content = read(doc);
  check(`no-stale-help-claim:${doc}`, !/Only -X DELETE is confirmation-gated|只有 DELETE 需要确认/.test(content));
  const fences = [];
  content.replace(/```(?:bash|sh)\r?\n([\s\S]*?)```/g, (_, code) => {
    fences.push(code);
    return '';
  });
  for (const rawLine of fences.flatMap((c) => c.replace(/\\\r?\n/g, ' ').split(/\r?\n/))) {
    if (!rawLine.trim() || rawLine.includes(NEGATIVE_MARK)) continue;
    for (const seg of commandSegments(rawLine)) {
      let hasMsys = false;
      while (/^[A-Z_][A-Z0-9_]*=/.test(seg[0] ?? '')) {
        if (seg[0] === 'MSYS_NO_PATHCONV=1') hasMsys = true;
        seg.shift();
      }
      if (seg[0] !== 'weknora' || seg[1] !== 'api') continue;
      check(`api-has-msys:${doc}`, hasMsys, rawLine);
      const rest = seg.slice(2);
      const flags = new Map();
      const positionals = [];
      for (let i = 0; i < rest.length; i += 1) {
        const tok = rest[i];
        if (tok === '--dry-run' || tok === '-y' || tok === '--yes') flags.set(tok, true);
        else if (['-X', '--method', '-d', '--data', '--input', '-F', '--field'].includes(tok)) flags.set(tok, rest[++i]);
        else if (tok.startsWith('-')) flags.set(tok, true);
        else positionals.push(tok);
      }
      check(`api-single-positional:${doc}`, positionals.length === 1 && positionals[0].startsWith('/api/v1/'), rawLine);
      const explicitMethod = flags.get('-X') ?? flags.get('--method');
      const hasBody = ['-d', '--data', '--input', '-F', '--field'].some((f) => flags.has(f));
      if (hasBody) check(`api-body-explicit-method:${doc}`, Boolean(explicitMethod), rawLine);
      const method = explicitMethod ?? 'GET';
      const isReadOnlySearch = method === 'POST' && positionals[0] === '/api/v1/wiki-search';
      if (method === 'GET') check(`api-get-no-dry-run:${doc}`, !flags.has('--dry-run'), rawLine);
      else if (!isReadOnlySearch) check(`api-write-has-dry-run-or-yes:${doc}`, flags.has('--dry-run') || flags.has('-y') || flags.has('--yes'), rawLine);
    }
  }
}

// 8. 通用常量正则检查（禁止站点字面量）
const uuidRe = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;
const privateIpRe = /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b/g;
const drivePathRe = /(?<![A-Za-z])[A-Za-z]:[\\/](?![\\/])/g;
for (const file of listFiles()) {
  const body = read(file);
  check(`no-uuid:${file}`, !uuidRe.test(body));
  uuidRe.lastIndex = 0;
  check(`no-private-ip:${file}`, !privateIpRe.test(body));
  privateIpRe.lastIndex = 0;
  check(`no-drive-path:${file}`, !drivePathRe.test(body));
  drivePathRe.lastIndex = 0;
}

if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  console.error(`${passed} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`PASS weknora-cli run-tests: ${passed} checks`);
