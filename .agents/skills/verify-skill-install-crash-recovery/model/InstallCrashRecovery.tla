---------------------------- MODULE InstallCrashRecovery ----------------------------
(***************************************************************************)
(* Formal model of the crash-safe managed-copy transaction in             *)
(* scripts/skill-install-copy.mjs: installSkill, uninstallSkill,            *)
(* recoverOne, recoverLocked.                                              *)
(*                                                                         *)
(* Atomic steps modeled: crash between any two steps, plus interruption    *)
(* of recursive rmSync cleanup (backup/trash or staging becomes partial).   *)
(* Not modeled: pre-journal staging leftovers, lock acquisition, deferred  *)
(* swap errors, adopt/migrate/restoreBackup transactions.                  *)
(*                                                                         *)
(* Values:                                                                 *)
(*   op       : "install" | "update" | "uninstall"                          *)
(*   target   : "none" | "old" | "new"   directory at <root>/<name>         *)
(*   backup   : "none" | "old" | "old_partial"                              *)
(*              .skill-install/backup/<id> (or trash/<id>)                 *)
(*   staging  : "none" | "new" | "new_partial"                              *)
(*              .skill-install/staging/<id>                                 *)
(*   journal  : "none" | "valid"          .skill-install/journal/<name>.json *)
(*   committed: log.jsonl contains this transaction id                     *)
(***************************************************************************)
EXTENDS Naturals, TLC

CONSTANTS
    None, Old, New, OldPartial, NewPartial

VARIABLES op, target, backup, staging, journal, committed

vars == << op, target, backup, staging, journal, committed >>

Init ==
    /\ op \in {"install", "update", "uninstall"}
    /\ target = IF op = "install" THEN None ELSE Old
    /\ backup = None
    /\ staging = None
    /\ journal = "none"
    /\ committed = FALSE

\* --- forward protocol (skill-install-copy.mjs installSkill / uninstallSkill) ------

StageNew ==
    /\ op /= "uninstall"
    /\ journal = "none" /\ committed = FALSE /\ backup = None /\ staging = None
    /\ ((op = "update" /\ target = Old) \/ (op = "install" /\ target = None))
    /\ staging' = New
    /\ UNCHANGED << op, target, backup, journal, committed >>

WriteJournal ==
    /\ journal = "none" /\ committed = FALSE /\ backup = None
    /\ ((op = "update" /\ target = Old /\ staging = New)
        \/ (op = "install" /\ target = None /\ staging = New)
        \/ (op = "uninstall" /\ target = Old /\ staging = None))
    /\ journal' = "valid"
    /\ UNCHANGED << op, target, backup, staging, committed >>

\* rename(target, backupId) or rename(target, trashId)
BackupTarget ==
    /\ journal = "valid" /\ backup = None /\ target = Old
    /\ ((op = "update" /\ staging = New) \/ (op = "uninstall" /\ staging = None))
    /\ target' = None
    /\ backup' = Old
    /\ UNCHANGED << op, staging, journal, committed >>

\* rename(staged, target) in install/update
SwapStaged ==
    /\ journal = "valid" /\ staging = New /\ target = None
    /\ ((op = "update" /\ backup = Old) \/ (op = "install" /\ backup = None))
    /\ target' = New
    /\ staging' = None
    /\ UNCHANGED << op, backup, journal, committed >>

\* logCommit(root, transaction)
CommitLog ==
    /\ journal = "valid" /\ committed = FALSE
    /\ ((op = "install" /\ target = New /\ staging = None /\ backup = None)
        \/ (op = "update" /\ target = New /\ staging = None /\ backup = Old)
        \/ (op = "uninstall" /\ target = None /\ staging = None /\ backup = Old))
    /\ committed' = TRUE
    /\ UNCHANGED << op, target, backup, staging, journal >>

\* rmSync(backup/trash, { recursive: true, force: true }) succeeds
DeleteBackupComplete ==
    /\ journal = "valid" /\ committed = TRUE /\ backup = Old
    /\ backup' = None
    /\ UNCHANGED << op, target, staging, journal, committed >>

\* Process dies midway through recursive rmSync(backup/trash)
DeleteBackupCrash ==
    /\ journal = "valid" /\ committed = TRUE /\ backup = Old
    /\ backup' = OldPartial
    /\ UNCHANGED << op, target, staging, journal, committed >>

