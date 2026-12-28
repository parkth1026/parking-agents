#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SKILL_DIR = path.dirname(SCRIPT_DIR);
const FULL_CUSTOM_MARKER = '<!-- ANTI_AI_WRITING_CUSTOM_FULL_V2 -->';
const SKILL_EOF_MARKER = '<!-- ANTI_AI_WRITING_SKILL_EOF -->';

function fail(message) {
  throw new Error(message);
}

function readUtf8(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
}

function resolveCustomizationSource(skillDir) {
  const customPath = path.join(skillDir, 'skill-customized.md');
  const skillPath = path.join(skillDir, 'SKILL.md');

  if (fs.existsSync(customPath)) {
    const custom = readUtf8(customPath);
    if (custom.trim() !== '') {
      if (!custom.includes(FULL_CUSTOM_MARKER) || !custom.includes(SKILL_EOF_MARKER)) {
        fail('Guided script output requires a complete V2 skill-customized.md. Keep older customized files on the documented manual workflow.');
      }
      return { name: 'skill-customized.md', text: custom };
    }
  }

  const skill = readUtf8(skillPath);
  if (!skill.includes(SKILL_EOF_MARKER)) fail(`SKILL.md is missing ${SKILL_EOF_MARKER}`);
  return { name: 'SKILL.md', text: skill };
}

