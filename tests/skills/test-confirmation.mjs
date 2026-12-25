import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  STALE_PREVIEW_CODE,
  STALE_PREVIEW_MESSAGE,
  assertExpectedPreview,
  computePreviewDigest,
  computeTargetSlotDigest,
  hasFatalSourceSkip,
  isStalePreviewError,
  judgeMutationOutcome,
  pinTargetDirectories,
  pinnedSlotId,
  stalePreviewError,
  summarizeTargetRows,
} from "../../scripts/skill-confirmation.mjs";
import { normalizePathForCompare, physicalPath, slotId } from "../../scripts/skill-paths.mjs";

test("computePreviewDigest is deterministic and changes on payload mutation", () => {
  const a = computePreviewDigest(["op", { x: 1, y: [2, 3] }]);
  const b = computePreviewDigest(["op", { x: 1, y: [2, 3] }]);
  const c = computePreviewDigest(["op", { x: 1, y: [2, 4] }]);
  assert.match(a, /^sha256:[0-9a-f]{64}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("assertExpectedPreview validates scalar digests and per-target preview maps", () => {
  assert.doesNotThrow(() => assertExpectedPreview("sha256:abc", null));
  assert.doesNotThrow(() => assertExpectedPreview("sha256:abc", undefined));
  assert.doesNotThrow(() => assertExpectedPreview("sha256:abc", "sha256:abc"));

  assert.throws(
    () => assertExpectedPreview("sha256:new", "sha256:old", { extra: { preview: "sha256:new" } }),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, STALE_PREVIEW_CODE);
      assert.equal(isStalePreviewError(err), true);
      assert.match(err.message, /预览已变化/);
      assert.equal(err.preview, "sha256:new");
      return true;
    },
  );

  // Per-target map comparison ignores empty per-target rows
  assert.doesNotThrow(() =>
    assertExpectedPreview(
      { shared: { gh: "install/1" }, claude: {} },
      { shared: { gh: "install/1" } },
    ),
  );
  assert.throws(
    () =>
      assertExpectedPreview(
        { shared: { gh: "install/2" } },
        { shared: { gh: "install/1" } },
      ),
    (err) => err.status === 409 && err.code === STALE_PREVIEW_CODE && isStalePreviewError(err),
  );
});

test("isStalePreviewError distinguishes preview_changed from conflict and generic errors", () => {
  const stale = stalePreviewError();
  assert.equal(stale.status, 409);
  assert.equal(stale.code, STALE_PREVIEW_CODE);
  assert.equal(stale.message, STALE_PREVIEW_MESSAGE);
  assert.equal(isStalePreviewError(stale), true);

  assert.equal(isStalePreviewError(Object.assign(new Error("预览已变化"), { status: 409, code: "conflict" })), false);
  assert.equal(isStalePreviewError(new Error("boom")), false);
  assert.equal(isStalePreviewError(null), false);
});

test("computeTargetSlotDigest and pinTargetDirectories reflect on-disk directory identity and content", (t) => {
  const root = mkdtempSync(join(tmpdir(), "skill-confirm-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const presentDir = join(root, "present");
  const missingDir = join(root, "missing");
  mkdirSync(presentDir, { recursive: true });

  const pins = pinTargetDirectories([{ path: presentDir }, { path: missingDir }]);
  assert.equal(pins.get(presentDir).absent, false);
  assert.ok(pins.get(presentDir).id);
  assert.equal(pins.get(presentDir).physical, normalizePathForCompare(physicalPath(presentDir)));
  assert.equal(pins.get(missingDir).absent, true);
  assert.equal(pins.get(missingDir).id, null);
  assert.equal(pins.get(missingDir).physical, normalizePathForCompare(physicalPath(missingDir)));

  // pinnedSlotId matches slotId on both inode and no-inode (id === null) pins
  const presentEntry = join(presentDir, "demo");
  assert.equal(pinnedSlotId(presentEntry, pins.get(presentDir)), slotId(presentEntry));
  assert.equal(
    pinnedSlotId(presentEntry, { id: null, absent: false, physical: pins.get(presentDir).physical }),
    slotId(presentEntry, null),
  );
  assert.equal(pinnedSlotId(presentEntry, null), null);
  assert.equal(pinnedSlotId(presentEntry, undefined), null);

  const absentDigest = computeTargetSlotDigest(presentDir, "demo");
  assert.equal(absentDigest[3], "absent");

  const skillDir = join(presentDir, "demo");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, "SKILL.md"), "---\nname: demo\n---\n# v1\n");
  const v1Digest = computeTargetSlotDigest(presentDir, "demo");
  assert.equal(v1Digest[3], "dir");
  assert.notEqual(computePreviewDigest(absentDigest), computePreviewDigest(v1Digest));

  writeFileSync(join(skillDir, "SKILL.md"), "---\nname: demo\n---\n# v2\n");
  const v2Digest = computeTargetSlotDigest(presentDir, "demo");
  assert.notEqual(computePreviewDigest(v1Digest), computePreviewDigest(v2Digest));
});

test("summarizeTargetRows counts created, repaired, removed, and heldBack", () => {
  assert.deepEqual(
    summarizeTargetRows([
      { created: ["a"], repaired: ["b", "c"], removed: [], heldBack: ["d"] },
      { created: [], repaired: [], removed: ["e"], heldBack: [] },
    ]),
    { completed: 4, heldBack: 1 },
  );
});

test("hasFatalSourceSkip handles explicit skills, untracked warnings, and zero-progress sets", () => {
  assert.equal(hasFatalSourceSkip({ skipped: [] }), false);
  assert.equal(
    hasFatalSourceSkip({
      created: ["a"],
      skipped: [{ name: "b", kind: "source", reason: "untracked files need explicit inclusion: tmp.txt" }],
    }),
    false,
  );
  assert.equal(
    hasFatalSourceSkip(
      {
        created: ["a"],
        skipped: [{ name: "b", kind: "source", reason: "untracked files need explicit inclusion: tmp.txt" }],
      },
      { explicitSkills: true },
    ),
    true,
  );
  assert.equal(
    hasFatalSourceSkip({
      created: [],
      repaired: [],
      kept: [],
      skippedConflict: [],
      skipped: [{ name: "b", kind: "source", reason: "untracked files need explicit inclusion: tmp.txt" }],
    }),
    true,
  );
  assert.equal(
    hasFatalSourceSkip({
      created: ["a"],
      skipped: [{ name: "b", kind: "source", reason: "missing SKILL.md" }],
    }),
    true,
  );
});

test("judgeMutationOutcome classifies preview, complete, partial, protected, failed, and source-remove", () => {
  const preview = judgeMutationOutcome({
    ok: true,
    dryRun: true,
    command: "install",
    targets: [{ path: "/t", created: ["a"], repaired: [], removed: [], skipped: [] }],
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.outcome, "preview");
  assert.equal(preview.details.planned.length, 1);
  assert.equal(preview.details.completed.length, 0);

  const complete = judgeMutationOutcome({
    ok: true,
    dryRun: false,
    command: "install",
    targets: [{ path: "/t", created: ["a"], repaired: [], removed: [], skipped: [] }],
  });
  assert.equal(complete.ok, true);
  assert.equal(complete.outcome, "complete");
  assert.equal(complete.code, undefined);

  const partial = judgeMutationOutcome({
    ok: true,
    dryRun: false,
    command: "remove",
    targets: [
      {
        path: "/t",
        created: [],
        repaired: [],
        removed: ["a"],
        skipped: [{ name: "b", kind: "conflict", reason: "local-changed" }],
      },
    ],
  });
  assert.equal(partial.ok, true);
  assert.equal(partial.outcome, "partial");
  assert.equal(partial.code, "target_conflict");

  const protectedOnly = judgeMutationOutcome({
    ok: true,
    dryRun: false,
    command: "remove",
    targets: [
      {
        path: "/t",
        created: [],
        repaired: [],
        removed: [],
        skipped: [{ name: "b", kind: "conflict", reason: "local-changed" }],
      },
    ],
  });
  assert.equal(protectedOnly.ok, false);
  assert.equal(protectedOnly.outcome, "protected");
  assert.equal(protectedOnly.code, "target_conflict");

  // source-remove succeeded in unregistering the source even when 0 copies were removed and 1 copy was protected
  const sourceRemoveProtected = judgeMutationOutcome({
    ok: true,
    dryRun: false,
    command: "source-remove",
    removedSource: { id: "ext-1", label: "demo" },
    targets: [
      {
        path: "/t",
        created: [],
        repaired: [],
        removed: [],
        skipped: [{ name: "demo", kind: "conflict", reason: "local-changed" }],
      },
    ],
  });
  assert.equal(sourceRemoveProtected.ok, true);
  assert.equal(sourceRemoveProtected.outcome, "partial");
  assert.equal(sourceRemoveProtected.code, "target_conflict");

  const sourceRemoveClean = judgeMutationOutcome({
    ok: true,
    dryRun: false,
    command: "source-remove",
    removedSource: { id: "ext-1", label: "demo" },
    targets: [],
  });
  assert.equal(sourceRemoveClean.ok, true);
  assert.equal(sourceRemoveClean.outcome, "complete");
  assert.equal(sourceRemoveClean.code, undefined);

  const failed = judgeMutationOutcome({
    ok: false,
    dryRun: false,
    command: "install",
    targets: [{ path: "/t", ok: false, error: "EACCES", created: [], repaired: [], removed: [], skipped: [] }],
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.code, "target_failed");

  const regConflictMsg = "目标副本已更新，但来源登记在写入期间发生变化，未覆盖 sources.json，请刷新后核对";
  const regConflict = judgeMutationOutcome({
    ok: false,
    code: "registry_conflict",
    error: regConflictMsg,
    registryConflict: regConflictMsg,
    dryRun: false,
    command: "update",
    sources: [{ targets: [{ path: "/t", created: [], repaired: ["demo"], removed: [], skipped: [] }] }],
  });
  assert.equal(regConflict.ok, false);
  assert.equal(regConflict.outcome, "failed");
  assert.equal(regConflict.code, "registry_conflict");
  assert.equal(regConflict.error, regConflictMsg);
  assert.equal(regConflict.details.completed.length, 1);
  assert.deepEqual(regConflict.details.failed, [{ path: "sources.json", reason: regConflictMsg }]);

  // Live run with materialized promotions + protected blocker: disk was mutated -> partial, NOT protectedOnly
  const materializedWithProtected = judgeMutationOutcome({
    ok: true,
    dryRun: false,
    command: "remove",
    targets: [
      {
        path: "/shared",
        created: [],
        repaired: [],
        removed: [],
        materialized: [{ name: "alpha", path: "/claude/alpha" }],
        skipped: [{ name: "alpha", kind: "conflict", reason: "host B locked" }],
      },
    ],
  });
  assert.equal(materializedWithProtected.ok, true);
  assert.equal(materializedWithProtected.outcome, "partial");
  assert.equal(materializedWithProtected.code, "target_conflict");
  assert.equal(materializedWithProtected.details.completed.length, 0);
  assert.equal(materializedWithProtected.details.materialized.length, 1);
  assert.equal(materializedWithProtected.details.protected.length, 1);

  // Dry-run with materialized + protected stays preview
  const dryMaterialized = judgeMutationOutcome({
    ok: true,
    dryRun: true,
    command: "remove",
    targets: [
      {
        path: "/shared",
        created: [],
        repaired: [],
        removed: [],
        materialized: [{ name: "alpha", path: "/claude/alpha" }],
        skipped: [{ name: "alpha", kind: "conflict", reason: "host B locked" }],
      },
    ],
  });
  assert.equal(dryMaterialized.ok, true);
  assert.equal(dryMaterialized.outcome, "preview");
});
