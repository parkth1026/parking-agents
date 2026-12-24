/**
 * Cross-host skill health diagnostics (`pskills doctor [--json]`).
 * Pure Node built-in modules, zero external dependencies.
 * Reusable by CLI, Web UI (`apps/skill-manager`), and self-management skills.
 */

import { existsSync, lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  AGENTS,
  deriveWriteTargets,
  detectAgent,
  detectDuplicateReadRisks,
  displayHomePath,
  resolveAllUniqueLocations,
  resolveDefaultAgentIds,
  resolveLocationInfo,
  userHome,
} from "./agent-registry.mjs";
import { RECEIPT_FILE, STATE_DIR, findDependentLinks, inspect, readReceipt, recordedLinks, retiredRecord } from "./skill-install-copy.mjs";
import { inspectManagedLink } from "./skill-install-mode.mjs";
import { slotId } from "./skill-paths.mjs";
import {
  discoverAvailableRepoSkills,
  effectiveRepoRoot,
  isHostMetadata,
  toResolvedRepoSkill,
} from "./skill-routing.mjs";

function withOptionalEnv(env, fn) {
  if (!env || env === process.env) return fn();
  const prev = {};
  const added = [];
  for (const k of new Set([...Object.keys(process.env), ...Object.keys(env)])) {
    if (Object.hasOwn(process.env, k)) prev[k] = process.env[k];
    else added.push(k);
    if (!Object.hasOwn(env, k) || env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    return fn();
  } finally {
    for (const k of added) delete process.env[k];
    for (const [k, v] of Object.entries(prev)) process.env[k] = v;
  }
}

export function runDoctor(options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const appDirs = options.appDirs;
  const home = options.home ?? userHome(env, platform);
  const regOpts = { platform, env, appDirs };

  return withOptionalEnv(env, () => {
    const wsRoot = effectiveRepoRoot(options.repoRoot);
    const repoSkills = discoverAvailableRepoSkills({ repoRoot: wsRoot, home, allowUnreachable: true });
    const repoSkillByName = new Map(repoSkills.map((s) => [s.name, toResolvedRepoSkill(s, { repoRoot: wsRoot })]));
    const cache = new Map();

    const detectionById = new Map(AGENTS.map((a) => [a.id, detectAgent(a, home, regOpts)]));
    const agents = AGENTS.map((a) => {
      const det = detectionById.get(a.id);
      const writeLocationId = a.writeMode === "shared" ? "shared" : a.ownLocationId;
      return {
        id: a.id,
        name: a.name,
        detected: det.detected,
        signal: det.signal,
        viaEnv: det.viaEnv,
        optIn: Boolean(a.optIn),
        writeMode: a.writeMode,
        writeLocationId,
        targetDisplay: resolveLocationInfo(writeLocationId, home, regOpts).display,
        reads: a.reads,
      };
    });

    const uniqueLocations = resolveAllUniqueLocations(home, regOpts);
    const readableSkillsByLocKey = new Map();
    const sharedPath = resolveLocationInfo("shared", home, regOpts).path;
    const linkedEntries = [];
    const foreignEntries = [];
    const driftedCopies = [];
    const retiredCopies = [];
    const locationSummaries = [];

    for (const loc of uniqueLocations) {
      const primaryLocId = loc.locationIds[0];
      const readableNames = new Map();
      readableSkillsByLocKey.set(loc.key, readableNames);

      const nameFold = (n) => (platform === "win32" || platform === "darwin" ? n.normalize("NFC").toLowerCase() : n.normalize("NFC"));

      if (!existsSync(loc.path)) {
        locationSummaries.push({
          key: loc.key,
          locationIds: loc.locationIds,
          display: loc.display,
          path: loc.path,
          viaEnv: loc.viaEnv,
          shared: loc.shared,
          exists: false,
          counts: { managed: 0, synced: 0, linked: 0, drifted: 0, retired: 0, foreign: 0 },
        });
        continue;
      }

      let synced = 0;
      let linked = 0;
      let drifted = 0;
      let retired = 0;
      let foreignCount = 0;
      const seenNames = new Set();

      for (const entry of readdirSync(loc.path, { withFileTypes: true })) {
        if (isHostMetadata(entry.name)) continue;
        seenNames.add(entry.name);
        const entryPath = join(loc.path, entry.name);
        let lst;
        try {
          lst = lstatSync(entryPath);
        } catch (err) {
          foreignCount += 1;
          foreignEntries.push({
            locationId: primaryLocId,
            locationIds: loc.locationIds,
            display: loc.display,
            path: entryPath,
            name: entry.name,
            entryType: "other",
            kind: "unreadable-entry",
            broken: true,
            reason: err.message,
            linkTarget: null,
            resolvedTarget: null,
            isRepoTarget: false,
          });
          continue;
        }

        if (lst.isSymbolicLink()) {
          const link = inspectManagedLink({ targetRoot: loc.path, name: entry.name, repoRoot: wsRoot, sharedPath });
          const readable = link.healthy || (link.state === "foreign-link" && link.reason === "link/junction");
          if (readable) readableNames.set(nameFold(entry.name), entry.name);
          const row = {
            locationId: primaryLocId,
            locationIds: loc.locationIds,
            display: loc.display,
            path: entryPath,
            name: entry.name,
          };
          if (link.healthy) {
            linked += 1;
            linkedEntries.push({ ...row, state: link.state, linkTarget: link.target, resolvedTarget: link.resolvedTarget });
            continue;
          }
          foreignCount += 1;
          foreignEntries.push({
            ...row,
            entryType: "link",
            kind: link.state === "foreign-link" && !readable ? "broken-link" : link.state,
            broken: !readable,
            reason: link.reason,
            linkTarget: link.linkTarget,
            resolvedTarget: link.target,
            isRepoTarget: link.owned && !link.viaShared,
          });
          continue;
        }

        if (!lst.isDirectory()) {
          foreignCount += 1;
          foreignEntries.push({
            locationId: primaryLocId,
            locationIds: loc.locationIds,
            display: loc.display,
            path: entryPath,
            name: entry.name,
            entryType: "file",
            kind: "loose-file",
            broken: true,
            reason: "loose file",
            linkTarget: null,
            resolvedTarget: null,
            isRepoTarget: false,
          });
          continue;
        }

        const receipt = readReceipt(entryPath, loc.path, entry.name);
        if (!receipt) {
          foreignCount += 1;
          const hasRawReceipt = existsSync(join(entryPath, RECEIPT_FILE));
          const hasSkillMd = existsSync(join(entryPath, "SKILL.md"));
          if (hasSkillMd) readableNames.set(nameFold(entry.name), entry.name);
          foreignEntries.push({
            locationId: primaryLocId,
            locationIds: loc.locationIds,
            display: loc.display,
            path: entryPath,
            name: entry.name,
            entryType: "dir",
            kind: hasSkillMd && !hasRawReceipt ? "foreign-dir" : "no-skill-dir",
            broken: !hasSkillMd || hasRawReceipt,
            reason: hasRawReceipt ? "invalid receipt" : hasSkillMd ? "no receipt" : "missing SKILL.md",
            linkTarget: null,
            resolvedTarget: null,
            isRepoTarget: false,
          });
          continue;
        }

        // Valid managed copy on disk
        readableNames.set(nameFold(entry.name), entry.name);
        const repoSkill = repoSkillByName.get(entry.name) ?? null;
        const st = inspect(loc.path, entry.name, repoSkill, cache, { root: wsRoot });

        if (st.retired) {
          retired += 1;
          const retRec = retiredRecord(receipt.source, entry.name, wsRoot);
          retiredCopies.push({
            locationId: primaryLocId,
            locationIds: loc.locationIds,
            display: loc.display,
            path: st.installDir,
            name: entry.name,
            state: st.state,
            clean: !st.localChanged && !(st.preservedUserFiles?.length > 0),
            localChanged: Boolean(st.localChanged),
            renamedTo: retRec?.renamedTo ?? null,
            source: receipt.source,
            modified: st.modified,
            missingFiles: st.missingFiles,
            unknown: st.unknown,
            preservedUserFiles: st.preservedUserFiles ?? [],
            allowedActions: st.allowedActions,
          });
        } else if (st.state === "synced") {
          synced += 1;
        } else {
          drifted += 1;
          driftedCopies.push({
            locationId: primaryLocId,
            locationIds: loc.locationIds,
            display: loc.display,
            path: st.installDir,
            name: entry.name,
            state: st.state,
            modified: st.modified,
            missingFiles: st.missingFiles,
            unknown: st.unknown,
            sourceChanged: Boolean(st.sourceChanged),
            localChanged: Boolean(st.localChanged),
            allowedActions: st.allowedActions,
            reason:
              st.error ||
              st.publication?.error ||
              (st.sourceMismatch ? `installed from ${receipt.source}` : null) ||
              (st.busy.length ? `busy: ${st.busy.join(", ")}` : null),
          });
        }
      }

      // Check transaction log for missing previously installed managed copies (`install-missing`)
      if (existsSync(join(loc.path, STATE_DIR, "log.jsonl"))) {
        for (const [name, repoSkill] of repoSkillByName.entries()) {
          if (seenNames.has(name)) continue;
          const st = inspect(loc.path, name, repoSkill, cache, { root: wsRoot });
          if (st.state === "install-missing") {
            drifted += 1;
            driftedCopies.push({
              locationId: primaryLocId,
              locationIds: loc.locationIds,
              display: loc.display,
              path: st.installDir,
              name,
              state: "install-missing",
              modified: [],
              missingFiles: [],
              unknown: [],
              sourceChanged: false,
              localChanged: false,
              allowedActions: st.allowedActions,
              reason: "previous installation directory missing on disk",
            });
          }
        }
      }

      locationSummaries.push({
        key: loc.key,
        locationIds: loc.locationIds,
        display: loc.display,
        path: loc.path,
        viaEnv: loc.viaEnv,
        shared: loc.shared,
        exists: true,
        counts: {
          managed: synced + linked + drifted + retired,
          synced,
          linked,
          drifted,
          retired,
          foreign: foreignCount,
        },
      });
    }

    // Links recorded at install time whose host directory is no longer registered, e.g. after CLAUDE_CONFIG_DIR
    // changed. Records that match nothing on disk any more are ignored here and dropped by the next write.
    const scannedSlots = new Set(linkedEntries.concat(foreignEntries).map((e) => slotId(e.path)));
    const orphanRow = (path) => ({
      locationId: "recorded", locationIds: [], display: displayHomePath(dirname(path), home), path, name: basename(path), recorded: true,
    });
    try {
      for (const name of new Set(recordedLinks(sharedPath).map((l) => l.skillName))) {
        const { links, unreachable } = findDependentLinks({ targetRoot: sharedPath, name, home });
        for (const { linkPath, targetRoot, slot } of links) {
          if (scannedSlots.has(slot)) continue;
          const link = inspectManagedLink({ targetRoot, name, repoRoot: wsRoot, sharedPath });
          if (link.healthy) linkedEntries.push({ ...orphanRow(linkPath), state: link.state, linkTarget: link.target, resolvedTarget: link.resolvedTarget });
          else foreignEntries.push({ ...orphanRow(linkPath), entryType: "link", kind: link.state, broken: true, reason: link.reason,
            linkTarget: link.linkTarget, resolvedTarget: link.target, isRepoTarget: false });
        }
        for (const { linkPath, reason } of unreachable) {
          foreignEntries.push({ ...orphanRow(linkPath), entryType: "link", kind: "unreachable-link", broken: true, reason,
            linkTarget: null, resolvedTarget: null, isRepoTarget: false });
        }
      }
    } catch (err) {
      foreignEntries.push({ ...orphanRow(join(sharedPath, STATE_DIR)), entryType: "other", kind: "link-index", broken: true, reason: err.message,
        linkTarget: null, resolvedTarget: null, isRepoTarget: false });
    }

    // Category 1: duplicateReads — (a) route-risk and (b) actual on-disk duplicate skill entries
    const duplicateReads = [];
    const activeAgentIds = resolveDefaultAgentIds(home, regOpts);
    const derivedTargets = deriveWriteTargets(activeAgentIds, home, regOpts);
    for (const risk of detectDuplicateReadRisks(derivedTargets, activeAgentIds, home, regOpts)) {
      duplicateReads.push({
        kind: "route-risk",
        agentId: risk.agentId,
        agentName: risk.agentName,
        agentDetected: Boolean(detectionById.get(risk.agentId)?.detected),
        skillName: null,
        locationIds: risk.locationIds,
        locations: risk.locationIds.map((id) => {
          const info = resolveLocationInfo(id, home, regOpts);
          return { locationId: id, display: info.display, path: info.path };
        }),
      });
    }

    for (const agent of AGENTS) {
      const det = detectionById.get(agent.id);
      const ownInfo = resolveLocationInfo(agent.ownLocationId, home, regOpts);
      if (!det?.detected && !existsSync(ownInfo.path)) continue;

      const readLocs = [];
      const seenKeys = new Set();
      for (const r of agent.reads) {
        if (r.conditional || r.shadowsShared) continue;
        const info = resolveLocationInfo(r.locationId, home, regOpts);
        if (seenKeys.has(info.normalizedKey)) continue;
        seenKeys.add(info.normalizedKey);
        readLocs.push({
          locationId: r.locationId,
          key: info.normalizedKey,
          display: info.display,
          path: info.path,
        });
      }
      if (readLocs.length < 2) continue;

      const hitsByFoldedSkill = new Map();
      for (const rl of readLocs) {
        const namesMap = readableSkillsByLocKey.get(rl.key);
        if (!namesMap) continue;
        for (const [folded, canonical] of namesMap.entries()) {
          let entry = hitsByFoldedSkill.get(folded);
          if (!entry) {
            entry = { skillName: canonical, hits: [] };
            hitsByFoldedSkill.set(folded, entry);
          }
          entry.hits.push(rl);
        }
      }

      for (const { skillName, hits } of [...hitsByFoldedSkill.values()].sort((a, b) =>
        a.skillName.localeCompare(b.skillName),
      )) {
        if (hits.length < 2) continue;
        duplicateReads.push({
          kind: "on-disk",
          agentId: agent.id,
          agentName: agent.name,
          agentDetected: Boolean(det?.detected),
          skillName,
          locationIds: hits.map((h) => h.locationId),
          locations: hits.map((h) => ({ locationId: h.locationId, display: h.display, path: h.path })),
        });
      }
    }

    linkedEntries.sort((a, b) => a.locationId.localeCompare(b.locationId) || a.name.localeCompare(b.name));
    foreignEntries.sort((a, b) => a.locationId.localeCompare(b.locationId) || a.name.localeCompare(b.name));
    driftedCopies.sort((a, b) => a.locationId.localeCompare(b.locationId) || a.name.localeCompare(b.name));
    retiredCopies.sort((a, b) => a.locationId.localeCompare(b.locationId) || a.name.localeCompare(b.name));

    const totalIssues =
      duplicateReads.length + foreignEntries.length + driftedCopies.length + retiredCopies.length;
    const syncedCopies = locationSummaries.reduce((acc, l) => acc + l.counts.synced, 0);

    return {
      schemaVersion: 1,
      ok: totalIssues === 0,
      healthy: totalIssues === 0,
      platform,
      home,
      summary: {
        detectedAgents: agents.filter((a) => a.detected).length,
        totalAgents: agents.length,
        activeLocations: locationSummaries.filter((l) => l.exists).length,
        totalLocations: locationSummaries.length,
        syncedCopies,
        linkedEntries: linkedEntries.length,
        duplicateReads: duplicateReads.length,
        foreignEntries: foreignEntries.length,
        driftedCopies: driftedCopies.length,
        retiredCopies: retiredCopies.length,
        totalIssues,
      },
      agents,
      locations: locationSummaries,
      duplicateReads,
      linkedEntries,
      foreignEntries,
      driftedCopies,
      retiredCopies,
    };
  });
}

export function printDoctorHuman(report) {
  const detectedNames = report.agents.filter((a) => a.detected).map((a) => a.name);
  console.log(
    `Parking Skills Doctor · 平台 ${report.platform} · 已探测宿主 ${report.summary.detectedAgents}/${report.summary.totalAgents}${detectedNames.length ? ` (${detectedNames.join(", ")})` : ""}`,
  );
  console.log(
    `活跃技能目录: ${report.summary.activeLocations}/${report.summary.totalLocations} · 健康同步副本: ${report.summary.syncedCopies} · 受管联接: ${report.summary.linkedEntries}`,
  );

  if (report.healthy) {
    console.log("✔ 未检出重复读取、外来条目、副本漂移或已退役残留。");
    return;
  }

  console.log(
    `\n检出 ${report.summary.totalIssues} 项待关注条目（重复读取 ${report.summary.duplicateReads} / 外来条目 ${report.summary.foreignEntries} / 副本漂移 ${report.summary.driftedCopies} / 退役副本 ${report.summary.retiredCopies}）：`,
  );

  if (report.duplicateReads.length > 0) {
    console.log(`\n[1] 重复读取风险 (${report.duplicateReads.length}):`);
    for (const d of report.duplicateReads) {
      const locs = d.locations.map((l) => l.display).join(" + ");
      if (d.kind === "route-risk") {
        console.log(`  - [路由级] ${d.agentName} (${d.agentId}): 同时扫描 ${locs}`);
      } else {
        console.log(`  - [磁盘重复] ${d.agentName} (${d.agentId}) → ${d.skillName}: 同时存在于 ${locs}`);
      }
    }
  }

  if (report.foreignEntries.length > 0) {
    console.log(`\n[2] 未接管外来条目与软链 (${report.foreignEntries.length}):`);
    for (const f of report.foreignEntries) {
      const flag = f.broken ? "损坏/异常" : "有效";
      console.log(`  - ${f.display}/${f.name} [${f.kind} · ${flag}] (${f.reason})`);
    }
  }

  if (report.driftedCopies.length > 0) {
    console.log(`\n[3] 受管副本漂移 (${report.driftedCopies.length}):`);
    for (const c of report.driftedCopies) {
      console.log(`  - ${c.display}/${c.name} [${c.state}]${c.reason ? ` — ${c.reason}` : ""}`);
    }
  }

  if (report.retiredCopies.length > 0) {
    console.log(`\n[4] 已退役受管副本 (${report.retiredCopies.length}):`);
    for (const r of report.retiredCopies) {
      const note = r.clean ? "无本地修改，可直接卸载" : "含本地修改，建议归档备份后移除";
      const renamed = r.renamedTo ? ` → 已更名为 ${r.renamedTo}` : "";
      console.log(`  - ${r.display}/${r.name} [${r.state}] (${note}${renamed})`);
    }
  }
}