function parseNumberedSections(text) {
  const headingPattern = /^(##|###)\s+([1-8](?:\.\d+)?)(?:\.)?\s+(.+?)\s*$/gmu;
  const allHeadingPattern = /^(##|###)\s+.+?\s*$/gmu;
  const allHeadings = [...text.matchAll(allHeadingPattern)].map((match) => ({
    level: match[1].length,
    start: match.index
  }));
  const headings = [...text.matchAll(headingPattern)].map((match) => ({
    level: match[1].length,
    id: match[2],
    title: match[3],
    start: match.index,
    bodyStart: match.index + match[0].length
  }));

  const topLevel = headings.filter((heading) => heading.level === 2);
  for (const section of ['1', '2', '3', '4', '5', '6', '7', '8']) {
    const matches = topLevel.filter((heading) => heading.id === section);
    if (matches.length !== 1) fail(`Active customization source must contain exactly one Section ${section}.`);
  }

  return headings.map((heading) => {
    const next = allHeadings.find(
      (candidate) => candidate.start > heading.start && candidate.level <= heading.level
    );
    const end = next?.start ?? text.indexOf(SKILL_EOF_MARKER, heading.bodyStart);
    if (end < 0) fail(`Could not find the end of Section ${heading.id}.`);
    return {
      ...heading,
      body: text.slice(heading.bodyStart, end).trim()
    };
  });
}

function subsectionsFor(headings, sectionId) {
  return headings.filter((heading) => heading.level === 3 && heading.id.startsWith(`${sectionId}.`));
}

function flowFor(headings) {
  const flow = [];
  for (const sectionId of ['1', '2', '3', '4', '5', '6', '7']) {
    const children = subsectionsFor(headings, sectionId);
    if (children.length === 0) {
      flow.push(sectionId);
    } else {
      flow.push(sectionId, ...children.map((heading) => heading.id));
    }
  }
  flow.push('8');
  return flow;
}

function marker(kind, id, source, position) {
  const sourcePart = source ? ` source=${source}` : '';
  return `<!-- ANTI_AI_CUSTOMIZATION_${kind}_${position} id=${id}${sourcePart} -->`;
}

export function buildPlan(skillDir = DEFAULT_SKILL_DIR) {
  const source = resolveCustomizationSource(skillDir);
  const headings = parseNumberedSections(source.text);
  const titles = new Map(headings.filter((heading) => heading.level === 2).map((heading) => [heading.id, heading.title]));
  const numbered = [...titles.entries()].map(([id, title]) => `${id}. ${title}`).join('\n');

  return [
    marker('PLAN', 'opening', source.name, 'BEGIN'),
    '我会带你逐节定制这个中文去 AI 味写作规则。',
    '',
    '通常需要 15 到 25 分钟。一共有 8 个定制步骤：',
    '',
    numbered,
    '',
    '每一步都会先展示完整的当前规则，再问你要不要修改。包含小节的部分会按 3.1、3.2 这样的编号逐个展示，不会合并或概括。',
    '',
    '现在开始吗？',
    marker('PLAN', 'opening', null, 'END')
  ].join('\n');
}

export function buildStep(stepId, skillDir = DEFAULT_SKILL_DIR) {
  const source = resolveCustomizationSource(skillDir);
  const headings = parseNumberedSections(source.text);
  const heading = headings.find((candidate) => candidate.id === stepId);
  if (!heading) fail(`Unknown customization step: ${stepId}`);

  if (stepId === '8') {
    return [
      marker('STEP', stepId, source.name, 'BEGIN'),
      '最后一步：其他你想补充的偏好。',
      '',
      '你有没有想让这个规则记住的偏好、风格描述、例子、参考或特别讨厌的表达？',
      marker('STEP', stepId, null, 'END')
    ].join('\n');
  }

  if (heading.level === 2) {
    const children = subsectionsFor(headings, stepId);
    if (children.length > 0) {
      const introEnd = children[0].start;
      const intro = source.text.slice(heading.bodyStart, introEnd).trim();
      const childList = children.map((child) => `${child.id} ${child.title}`).join('\n');
      return [
        marker('OVERVIEW', stepId, source.name, 'BEGIN'),
        `第 ${stepId} 节：${heading.title}`,
        ...(intro ? ['', intro] : []),
        '',
        '这一节包括：',
        '',
        childList,
        '',
        '现在开始这一节吗？',
        marker('OVERVIEW', stepId, null, 'END')
      ].join('\n');
    }
  }

  return [
    marker('STEP', stepId, source.name, 'BEGIN'),
    `第 ${stepId} 节：${heading.title}`,
    '',
    '当前规则：',
    '',
    '---',
    '',
    heading.body,
    '',
    '---',
    '',
    '这里有什么要添加、删除或修改的吗？',
    marker('STEP', stepId, null, 'END')
  ].join('\n');
}

export function buildNext(currentId, skillDir = DEFAULT_SKILL_DIR) {
  const source = resolveCustomizationSource(skillDir);
  const headings = parseNumberedSections(source.text);
  const flow = flowFor(headings);
  const index = flow.indexOf(currentId);
  if (index < 0) fail(`Unknown current customization step: ${currentId}`);
  if (index === flow.length - 1) fail('The customization flow is already at its final step.');
  return buildStep(flow[index + 1], skillDir);
}

export function buildSequence(skillDir = DEFAULT_SKILL_DIR) {
  const source = resolveCustomizationSource(skillDir);
  const headings = parseNumberedSections(source.text);
  return flowFor(headings).join('\n');
}

function usage() {
  return [
    'Usage:',
    '  node scripts/print-customization.mjs --plan',
    '  node scripts/print-customization.mjs --step <section-or-subsection>',
    '  node scripts/print-customization.mjs --next <current-section-or-subsection>',
    '  node scripts/print-customization.mjs --sequence'
  ].join('\n');
}

function main(argv) {
  const [command, value, ...extra] = argv;
  if (extra.length > 0) fail(usage());
  if (command === '--plan' && value === undefined) return buildPlan();
  if (command === '--step' && value) return buildStep(value);
  if (command === '--next' && value) return buildNext(value);
  if (command === '--sequence' && value === undefined) return buildSequence();
  fail(usage());
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${main(process.argv.slice(2))}\n`);
  } catch (error) {
    process.stderr.write(`ERROR: ${error.message}\n`);
    process.exitCode = 1;
  }
}