\* --- recovery (recoverOne / recoverLocked) ---------------------------------------

\* Branch-accurate validation in recoverOne:
\* - pre-backup rollback ignores partial staging (staging \in {New, NewPartial})
\* - post-commit cleanup ignores partial backup/trash when keepBackup = false (backup \in {Old, OldPartial})
\* - pre-commit roll-forward, restore-backup, and uninstall commit still require intact Old/New

\* update, crash after journal before backup rename: hasStage && hasTarget
RecoverRollbackStageComplete ==
    /\ journal = "valid" /\ committed = FALSE /\ op = "update"
    /\ target = Old /\ backup = None /\ staging \in {New, NewPartial}
    /\ staging' = None
    /\ UNCHANGED << op, target, backup, journal, committed >>

\* Process dies midway inside rmSync(staged, { recursive: true, force: true })
RecoverRollbackStageCrash ==
    /\ journal = "valid" /\ committed = FALSE /\ op = "update"
    /\ target = Old /\ backup = None /\ staging \in {New, NewPartial}
    /\ staging' = NewPartial
    /\ UNCHANGED << op, target, backup, journal, committed >>

\* recoverOne returned "rolled-back"/"restored-backup" or finished uninstall rollback; recoverLocked unlinks journal
RecoverUnlinkRolledBackJournal ==
    /\ journal = "valid" /\ committed = FALSE /\ backup = None /\ staging = None
    /\ ((op = "update" /\ target = Old) \/ (op = "uninstall" /\ target = Old))
    /\ journal' = "none"
    /\ UNCHANGED << op, target, backup, staging, committed >>

\* update/install: hasStage && !hasTarget -> renameSync(staged, target), rolled-forward
RecoverRollForwardSwap ==
    /\ journal = "valid" /\ committed = FALSE /\ staging = New /\ target = None
    /\ ((op = "update" /\ backup = Old) \/ (op = "install" /\ backup = None))
    /\ target' = New
    /\ staging' = None
    /\ UNCHANGED << op, backup, journal, committed >>

\* update: else if (hasBackup && !committed) renameSync(backup, target), restored-backup
RecoverRestoreBackup ==
    /\ journal = "valid" /\ committed = FALSE /\ op = "update"
    /\ target = None /\ backup = Old /\ staging = None
    /\ target' = Old
    /\ backup' = None
    /\ UNCHANGED << op, staging, journal, committed >>

\* update/install: hasTarget (New) -> logCommit if not committed yet
RecoverCommitLog ==
    /\ journal = "valid" /\ committed = FALSE
    /\ ((op = "install" /\ target = New /\ staging = None /\ backup = None)
        \/ (op = "update" /\ target = New /\ staging = None /\ backup = Old))
    /\ committed' = TRUE
    /\ UNCHANGED << op, target, backup, staging, journal >>

\* uninstall: target Old, backup None -> rolled-back, then recoverLocked unlinks journal
RecoverUninstallRollback ==
    /\ journal = "valid" /\ committed = FALSE /\ op = "uninstall"
    /\ target = Old /\ backup = None /\ staging = None
    /\ journal' = "none"
    /\ UNCHANGED << op, target, backup, staging, committed >>

\* uninstall: target None, trash present -> logCommit, then post-commit path cleans trash
RecoverUninstallCommit ==
    /\ journal = "valid" /\ committed = FALSE /\ op = "uninstall"
    /\ target = None /\ backup = Old /\ staging = None
    /\ committed' = TRUE
    /\ UNCHANGED << op, target, backup, staging, journal >>

\* Post-commit backup/trash cleanup in recoverOne (succeeds)
RecoverDeleteBackupComplete ==
    /\ journal = "valid" /\ committed = TRUE /\ staging = None /\ backup \in {Old, OldPartial}
    /\ ((op = "update" /\ target = New) \/ (op = "uninstall" /\ target = None))
    /\ backup' = None
    /\ UNCHANGED << op, target, staging, journal, committed >>

