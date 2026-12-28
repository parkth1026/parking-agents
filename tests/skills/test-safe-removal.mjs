import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveLocationInfo } from "../../scripts/agent-registry.mjs";
import {
  RECEIPT_FILE,
  STATE_DIR,
  adoptSkill,
  inspect,
  inspectForeign,
  installLink,
  installSkill,
  recordedLinks,
  resolveSkillDir,
} from "../../scripts/skill-install-copy.mjs";
import {
  archiveManagedEntry,
  detachFanoutLinks,
  findSharedReaders,
  isRemovalStateConflictError,
  removeLocationEntries,
  removeManagedEntry,
} from "../../scripts/skill-removal.mjs";
import { uninstallBatch } from "../../scripts/skill-install-batch.mjs";
import { pinTargetDirectories } from "../../scripts/skill-confirmation.mjs";

const dirLinkType = process.platform === "win32" ? "junction" : "dir";

function makeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "safe-removal-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  const home = join(root, "home");
  const skillDir = join(repo, "skills", "pub", "alpha");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, "SKILL.md"), "---\nname: alpha\ndescription: test skill\n---\n# alpha\n");
  const shared = resolveLocationInfo("shared", home).path;
  const claude = resolveLocationInfo("claude", home).path;
  mkdirSync(shared, { recursive: true });
  mkdirSync(claude, { recursive: true });
  return { root, repo, home, skillDir, shared, claude };
}

