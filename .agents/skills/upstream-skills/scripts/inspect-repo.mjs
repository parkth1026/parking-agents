#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { defaultWorkspace, gitEnv, readSnapshot } from '../../../../scripts/upstream/sync.mjs';
import { convert } from '../../../../scripts/upstream/adapters.mjs';
import { discoverSkills } from '../../../../scripts/skill-links.mjs';

const help = `Usage:
  node .agents/skills/upstream-skills/scripts/inspect-repo.mjs --repo <https-url-or-local-git-dir> [options]

Options:
  --id <source-id>         Override inferred source ID (lowercase a-z0-9-)
  --ref <tag-or-commit>    Git ref to inspect (default: latest semver tag if present, else HEAD)
  --subdir <dir>           Subtree inside repository (default: .)
  --skills-root <dir>      Skill directory relative to subdir (default: inferred from SKILL.md paths)
  --skill-depth <n>        Segments per skill ID below skillsRoot (default: inferred, usually 1)
  --paths <p1,p2,...>      Comma-separated paths relative to subdir to scope the snapshot
  --exclude <p1,p2,...>    Comma-separated file paths relative to subdir to exclude
  --workspace <dir>        Target workspace for clash checks (default: this repository)`;

function parseArgs(argv) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log(help);
    process.exit(0);
  }
  const allowed = new Set(['repo', 'id', 'ref', 'subdir', 'skills-root', 'skill-depth', 'paths', 'exclude', 'workspace']);
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const raw = argv[i];
    const key = raw?.replace(/^--/, '');
    if (!raw?.startsWith('--') || !allowed.has(key) || !argv[i + 1] || argv[i + 1].startsWith('--') || Object.hasOwn(out, key)) {
      throw new Error(`Invalid argument: ${raw}`);
    }
    out[key] = argv[i + 1];
  }
  if (!out.repo) throw new Error('--repo is required');
  return out;
}

function normalizeUrl(repoArg) {
  if (/^https:\/\/[^\s]+$/.test(repoArg)) {
    const clean = repoArg.replace(/\/+$/, '');
    return clean.endsWith('.git') ? clean : `${clean}.git`;
  }
  return null;
}

function inferId(url, subdir) {
  if (subdir && subdir !== '.') return path.posix.basename(subdir).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  const base = url.replace(/\.git$/, '').split('/').pop() ?? 'source';
  return base.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
}

function inferLayout(allPaths, rootLicense, explicitSkillsRoot, explicitDepth) {
  const skillMds = allPaths.filter(p => path.posix.basename(p) === 'SKILL.md' && !p.startsWith('.github/') && !p.startsWith('.agents/'));
  if (explicitSkillsRoot) {
    const depth = explicitDepth ? Number(explicitDepth) : 1;
    return { skillsRoot: explicitSkillsRoot, skillDepth: depth, skillMds };
  }
  if (skillMds.includes('SKILL.md')) {
    return { skillsRoot: '.', skillDepth: 1, skillMds };
  }
  const underSkills = skillMds.filter(p => p.startsWith('skills/'));
  if (underSkills.length) {
    const segs = underSkills[0].split('/').length - 2; // skills/<...>/SKILL.md
    return { skillsRoot: 'skills', skillDepth: explicitDepth ? Number(explicitDepth) : Math.max(1, segs), skillMds };
  }
  const underClaude = skillMds.filter(p => p.startsWith('.claude/skills/'));
  if (underClaude.length) {
    return { skillsRoot: '.claude/skills', skillDepth: explicitDepth ? Number(explicitDepth) : 1, skillMds };
  }
  if (skillMds.length) {
    const dir = path.posix.dirname(path.posix.dirname(skillMds[0]));
    return { skillsRoot: dir === '.' ? '.' : dir, skillDepth: explicitDepth ? Number(explicitDepth) : 1, skillMds };
  }
  return { skillsRoot: 'skills', skillDepth: 1, skillMds };
}

function defaultPathsFor(allPaths, skillsRoot, rootLicense) {
  if (skillsRoot === '.') {
    const topDirs = new Set(allPaths.map(p => p.split('/')[0]));
    const wanted = ['SKILL.md', 'references', 'scripts', 'assets', 'guides', 'rules'].filter(p => allPaths.includes(p) || topDirs.has(p));
    if (rootLicense) wanted.push(rootLicense);
    return wanted;
  }
  const wanted = [skillsRoot];
  if (rootLicense) wanted.push(rootLicense);
  return wanted;
}

