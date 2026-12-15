import { Worker, parentPort, workerData } from "node:worker_threads";
import { join } from "node:path";
import { fetchCommit, fetchRef, extractTreeAtCommit, normalizeGitUrl } from "./skill-tier1-fetch.mjs";

export function remoteKey(record) {
  return JSON.stringify([normalizeGitUrl(record.url), record.ref || "HEAD"]);
}

export function fetchUpdate(job) {
  const { cacheRoot, url, ref, locked } = job;
  const { bareDir, commit } = fetchRef({ url, ref, cacheRoot });
  const dir = join(cacheRoot, "head");
  extractTreeAtCommit({ bareDir, commit, destDir: dir });
  const unavailable = [];
  for (const sha of locked) {
    try {
      fetchCommit({ url, commit: sha, cacheRoot });
    } catch {
      unavailable.push(sha);
    }
  }
  return { bareDir, commit, dir, unavailable };
}

export function updateJobs(records, root) {
  const jobs = new Map();
  for (const record of records) {
    if (record.kind !== "git") continue;
    let key;
    try {
      key = remoteKey(record);
    } catch {
      continue;
    }
    if (!jobs.has(key)) jobs.set(key, {
      url: record.url, ref: record.ref || "HEAD", cacheRoot: join(root, String(jobs.size)), locked: new Set(),
    });
    for (const skill of record.skills) {
      const sha = skill.commit || record.commit;
      if (sha) jobs.get(key).locked.add(sha);
    }
  }
  return jobs;
}

function fetchInWorker(job) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { updateJob: job } });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("来源查询未返回结果")));
  });
}

if (workerData?.updateJob) {
  try {
    parentPort.postMessage(fetchUpdate(workerData.updateJob));
  } catch {
    parentPort.postMessage({ failed: true });
  }
}

export async function prefetchUpdates(jobs, fetch = fetchInWorker) {
  const queue = jobs.entries();
  const results = new Map();
  async function run() {
    for (const [key, job] of queue) {
      try {
        results.set(key, await fetch(job));
      } catch {
        results.set(key, { failed: true });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, jobs.size) }, run));
  return results;
}