function withLiveLock(targetRoot, fn) {
  const lockDir = join(targetRoot, STATE_DIR, "lock");
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, `${process.pid}-test-12345678`), "");
  try {
    return fn();
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

function installSharedCopyWithFanout({ repo, home, skillDir, shared, claude, name = "alpha" }) {
  const skill = resolveSkillDir(skillDir, { name, root: repo, manifest: ["SKILL.md"] });
  const installed = installSkill({ targetRoot: shared, skill, mode: "install", root: repo });
  assert.equal(installed.action, "installed", JSON.stringify(installed));
  const linked = installLink({
    targetRoot: claude,
    name,
    destination: join(shared, name),
    current: { kind: "absent" },
    canonicalRoot: shared,
    root: repo,
  });
  assert.equal(linked.action, "linked");
  return { skill };
}

test("removeManagedEntry: promotes fan-out link on shared copy removal and rejects live lock with installer_lock without touching hosts", (t) => {
  const fx = makeFixture(t);
  const { skill } = installSharedCopyWithFanout(fx);
  const claudeAlpha = join(fx.claude, "alpha");
  const sharedAlpha = join(fx.shared, "alpha");

  withLiveLock(fx.shared, () => {
    assert.throws(
      () =>
        removeManagedEntry({
          targetRoot: fx.shared,
          name: "alpha",
          skill,
          root: fx.repo,
          home: fx.home,
        }),
      (err) => {
        assert.equal(err.code, "installer_lock");
        assert.equal(isRemovalStateConflictError(err), true);
        return true;
      },
    );
  });
  assert.ok(lstatSync(claudeAlpha).isSymbolicLink(), "live lock must leave fan-out host untouched");
  assert.ok(existsSync(join(sharedAlpha, RECEIPT_FILE)), "live lock must keep shared copy intact");

  const res = removeManagedEntry({
    targetRoot: fx.shared,
    name: "alpha",
    skill,
    root: fx.repo,
    home: fx.home,
  });
  assert.equal(res.outcome, "removed");
  assert.equal(res.kind, "copy");
  assert.equal(res.materialized.length, 1);
  assert.equal(res.materialized[0].becomes, "independent-copy");
  assert.equal(existsSync(sharedAlpha), false, "shared copy removed");
  assert.equal(lstatSync(claudeAlpha).isSymbolicLink(), false, "claude link promoted to real directory");
  assert.ok(existsSync(join(claudeAlpha, RECEIPT_FILE)), "promoted copy carries receipt");
});

test("detachFanoutLinks: handles broken and foreign symlinks in shared without crashing or re-linking to foreign targets", (t) => {
  const fx = makeFixture(t);

  // Case 1: broken managed symlink in shared
  const danglingRepoTarget = join(fx.repo, "skills", "pub", "gone-skill");
  const sharedBroken = join(fx.shared, "gone-skill");
  const claudeBroken = join(fx.claude, "gone-skill");
  symlinkSync(danglingRepoTarget, sharedBroken, dirLinkType);
  symlinkSync(sharedBroken, claudeBroken, dirLinkType);

  const brokenRes = detachFanoutLinks({ name: "gone-skill", home: fx.home, root: fx.repo });
  assert.equal(brokenRes.materialized.length, 0);
  assert.ok(brokenRes.blocked, "broken shared symlink blocks detachment instead of crashing");
  assert.ok(lstatSync(claudeBroken).isSymbolicLink(), "claude link untouched on blocked detach");

  // Case 2: foreign symlink in shared pointing outside repo
  const foreignTarget = join(fx.root, "outside-skill");
  mkdirSync(foreignTarget, { recursive: true });
  writeFileSync(join(foreignTarget, "SKILL.md"), "---\nname: ext-link\n---\n# ext\n");
  const sharedForeign = join(fx.shared, "ext-link");
  const claudeForeign = join(fx.claude, "ext-link");
  symlinkSync(foreignTarget, sharedForeign, dirLinkType);
  symlinkSync(sharedForeign, claudeForeign, dirLinkType);

  const foreignRes = detachFanoutLinks({ name: "ext-link", home: fx.home, root: fx.repo });
  assert.equal(foreignRes.materialized.length, 0);
  assert.ok(foreignRes.blocked, "foreign shared symlink blocks detachment");
  assert.equal(realpathSync(claudeForeign), realpathSync(foreignTarget));
  assert.ok(lstatSync(claudeForeign).isSymbolicLink(), "claude link must not be rewritten to foreign target directly");
});

test("archiveManagedEntry: rejects fan-out readers with 409, maps live lock to 409, and archives once readers are gone", (t) => {
  const fx = makeFixture(t);
  const localDir = join(fx.shared, "local-one");
  mkdirSync(localDir, { recursive: true });
  writeFileSync(join(localDir, "SKILL.md"), "---\nname: local-one\n---\n# local\n");
  const foreign = inspectForeign(fx.shared, "local-one");
  const adopted = adoptSkill({ targetRoot: fx.shared, name: "local-one", expectedPreview: foreign.preview });
  assert.equal(adopted.action, "adopted");

  // Create local edit and fan-out reader in claude
  writeFileSync(join(localDir, "SKILL.md"), "---\nname: local-one\n---\n# edited locally\n");
  const linked = installLink({
    targetRoot: fx.claude,
    name: "local-one",
    destination: localDir,
    current: { kind: "absent" },
    canonicalRoot: fx.shared,
    root: fx.repo,
  });
  assert.equal(linked.action, "linked");

  const st = inspect(fx.shared, "local-one", null, undefined, { root: fx.repo });
  const readers = findSharedReaders({ name: "local-one", home: fx.home });
  assert.equal(readers.links.length, 1);

  // Pre-lock rejection with confirmedReaders
  assert.throws(
    () =>
      archiveManagedEntry({
        targetRoot: fx.shared,
        name: "local-one",
        expectedPreview: st.preview,
        confirmedReaders: readers,
        root: fx.repo,
        home: fx.home,
      }),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, "conflict");
      assert.match(err.message, /仍联接此共享副本，请先移除这些联接/);
      return true;
    },
  );
  // Under-lock rejection even when caller omits confirmedReaders
  assert.throws(
    () =>
      archiveManagedEntry({
        targetRoot: fx.shared,
        name: "local-one",
        expectedPreview: st.preview,
        root: fx.repo,
        home: fx.home,
      }),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, "conflict");
      assert.match(err.message, /仍联接此共享副本，请先移除这些联接/);
      return true;
    },
  );
  assert.ok(existsSync(localDir), "shared copy preserved when archive rejected");
  assert.ok(lstatSync(join(fx.claude, "local-one")).isSymbolicLink(), "fan-out link preserved when archive rejected");

  // Remove fan-out link, then verify live lock maps to 409 conflict
  const unlinkRes = removeManagedEntry({
    targetRoot: fx.claude,
    name: "local-one",
    root: fx.repo,
    home: fx.home,
  });
  assert.equal(unlinkRes.outcome, "removed");

  withLiveLock(fx.shared, () => {
    assert.throws(
      () =>
        archiveManagedEntry({
          targetRoot: fx.shared,
          name: "local-one",
          expectedPreview: st.preview,
          root: fx.repo,
          home: fx.home,
        }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, "conflict");
        return true;
      },
    );
  });

  // Without lock or readers, archive succeeds
  const backupDest = join(fx.root, "archived-local-one");
  const archived = archiveManagedEntry({
    targetRoot: fx.shared,
    name: "local-one",
    expectedPreview: st.preview,
    backupDest,
    root: fx.repo,
    home: fx.home,
  });
  assert.equal(archived.action, "archived");
  assert.equal(existsSync(localDir), false);
  assert.match(readFileSync(join(archived.backup, "SKILL.md"), "utf8"), /edited locally/);
});