try {
  const opts = parseArgs(process.argv.slice(2));
  const workspace = path.resolve(opts.workspace ?? defaultWorkspace);
  const subdir = opts.subdir ?? '.';
  let sourceRoot;
  let url = normalizeUrl(opts.repo);
  let tempDir = null;

  try {
    if (url) {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-inspect-'));
      sourceRoot = path.join(tempDir, 'repo.git');
      execFileSync('git', ['clone', '--bare', '--filter=blob:none', url, sourceRoot], { env: gitEnv, stdio: 'pipe', windowsHide: true });
    } else {
      sourceRoot = path.resolve(opts.repo);
      url = execFileSync('git', ['-C', sourceRoot, 'remote', 'get-url', 'origin'], { env: gitEnv, encoding: 'utf8', windowsHide: true }).trim();
    }

    const mergedTags = execFileSync('git', ['-C', sourceRoot, 'tag', '--merged', 'HEAD', '--sort=-v:refname'], { env: gitEnv, encoding: 'utf8', windowsHide: true })
      .split('\n').map(s => s.trim()).filter(Boolean);
    const allTags = execFileSync('git', ['-C', sourceRoot, 'tag', '--sort=-v:refname'], { env: gitEnv, encoding: 'utf8', windowsHide: true })
      .split('\n').map(s => s.trim()).filter(Boolean);
    const tags = mergedTags.length ? mergedTags : allTags;
    const semverTags = tags.filter(n => /(?:^|[@/])v?\d+\.\d+\.\d+$/.test(n));
    const chosenRef = opts.ref ?? semverTags[0] ?? 'HEAD';
    const commit = execFileSync('git', ['-C', sourceRoot, 'rev-parse', '--verify', `${chosenRef}^{commit}`], { env: gitEnv, encoding: 'utf8', windowsHide: true }).trim();
    const committedAt = execFileSync('git', ['-C', sourceRoot, 'show', '-s', '--format=%cI', commit], { env: gitEnv, encoding: 'utf8', windowsHide: true }).trim();

    const prefix = subdir === '.' ? '' : `${subdir}/`;
    const treeArgs = ['--literal-pathspecs', 'ls-tree', '-rz', '--name-only', '--full-tree', commit];
    if (prefix) treeArgs.push('--', subdir);
    const allPaths = execFileSync('git', ['-C', sourceRoot, ...treeArgs], { env: gitEnv, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
      .split('\0').filter(Boolean).map(p => p.slice(prefix.length));

    const rootLicense = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].find(p => allPaths.includes(p)) ?? null;
    const manifests = allPaths.filter(p => /(^|\/)(plugin|marketplace)\.json$/i.test(p));
    const { skillsRoot, skillDepth, skillMds } = inferLayout(allPaths, rootLicense, opts['skills-root'], opts['skill-depth']);
    const scopedPaths = opts.paths ? opts.paths.split(',').map(s => s.trim()).filter(Boolean) : defaultPathsFor(allPaths, skillsRoot, rootLicense);
    const exclude = opts.exclude ? opts.exclude.split(',').map(s => s.trim()).filter(Boolean) : undefined;
    const sourceId = opts.id ?? inferId(url, subdir);

    const candidate = {
      url,
      subdir,
      ...(scopedPaths.length ? { paths: scopedPaths } : {}),
      ref: commit,
      ...(skillsRoot !== 'skills' ? { skillsRoot } : {}),
      ...(skillsRoot !== '.' && skillDepth !== 1 ? { skillDepth } : {}),
      ...(exclude?.length ? { exclude } : {}),
      archive: `third-party/upstream/${sourceId}`,
      target: `skills/third-party/${sourceId}`,
      reviewedSlashTokens: {},
      limitations: []
    };

    const snapshot = readSnapshot(sourceRoot, candidate, commit);
    const files = new Map(snapshot.files);
    for (const p of exclude ?? []) files.delete(p);
    const converted = convert(candidate, files);

    const slashContexts = {};
    for (const token of converted.report.externalCommands) {
      const hits = [];
      const re = new RegExp(`(?<![\\w/:.-])\\/${token}(?=[\\s\`),.!?\\]]|$)`);
      for (const [p, buf] of files) {
        if (!/\.(md|mdc)$/i.test(p)) continue;
        const lines = buf.toString('utf8').split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (re.test(line) && hits.length < 3) hits.push(`${p}:${idx + 1}: ${line.trim().slice(0, 120)}`);
        });
      }
      slashContexts[token] = hits;
    }

    const existing = discoverSkills(path.join(workspace, 'skills'));
    const clashes = converted.report.selected.flatMap(sel =>
      existing
        .filter(e => e.name.toLowerCase() === sel.name.toLowerCase())
        .map(e => ({ name: sel.name, existingPath: path.relative(workspace, e.dir).replace(/\\/g, '/') }))
        .filter(c => !c.existingPath.startsWith(`${candidate.target}/`))
    );

    const dotfiles = [...files.keys()].filter(p => /(^|\/)\./.test(p) && !p.startsWith('.claude/skills/'));
    const unresolvedReferences = converted.report.references.filter(edge => !converted.outputs.has(edge.to));

    console.log(JSON.stringify({
      sourceId,
      url,
      requestedRef: chosenRef,
      resolvedCommit: commit,
      detectedTag: snapshot.tag,
      committedAt,
      latestSemverTags: semverTags.slice(0, 5),
      allSkillFilesInSubdir: skillMds,
      pluginManifests: manifests,
      rootLicense,
      scopedFileCount: files.size,
      selectedSkills: converted.report.selected,
      unselectedSkills: converted.report.unselected,
      dotfilesInScope: dotfiles,
      slashTokensToReview: slashContexts,
      unresolvedReferences,
      installClashes: clashes,
      candidateConfig: candidate
    }, null, 2));
  } finally {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  }
} catch (error) {
  console.error(`FAIL: ${error.message}`);
  process.exitCode = 1;
}