\* Process dies midway inside post-commit rmSync(backup/trash) during recovery
RecoverDeleteBackupCrash ==
    /\ journal = "valid" /\ committed = TRUE /\ staging = None /\ backup \in {Old, OldPartial}
    /\ ((op = "update" /\ target = New) \/ (op = "uninstall" /\ target = None))
    /\ backup' = OldPartial
    /\ UNCHANGED << op, target, staging, journal, committed >>

\* recoverLocked unlinks the journal after recoverOne succeeds
RecoverUnlinkCommittedJournal ==
    /\ journal = "valid" /\ committed = TRUE /\ staging = None /\ backup = None
    /\ ((op = "install" /\ target = New) \/ (op = "update" /\ target = New) \/ (op = "uninstall" /\ target = None))
    /\ journal' = "none"
    /\ UNCHANGED << op, target, backup, staging, committed >>

Next ==
    \/ StageNew
    \/ WriteJournal
    \/ BackupTarget
    \/ SwapStaged
    \/ CommitLog
    \/ DeleteBackupComplete
    \/ DeleteBackupCrash
    \/ RecoverRollbackStageComplete
    \/ RecoverRollbackStageCrash
    \/ RecoverUnlinkRolledBackJournal
    \/ RecoverRollForwardSwap
    \/ RecoverRestoreBackup
    \/ RecoverCommitLog
    \/ RecoverUninstallRollback
    \/ RecoverUninstallCommit
    \/ RecoverDeleteBackupComplete
    \/ RecoverDeleteBackupCrash
    \/ RecoverUnlinkCommittedJournal

Spec == Init /\ [][Next]_vars

\* --- invariants -------------------------------------------------------------------

TargetWellFormed == target \in {None, Old, New}

\* Once logCommit succeeds, the committed target is already in place and recovery must
\* never present a different final state as committed.
CommitMatches ==
    committed =>
        ((op = "uninstall" => target = None) /\ (op /= "uninstall" => target = New))

\* Until commit, the previous version is either still at target or intact in backup/trash.
OldPreserved ==
    (op \in {"update", "uninstall"} /\ ~committed) => (target = Old \/ backup = Old)

\* A cleared journal means the transaction settled with the old or new state, never a
\* missing or half-written copy.
Settled ==
    journal = "none" =>
        /\ backup = None
        /\ staging /= NewPartial
        /\ ((op = "install" => ((target = None /\ ~committed) \/ (target = New /\ committed)))
            /\ (op = "update" => ((target = Old /\ ~committed) \/ (target = New /\ committed)))
            /\ (op = "uninstall" => ((target = Old /\ ~committed) \/ (target = None /\ committed))))

\* Every reachable state with an active journal has an enabled recovery progress step,
\* including states where a previous recursive rmSync crashed mid-cleanup.
RecoveryProgress ==
    journal = "valid" =>
        \/ (committed = FALSE /\ backup = None /\ staging \in {New, NewPartial} /\ target = Old /\ op = "update")
        \/ (committed = FALSE /\ backup = None /\ staging = None /\ target = Old /\ op \in {"update", "uninstall"})
        \/ (committed = FALSE /\ backup = Old /\ staging = New /\ target = None /\ op = "update")
        \/ (committed = FALSE /\ backup = None /\ staging = New /\ target = None /\ op = "install")
        \/ (committed = FALSE /\ backup = Old /\ staging = None /\ target = None /\ op = "update")
        \/ (committed = FALSE /\ target = New /\ staging = None
            /\ ((op = "install" /\ backup = None) \/ (op = "update" /\ backup = Old)))
        \/ (committed = FALSE /\ op = "uninstall" /\ target = Old /\ backup = None /\ staging = None)
        \/ (committed = FALSE /\ op = "uninstall" /\ target = None /\ backup = Old /\ staging = None)
        \/ (committed = TRUE /\ backup \in {Old, OldPartial} /\ staging = None
            /\ ((op = "update" /\ target = New) \/ (op = "uninstall" /\ target = None)))
        \/ (committed = TRUE /\ backup = None /\ staging = None
            /\ ((op = "uninstall" /\ target = None) \/ (op /= "uninstall" /\ target = New)))

Safety ==
    /\ TargetWellFormed
    /\ CommitMatches
    /\ OldPreserved
    /\ Settled
    /\ RecoveryProgress

Inv == Safety

=============================================================================