test("removeLocationEntries: maps live lock and corrupt canonical-links.json to 409 conflict, and cleans canonical-links.json on private fan-out link removal", (t) => {
  const fx = makeFixture(t);
  installSharedCopyWithFanout(fx);

  const unmanagedCalls = [];
  const stubRemoveUnmanaged = ({ target, names, dryRun }) => {
    unmanagedCalls.push({ target, names, dryRun });
    return { removed: names.map((name) => ({ name, action: "unlinked" })), failures: [] };
  };

  // 1. Live lock on shared returns 409 conflict (not 500)
  withLiveLock(fx.shared, () => {
    assert.throws(
      () =>
        removeLocationEntries({
          targetRoot: fx.shared,
          names: ["alpha"],
          root: fx.repo,
          home: fx.home,
          removeUnmanaged: stubRemoveUnmanaged,
        }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, "conflict");
        return true;
      },
    );
  });
  assert.equal(unmanagedCalls.length, 0, "live lock blocks before removeUnmanaged");

  // 2. Removing private fan-out link from non-shared host cleans canonical-links.json via forgetLink
  assert.equal(recordedLinks(fx.shared).length, 1);
  const removedPrivate = removeLocationEntries({
    targetRoot: fx.claude,
    names: ["alpha"],
    root: fx.repo,
    home: fx.home,
    removeUnmanaged: stubRemoveUnmanaged,
  });
  assert.deepEqual(removedPrivate, { removed: [{ name: "alpha", action: "unlinked" }], failures: [] });
  assert.equal(lstatSync(join(fx.claude, "alpha"), { throwIfNoEntry: false }), undefined);
  assert.equal(recordedLinks(fx.shared).length, 0, "forgetLink removed record from canonical-links.json");
  assert.equal(unmanagedCalls.length, 0, "owned link handled via removeOwnedLink, not removeUnmanaged");

  // 3. Corrupt canonical-links.json on shared returns 409 conflict (not 500)
  const sharedRepoLink = join(fx.shared, "beta");
  const betaDir = join(fx.repo, "skills", "pub", "beta");
  mkdirSync(betaDir, { recursive: true });
  writeFileSync(join(betaDir, "SKILL.md"), "---\nname: beta\n---\n# beta\n");
  symlinkSync(betaDir, sharedRepoLink, dirLinkType);

  const linkIndexPath = join(fx.shared, STATE_DIR, "canonical-links.json");
  writeFileSync(linkIndexPath, "{not-valid-json");
  assert.throws(
    () =>
      removeLocationEntries({
        targetRoot: fx.shared,
        names: ["beta"],
        root: fx.repo,
        home: fx.home,
        removeUnmanaged: stubRemoveUnmanaged,
      }),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, "conflict");
      return true;
    },
  );
  assert.equal(unmanagedCalls.length, 0, "corrupt canonical-links.json blocks before removeUnmanaged");
});

test("removeLocationEntries: refuses foreign symlink in shared with host reader and keeps Claude SKILL.md readable", (t) => {
  const fx = makeFixture(t);
  const foreignTarget = join(fx.root, "foreign-ext");
  mkdirSync(foreignTarget, { recursive: true });
  writeFileSync(join(foreignTarget, "SKILL.md"), "---\nname: ext-one\n---\n# foreign readable\n");

  const sharedLink = join(fx.shared, "ext-one");
  const claudeLink = join(fx.claude, "ext-one");
  symlinkSync(foreignTarget, sharedLink, dirLinkType);
  symlinkSync(sharedLink, claudeLink, dirLinkType);

  let unmanagedCalled = 0;
  assert.throws(
    () =>
      removeLocationEntries({
        targetRoot: fx.shared,
        names: ["ext-one"],
        root: fx.repo,
        home: fx.home,
        removeUnmanaged: () => {
          unmanagedCalled += 1;
          return { removed: [], failures: [] };
        },
      }),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, "conflict");
      assert.match(err.message, /不是有效的受管联接/);
      return true;
    },
  );
  assert.equal(unmanagedCalled, 0, "must refuse before calling removeUnmanaged");
  assert.ok(lstatSync(sharedLink).isSymbolicLink(), "foreign shared link preserved");
  assert.match(readFileSync(join(claudeLink, "SKILL.md"), "utf8"), /foreign readable/);
});

