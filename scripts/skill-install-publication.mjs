import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";

export function safePath(path) {
  return typeof path === "string" && path.split("/").every(part =>
    part && !/[\\:\0]|[. ]$/.test(part) && part.toLowerCase() !== ".skill-receipt.json");
}

function git(root, ...args) {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete env[key];
  return execFileSync("git", ["--no-optional-locks", "--literal-pathspecs", ...args], {
    cwd: root, env, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
}

function once(cache, key, read) {
  if (!cache.has(key)) cache.set(key, read());
  return cache.get(key);
}

function listing(root) {
  const [top, head] = git(root, "rev-parse", "--show-toplevel", "--verify", "HEAD").trim().split(/\r?\n/);
  if (!top || relative(root, top) || !head) throw Error("unexpected Git root or HEAD");
  const tracked = git(root, "ls-files", "-z", "--cached", "--", "skills").split("\0").filter(Boolean);
  const changes = git(root, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", "skills").split("\0");
  return { tracked, changes, head };
}

export function regular(root, path, allowDeleted) {
  if (!safePath(path)) throw Error("unsafe publication path: " + path);
  const parts = path.split("/");
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    const st = lstatSync(current, { throwIfNoEntry: false });
    if (!st && allowDeleted) return false;
    if (!st || st.isSymbolicLink() || !(current === join(root, path) ? st.isFile() : st.isDirectory()))
      throw Error("missing or non-regular publication entry: " + path);
  }
  return true;
}

// A distribution supplies skill.manifest (relative paths) or config/skill-manifest.json
// mapping each repo-relative skill directory to its relative file list.
export function publication(skill, cache = new Map()) {
  const { dir, source, manifest, includeUntracked = [], excludeUntracked = [] } = skill;
  const meta = { sourceRef: skill.sourceRef, upstreamHash: skill.upstreamHash ?? null,
    rulesHash: skill.rulesHash ?? null, untracked: [], dirty: [], pending: [] };
  if (skill.tag !== undefined) meta.tag = skill.tag;
  let paths = manifest;
  let gitTree = false;
  if (source.startsWith("parking-agents:")) {
    const rel = source.slice("parking-agents:".length);
    if (!safePath(rel)) throw Error("unsafe source identifier");
    if (skill.tier !== 1) {
      const root = resolve(dir, ...rel.split("/").map(() => ".."));
      if (relative(root, resolve(dir)).split(sep).join("/") !== rel) throw Error("source directory mismatch");
      if (rel.startsWith("skills/third-party/")) {
        const lock = once(cache, "lock:" + root, () => JSON.parse(readFileSync(join(root, "config/upstream-skills.lock.json"), "utf8")));
        const record = lock.sources[rel.split("/")[2]];
        if (!record?.commit || !record.generatorHash || !record.configHash) throw Error("missing upstream lock");
        meta.sourceRef = record.commit;
        meta.tag = record.tag ?? null;
        meta.upstreamHash = record.commit;
        meta.rulesHash = createHash("sha256").update(JSON.stringify([
          record.adapterVersion, record.generatorHash, record.configHash,
        ])).digest("hex");
        paths = Object.keys(record.files).filter(p => p.startsWith(rel + "/")).map(p => p.slice(rel.length + 1));
        meta.digests = new Map(paths.map(p => [p, record.files[rel + "/" + p]]));
      } else {
        let gitListing = null;
        const hasDotGit = existsSync(join(root, ".git"));
        if (hasDotGit) {
          gitListing = once(cache, "git:" + root, () => {
            try {
              return listing(root);
            } catch (err) {
              if (err?.code === "ENOENT") return null;
              throw err;
            }
          });
        }
        if (gitListing) {
          gitTree = true;
          const { tracked, changes, head } = gitListing;
          meta.sourceRef = head;
          paths = tracked.filter(p => p.startsWith(rel + "/")).map(p => p.slice(rel.length + 1));
          for (const row of changes) {
            if (!row.slice(3).startsWith(rel + "/")) continue;
            const p = row.slice(4 + rel.length);
            if (row.startsWith("??")) meta.untracked.push(p);
            else meta.dirty.push(p);
          }
          if (![includeUntracked, excludeUntracked].every(list => Array.isArray(list) && list.every(p => meta.untracked.includes(p))) ||
              includeUntracked.some(p => excludeUntracked.includes(p)))
            throw Error("invalid untracked selection");
          meta.included = meta.untracked.filter(p => includeUntracked.includes(p) || skill.previousIncludes?.includes(p));
          meta.excluded = meta.untracked.filter(p => !meta.included.includes(p) &&
            (excludeUntracked.includes(p) || skill.previousExcludes?.includes(p)));
          for (const old of skill.previousIncludes ?? []) {
            if (!paths.includes(old) && !meta.included.includes(old) && regular(dir, old, true))
              throw Error("previously included file is no longer publishable: " + old);
          }
          paths.push(...meta.included);
          meta.pending = meta.untracked.filter(p => !meta.included.includes(p) && !meta.excluded.includes(p));
        } else if (!paths) {
          const file = join(root, "config/skill-manifest.json");
          if (!existsSync(file)) throw Error("no Git checkout or distribution manifest");
          if (hasDotGit) meta.fallback = "manifest";
          const table = once(cache, "manifest:" + root, () => JSON.parse(readFileSync(file, "utf8")));
          paths = table?.[rel];
        }
      }
      if (!paths) throw Error("no publication manifest for " + rel);
    }
  }
  if (paths !== undefined) {
    if (!Array.isArray(paths) || new Set(paths).size !== paths.length) throw Error("invalid publication manifest");
    meta.paths = paths.filter(p => regular(dir, p, gitTree));
  }
  return meta;
}
