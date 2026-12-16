import { isBody, layers } from './corpus.mjs';

const csv = rows => '\uFEFF' + rows.map(row => row.map(value => {
  const s = String(value);
  return '"' + (/^\s*[=+\-@]|^[\r\n\t]/.test(s) ? "'" : '') + s.replaceAll('"','""') + '"';
}).join(',')).join('\r\n') + '\r\n';

const table = rows => [rows[0], rows[0].map(() => '---'), ...rows.slice(1)]
  .map(row => '| ' + row.map(s => String(s).replaceAll('|', '\\|').replaceAll('<','&lt;')).join(' | ') + ' |').join('\n');

function methods(data) {
  return data.methods.map((m, i) => {
    const t = data.terms.find(t => t.name === m.term);
    return ['## ' + (i + 1) + '. ' + t.name + ' (' + t.zh + ')',
      '解决的问题　' + m.problem, '适用条件　' + m.when, '执行　' + m.action,
      '验证　' + m.verify, '不适用　' + m.avoid, '依据　' + m.file + ':' + m.line].join('\n\n');
  }).join('\n\n');
}

export function render(data) {
  const {files, terms, draft} = data;
  const out = {'index.json': JSON.stringify(data, null, 2) + '\n'};
  const documents = files.filter(f => isBody(f.layer)).length;
  const summary = ['# 仓库术语分析', '扫描 ' + files.length + ' 份文本，其中正文 ' + documents + ' 份。跳过 ' + data.skipped.length + ' 项，目录按一项计。清单见 index.json。'];
  if (!terms) {
    out['candidates.csv'] = csv([['候选写法','正文文件数','首次文件','行号'], ...data.candidates.map(c => [c.name,c.documents,c.file,c.line])]);
    summary.push('候选 ' + data.candidates.length + ' 项。仅从正文标题、强调、行内代码和缩写中选取，未做语义分类。');
  } else {
    const found = terms.filter(t => t.hits);
    const core = found.filter(t => t.kind === 'term');
    const matrix = [['领域','术语数','正文术语','正文覆盖','单篇术语','仅正文外']];
    for (const domain of new Set(core.map(t => t.domain))) {
      const group = core.filter(t => t.domain === domain);
      const coverage = new Set(group.flatMap(t => t.evidence.filter(r => isBody(r.layer)).map(r => r.file)));
      matrix.push([domain, group.length, group.filter(t => t.documents).length, coverage.size, group.filter(t => t.scope === 'single').length, group.filter(t => !t.documents).length]);
    }
    const counts = layers.map(layer => {
      const inLayer = t => t.evidence.some(e => e.layer === layer);
      return [layer, files.filter(f => f.layer === layer).length, found.filter(inLayer).length, core.filter(inLayer).length];
    });
    summary.push('命中 ' + found.length + ' 项。专业术语 ' + core.length + ' 项，语境词 ' + found.filter(t => t.kind === 'context').length + ' 项，专名 ' + found.filter(t => t.kind === 'proper').length + ' 项。另有 ' + (terms.length - found.length) + ' 项未命中。');
    summary.push('## 专业术语分布', table(matrix), '## 来源分布', table([['来源','文件数','全部词条','专业术语'], ...counts]));
    summary.push('正文覆盖按文件去重。一次命中可包含复合词和单词。跨行、跨层或跨领域不可直接相加。词形命中不能证明实现或方法有效。');
    const ranked = terms.slice().sort((a,b) => b.documents - a.documents || b.bodyHits - a.bodyHits);
    out['terms.csv'] = csv([['词条','中文','领域','类型','分布','正文文件数','正文次数','全部文件数','全部次数',...layers],
      ...ranked.map(t => [t.name,t.zh,t.domain,t.kind,t.scope,t.documents,t.bodyHits,t.evidence.length,t.hits,...layers.map(g => t.evidence.filter(e => e.layer === g).length)])]);
    out['evidence.csv'] = csv([['词条','相对文件','来源','首次行号','实际写法','次数','首次摘录'],
      ...ranked.flatMap(t => t.evidence.map(e => [t.name,e.file,e.layer,e.line,e.spelling,e.hits,e.excerpt]))]);
    if (data.methods.length) summary.push('# 方法建议', '已核对引文位置。动作、反例与验收是根据原文提出的建议，尚未验证迁移效果。', methods(data));
    if (draft) {
      out['draft.md'] = ['---','name: ' + draft.name,'description: ' + JSON.stringify(draft.description),'---','',
        '# ' + draft.goal, '', methods(data),'','## 验证用例（待执行）','', '1. ' + draft.positive,'2. ' + draft.negative,''].join('\n');
    }
  }
  out['report.md'] = summary.join('\n\n') + '\n';
  return out;
}