test("removeLocationEntries: multi-name preflight aborts before detaching item #1 when item #2 has a locked reader", (t) => {
  const fx = makeFixture(t);
  const betaDir = join(fx.repo, "skills", "pub", "beta");
  mkdirSync(betaDir, { recursive: true });
  writeFileSync(join(betaDir, "SKILL.md"), "---\nname: beta\ndescription: beta\n---\n# beta\n");
  const workbuddy = resolveLocationInfo("workbuddy", fx.home).path;
  mkdirSync(workbuddy, { recursive: true });

  // Both alpha and beta are healthy owned repo-links in shared, with readers in claude and workbuddy
  const sharedAlpha = join(fx.shared, "alpha");
  const sharedBeta = join(fx.shared, "beta");
  symlinkSync(fx.skillDir, sharedAlpha, dirLinkType);
  symlinkSync(betaDir, sharedBeta, dirLinkType);

  const claudeAlpha = join(fx.claude, "alpha");
  const wbBeta = join(workbuddy, "beta");
  assert.equal(
    installLink({
      targetRoot: fx.claude,
      name: "alpha",
      destination: sharedAlpha,
      current: { kind: "absent" },
      canonicalRoot: fx.shared,
      root: fx.repo,
    }).action,
    "linked",
  );
  assert.equal(
    installLink({
      targetRoot: workbuddy,
      name: "beta",
      destination: sharedBeta,
      current: { kind: "absent" },
      canonicalRoot: fx.shared,
      root: fx.repo,
    }).action,
    "linked",
  );

  let unmanagedCalled = 0;
  withLiveLock(workbuddy, () => {
    assert.throws(
      () =>
        removeLocationEntries({
          targetRoot: fx.shared,
          names: ["alpha", "beta"],
          root: fx.repo,
          home: fx.home,
          removeUnmanaged: () => {
            unmanagedCalled += 1;
            return { removed: [], failures: [] };
          },
        }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, "conflict");
        return true;
      },
    );
  });

  assert.equal(unmanagedCalled, 0, "blocked item #2 must prevent removeUnmanaged");
  assert.ok(lstatSync(claudeAlpha).isSymbolicLink(), "item #1 reader must remain a symlink");
  assert.equal(
    findSharedReaders({ name: "alpha", home: fx.home }).links.length,
    1,
    "item #1 must NOT have been detached before item #2 preflight failed",
  );
  assert.equal(
    findSharedReaders({ name: "beta", home: fx.home }).links.length,
    1,
    "item #2 reader must remain linked to shared",
  );
});

test("non-shared viaShared link removal acquires shared lock first and leaves host link untouched on live lock", (t) => {
  const fx = makeFixture(t);
  installSharedCopyWithFanout(fx);
  const claudeAlpha = join(fx.claude, "alpha");

  withLiveLock(fx.shared, () => {
    assert.throws(
      () =>
        removeLocationEntries({
          targetRoot: fx.claude,
          names: ["alpha"],
          root: fx.repo,
          home: fx.home,
          removeUnmanaged: () => ({ removed: [], failures: [] }),
        }),
      (err) => {
        assert.equal(err.status, 409);
        assert.equal(err.code, "conflict");
        return true;
      },
    );
    assert.ok(lstatSync(claudeAlpha).isSymbolicLink(), "removeLocationEntries must preserve host link on shared live lock");

    assert.throws(
      () =>
        removeManagedEntry({
          targetRoot: fx.claude,
          name: "alpha",
          root: fx.repo,
          home: fx.home,
        }),
      (err) => {
        assert.equal(err.code, "installer_lock");
        return true;
      },
    );
    assert.ok(lstatSync(claudeAlpha).isSymbolicLink(), "removeManagedEntry must preserve host link on shared live lock");
  });
  assert.equal(recordedLinks(fx.shared).length, 1, "canonical-links record stays intact after lock rejection");
});

test("uninstallBatch respects shared pins and rejects swapped directory instead of deleting replacement", (t) => {
  const fx = makeFixture(t);
  const skill = resolveSkillDir(fx.skillDir, { name: "alpha", root: fx.repo, manifest: ["SKILL.md"] });
  const installed = installSkill({ targetRoot: fx.claude, skill, mode: "install", root: fx.repo });
  assert.equal(installed.action, "installed");

  const targets = [{ key: "claude", path: fx.claude, display: "claude", locationIds: ["claude"] }];
  const dryPins = pinTargetDirectories(targets);
  const dryRows = uninstallBatch({
    targets,
    all: [skill],
    selected: ["alpha"],
    dryRun: true,
    root: fx.repo,
    home: fx.home,
    pins: dryPins,
  });
  assert.deepEqual(dryRows[0].removed, ["alpha"]);

  // Replace fx.claude directory with a brand-new directory containing the same skill copy (different inode!)
  rmSync(fx.claude, { recursive: true, force: true });
  mkdirSync(fx.claude, { recursive: true });
  installSkill({ targetRoot: fx.claude, skill, mode: "install", root: fx.repo });

  // Passing the original dryPins must detect directory replacement and refuse to delete
  const writeRows = uninstallBatch({
    targets,
    all: [skill],
    selected: ["alpha"],
    dryRun: false,
    root: fx.repo,
    home: fx.home,
    pins: dryPins,
  });
  assert.deepEqual(writeRows[0].removed, []);
  assert.deepEqual(writeRows[0].skippedConflict, ["alpha"]);
  assert.equal(existsSync(join(fx.claude, "alpha", RECEIPT_FILE)), true, "swapped directory entry must be preserved");
});
