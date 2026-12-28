import { useMemo, useState } from "react";
import {
  AlertTriangleIcon,
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileDiffIcon,
  FolderIcon,
  FolderOpenIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import {
  api,
  formatInstallerConflictMessage,
  isInstallerConflictApiError,
  isStalePreviewApiError,
} from "~/api";
import { LocalPath, joinNativePath } from "~/components/LocalPath";
import { ForeignSkillSheet } from "~/components/Overlays";
import { EvidenceBadge, ToneBadge } from "~/components/SkillIcons";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Checkbox } from "~/components/ui/checkbox";
import { Spinner } from "~/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";
import {
  copyLabels,
  formatAgentNames,
  formatAgentWriteDest,
  toggleAgentId,
  type BadgeTone,
  type DirectoryIssue,
  type TriageCopyItem,
  type TriageForeignEntry,
  type WorkspaceModel,
} from "~/model";
import type { AgentInfo, FileDiff, SkillEntry, Snapshot } from "~/types";

type ForeignTargetRef = { locationId: string; locationDisplay: string; name: string };
type TriageFilterId =
  | "all"
  | "both-changed"
  | "local-changed"
  | "source-changed"
  | "duplicate"
  | "foreign"
  | "retired"
  | "other-drift";

const CHANGE_KIND_LABELS: Record<string, string> = {
  added: "新增",
  modified: "修改",
  missing: "缺失",
};

function InlineCopyDiffView({ file }: { file: FileDiff }) {
  const sourceLines = file.source?.text?.split("\n") ?? [];
  const localLines = file.local?.text?.split("\n") ?? [];
  const bothText =
    file.source !== null &&
    file.local !== null &&
    file.source.text !== undefined &&
    file.local.text !== undefined;

  let first = 0;
  let end = 0;
  let equal = false;
  if (bothText) {
    while (first < sourceLines.length && sourceLines[first] === localLines[first]) {
      first += 1;
    }
    while (
      end < Math.min(sourceLines.length, localLines.length) - first &&
      sourceLines[sourceLines.length - 1 - end] === localLines[localLines.length - 1 - end]
    ) {
      end += 1;
    }
    equal = first === sourceLines.length && first === localLines.length;
  }

  const sourceSlice = bothText
    ? sourceLines.slice(first, sourceLines.length - end)
    : sourceLines;
  const localSlice = bothText
    ? localLines.slice(first, localLines.length - end)
    : localLines;

  return (
    <div className="rounded-xl border border-[#e2dfd7] bg-[#faf9f6] p-3 text-xs flex flex-col gap-2 min-w-0">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <code className="path font-semibold text-[#1a1918] break-all">{file.path}</code>
        {bothText && !equal && (
          <span className="text-[11px] text-muted-foreground">
            差异起始：第 {first + 1} 行
          </span>
        )}
      </div>

      {bothText && equal ? (
        <div className="text-xs text-[#177245]">当前仓库版本与本地版本字节完全一致。</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 min-w-0">
          <div className="rounded-lg border border-[#fecaca] bg-[#fff5f5] p-2.5 flex flex-col gap-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-semibold text-[#991b1b]">仓库版本 (−)</span>
              <span className="font-mono text-[10.5px] text-[#991b1b]/80">
                {file.source ? `${file.source.size} B · ${file.source.sha256.slice(0, 8)}` : "无仓库源"}
              </span>
            </div>
            {!file.source ? (
              <div className="text-[11.5px] text-[#7f1d1d]">
                当前仓库无此文件（技能已退役或属本地新增文件）。
              </div>
            ) : file.source.text === undefined ? (
              <div className="text-[11.5px] text-[#7f1d1d]">二进制或超大文件，仅展示摘要。</div>
            ) : (
              <pre className="font-mono text-[11px] leading-relaxed text-[#7f1d1d] whitespace-pre-wrap break-all max-h-52 overflow-auto">
                {sourceSlice.length > 0
                  ? sourceSlice.map((line) => `− ${line}`).join("\n")
                  : "（无删除行）"}
              </pre>
            )}
          </div>

          <div className="rounded-lg border border-[#bbf7d0] bg-[#f0fdf4] p-2.5 flex flex-col gap-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-semibold text-[#166534]">本地版本 (+)</span>
              <span className="font-mono text-[10.5px] text-[#166534]/80">
                {file.local ? `${file.local.size} B · ${file.local.sha256.slice(0, 8)}` : "本地缺失"}
              </span>
            </div>
            {!file.local ? (
              <div className="text-[11.5px] text-[#14532d]">本地目录缺失此文件。</div>
            ) : file.local.text === undefined ? (
              <div className="text-[11.5px] text-[#14532d]">二进制或超大文件，仅展示摘要。</div>
            ) : (
              <pre className="font-mono text-[11px] leading-relaxed text-[#14532d] whitespace-pre-wrap break-all max-h-52 overflow-auto">
                {localSlice.length > 0
                  ? localSlice.map((line) => `+ ${line}`).join("\n")
                  : "（无新增行）"}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function describeTriageCopyBadge(item: TriageCopyItem): { label: string; tone: BadgeTone } {
  const { copy } = item;
  if (copy.retired) {
    const hasLocal = copy.state === "local-changed" || (copy.preservedUserFiles?.length ?? 0) > 0;
    return hasLocal
      ? { label: "已退役 · 含本地修改", tone: "warn" }
      : { label: "已退役", tone: "muted" };
  }
  if (copy.state === "both-changed") return { label: "两边都有改动", tone: "bad" };
  if (copy.state === "local-changed") return { label: "本地有改动", tone: "warn" };
  if (copy.state === "source-changed") return { label: "仓库有更新", tone: "info" };
  if (copy.state === "receipt-pending") return { label: "回执待刷新", tone: "info" };
  if (copy.state === "version-changed") return { label: "版本记录变化", tone: "info" };
  return { label: copyLabels[copy.state] ?? copy.state, tone: "warn" };
}

function DriftedCopiesTriageCard({
  items,
  backupBaseDisplay,
  keptKeys,
  onToggleKeepLocal,
  onActionSuccess,
  onActionError,
  onRefresh,
  onGlobalWarning,
}: {
  items: TriageCopyItem[];
  backupBaseDisplay: string;
  keptKeys: Set<string>;
  onToggleKeepLocal: (key: string) => void;
  onActionSuccess: (title: string, backupPath?: string | null, historyRecorded?: boolean) => void;
  onActionError: (msg: string) => void;
  onRefresh: () => Promise<void>;
  onGlobalWarning?: (msg: string) => void;
}) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [openDiffByKey, setOpenDiffByKey] = useState<
    Record<string, { loading: boolean; path: string; file: FileDiff | null; error: string | null }>
  >({});
  const [confirmState, setConfirmState] = useState<{
    key: string;
    action: "replace" | "archive";
  } | null>(null);

  const loadDiffForPath = async (item: TriageCopyItem, filePath: string) => {
    setOpenDiffByKey((prev) => ({
      ...prev,
      [item.key]: { loading: true, path: filePath, file: null, error: null },
    }));
    try {
      const diff = await api.diff({
        locationId: item.locationId,
        name: item.copy.name,
        preview: item.copy.preview,
        path: filePath,
      });
      setOpenDiffByKey((prev) => ({
        ...prev,
        [item.key]: { loading: false, path: filePath, file: diff, error: null },
      }));
    } catch (err) {
      const message = isStalePreviewApiError(err)
        ? "预览已过期（磁盘状态已变化），已自动刷新最新状态，请重试查看差异。"
        : isInstallerConflictApiError(err)
          ? formatInstallerConflictMessage(err)
          : (err as Error).message;
      setOpenDiffByKey((prev) => ({
        ...prev,
        [item.key]: { loading: false, path: filePath, file: null, error: message },
      }));
      if (isStalePreviewApiError(err)) {
        void onRefresh().catch(() => {});
      }
    }
  };

  const toggleDiff = async (item: TriageCopyItem) => {
    const existing = openDiffByKey[item.key];
    if (existing) {
      setOpenDiffByKey((prev) => {
        const next = { ...prev };
        delete next[item.key];
        return next;
      });
      return;
    }
    const preferredChange =
      item.copy.changes.find((c) => c.path === "SKILL.md") ??
      item.copy.changes.find((c) => Boolean(c.local)) ??
      item.copy.changes[0];
    if (!preferredChange) return;
    await loadDiffForPath(item, preferredChange.path);
  };

  const executeCopyAction = async (
    item: TriageCopyItem,
    action: "refresh" | "update" | "repair" | "replace" | "uninstall" | "archive",
  ) => {
    const needsConfirm = action === "replace" || action === "archive";
    setBusyKey(item.key);
    onActionError("");
    try {
      const res = await api.changeCopy({
        locationId: item.locationId,
        name: item.copy.name,
        preview: item.copy.preview,
        action,
        confirm: needsConfirm ? item.copy.name : undefined,
      });
      setConfirmState(null);
      const historyRecorded = !res.historyWarning && Boolean(res.historyEntry);
      const warningSuffix = res.historyWarning ? ` ${res.historyWarning}` : "";
      let actionTitle: string;
      if (action === "replace") {
        actionTitle = `已自动备份本地修改并将 ${item.locationDisplay}/${item.copy.name} 更新为仓库新版。${warningSuffix}`;
        onActionSuccess(actionTitle, res.backup ?? null, historyRecorded);
      } else if (action === "archive") {
        const archiveKindLabel = item.copy.isExternalManaged
          ? "外部源副本"
          : item.copy.isLocalAdopted
            ? "本地接管副本"
            : "退役副本";
        actionTitle = `已安全备份并从 ${item.locationDisplay}/${item.copy.name} 移除${archiveKindLabel}。${warningSuffix}`;
        onActionSuccess(actionTitle, res.backup ?? null, historyRecorded);
      } else if (action === "uninstall") {
        actionTitle = `已卸载无改动的退役副本 ${item.locationDisplay}/${item.copy.name}。${warningSuffix}`;
        onActionSuccess(actionTitle, null, historyRecorded);
      } else if (action === "refresh") {
        actionTitle = `已刷新 ${item.locationDisplay}/${item.copy.name} 的受管回执（本地文件零改动）。${warningSuffix}`;
        onActionSuccess(actionTitle, null, historyRecorded);
      } else if (action === "update") {
        actionTitle = `已将 ${item.locationDisplay}/${item.copy.name} 更新至仓库最新版本。${warningSuffix}`;
        onActionSuccess(actionTitle, null, historyRecorded);
      } else {
        actionTitle = `已补齐 ${item.locationDisplay}/${item.copy.name} 的缺失文件。${warningSuffix}`;
        onActionSuccess(actionTitle, null, historyRecorded);
      }
      if (res.historyWarning) {
        const persistentMsg = res.backup
          ? `${actionTitle} 原副本已备份至 ${res.backup}（未写入操作历史，请妥善保留该备份路径）`
          : actionTitle;
        onGlobalWarning?.(persistentMsg);
      }
      try {
        await onRefresh();
      } catch {
      }
    } catch (err) {
      if (isStalePreviewApiError(err)) {
        setConfirmState(null);
        setOpenDiffByKey((prev) => {
          if (!(item.key in prev)) return prev;
          const next = { ...prev };
          delete next[item.key];
          return next;
        });
        onActionError(
          `${item.locationDisplay}/${item.copy.name}：预览已过期（磁盘状态已变化），已自动刷新最新状态，请核对后重试。`,
        );
        try {
          await onRefresh();
        } catch {
        }
      } else if (isInstallerConflictApiError(err)) {
        onActionError(`${item.locationDisplay}/${item.copy.name}：${formatInstallerConflictMessage(err)}`);
      } else {
        onActionError(`${item.locationDisplay}/${item.copy.name}：${(err as Error).message}`);
      }
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0 overflow-hidden mb-4">
      <CardHeader className="px-5 py-4 border-b border-[#eae8e2]">
        <CardTitle className="text-[15px]">副本漂移与退役精修 ({items.length})</CardTitle>
        <CardDescription className="text-xs">
          直接内联比对仓库版本与本地版本文本差异；破坏性替换或归档前均完整备份至{" "}
          <code className="path">{backupBaseDisplay}/skills/&lt;目录&gt;/</code>，可在「历史」页一键恢复。
        </CardDescription>
      </CardHeader>

      {items.length === 0 ? (
        <CardContent className="py-10 text-center text-xs text-muted-foreground">
          当前筛选分类下暂无待处理的副本漂移或退役条目。
        </CardContent>
      ) : (
        <CardContent className="p-0 divide-y divide-[#eae8e2]">
          {items.map((item) => {
            const { copy } = item;
            const badge = describeTriageCopyBadge(item);
            const isKept = keptKeys.has(item.key);
            const diffState = openDiffByKey[item.key];
            const isBusy = busyKey !== null;
            const isRowBusy = busyKey === item.key;
            const isConfirming = confirmState?.key === item.key ? confirmState.action : null;

            const hasRetiredLocalChanges =
              Boolean(copy.retired) &&
              (copy.state === "local-changed" || (copy.preservedUserFiles?.length ?? 0) > 0);
            const hasUpstreamSource = copy.hasActiveSource ?? (!copy.retired && !copy.isLocalAdopted);
            const canKeepLocal =
              copy.state === "local-changed" ||
              copy.state === "both-changed" ||
              hasRetiredLocalChanges;
            const canRefreshReceipt = copy.allowedActions.includes("refresh");
            const showRefreshButton =
              !copy.retired &&
              hasUpstreamSource &&
              ["receipt-pending", "version-changed", "local-changed", "both-changed"].includes(
                copy.state,
              );
            const canUpdateRepo =
              !copy.retired &&
              hasUpstreamSource &&
              copy.state === "source-changed" &&
              copy.allowedActions.includes("update");
            const canRepairMissing =
              !copy.retired && hasUpstreamSource && copy.allowedActions.includes("repair");
            const canReplaceWithBackup =
              !copy.retired &&
              hasUpstreamSource &&
              (copy.state === "local-changed" || copy.state === "both-changed");
            const canUninstallRetired =
              Boolean(copy.retired) && copy.allowedActions.includes("uninstall");
            const canArchiveRetired =
              Boolean(copy.retired) && !canUninstallRetired && hasRetiredLocalChanges;
            const canArchiveStandalone =
              !copy.retired &&
              Boolean(copy.isLocalAdopted || copy.isExternalManaged || !hasUpstreamSource) &&
              (copy.state === "local-changed" || copy.state === "both-changed");

            const backupPreviewPath = `${backupBaseDisplay}/skills/${item.locationId}/<时间戳>-${copy.name}`;

            return (
              <div
                key={item.key}
                data-triage-copy={item.key}
                className={cn(
                  "p-4 flex flex-col gap-2.5 text-xs transition-colors min-w-0",
                  isKept ? "bg-[#faf9f6]/70" : "bg-white",
                )}
              >
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className="font-mono text-[13.5px] font-semibold text-[#1a1918]">
                      {copy.name}
                    </span>
                    <ToneBadge tone={badge.tone}>{badge.label}</ToneBadge>
                    {isKept && <ToneBadge tone="ok">已保留本地，暂不处理</ToneBadge>}
                    <LocalPath
                      display={`${item.locationDisplay}/${copy.name}`}
                      copyPath={copy.installDir}
                      reveal={{
                        kind: "location",
                        locationId: item.locationId,
                        skillName: copy.name,
                      }}
                      codeClassName="break-all text-[#57544f]"
                    />
                  </div>

                  {copy.changes.length > 0 && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => void toggleDiff(item)}
                    >
                      <FileDiffIcon className="size-3" />
                      {diffState ? "收起差异对比" : "展开差异对比"}
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-3 flex-wrap text-[11.5px] text-[#6a675f]">
                  <span>读取宿主：{copy.readers.length > 0 ? copy.readers.join("、") : "暂无"}</span>
                  {copy.renamedTo && (
                    <span>
                      替代技能：<code className="path">{copy.renamedTo}</code>
                    </span>
                  )}
                  {(copy.preservedUserFiles?.length ?? 0) > 0 && (
                    <span>保留定制文件：{copy.preservedUserFiles!.join("、")}</span>
                  )}
                  {copy.reason && <span className="text-[#b45309]">{copy.reason}</span>}
                </div>

                {copy.changes.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] text-muted-foreground">变更文件：</span>
                    {copy.changes.map((chg) => {
                      const activeFile = diffState?.path === chg.path;
                      const tags = [
                        chg.source ? `仓库${CHANGE_KIND_LABELS[chg.source] ?? chg.source}` : "",
                        chg.local ? `本地${CHANGE_KIND_LABELS[chg.local] ?? chg.local}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <button
                          key={chg.path}
                          type="button"
                          onClick={() => void loadDiffForPath(item, chg.path)}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer",
                            activeFile
                              ? "border-[#1a1918] bg-[#1a1918] text-white"
                              : "border-[#dad7ce] bg-[#faf9f6] text-[#1a1918] hover:bg-[#efede7]",
                          )}
                        >
                          <span>{chg.path}</span>
                          {tags && (
                            <span
                              className={cn(
                                "font-sans text-[10px]",
                                activeFile ? "text-[#e5e3dc]" : "text-[#78746c]",
                              )}
                            >
                              ({tags})
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {diffState && (
                  <div>
                    {diffState.loading ? (
                      <div className="rounded-xl border border-[#eae8e2] bg-[#faf9f6] p-3 flex items-center gap-2 text-xs text-muted-foreground">
                        <Spinner className="size-3.5" /> 正在比对仓库版本与本地版本…
                      </div>
                    ) : diffState.error ? (
                      <Alert variant="error">
                        <AlertTriangleIcon className="size-4" />
                        <AlertTitle>读取差异失败</AlertTitle>
                        <AlertDescription>{diffState.error}</AlertDescription>
                      </Alert>
                    ) : diffState.file ? (
                      <InlineCopyDiffView file={diffState.file} />
                    ) : null}
                  </div>
                )}

                <div className="flex items-center gap-2 flex-wrap pt-1">
                  {canKeepLocal && (
                    <Button
                      size="xs"
                      variant={isKept ? "default" : "outline"}
                      disabled={isBusy}
                      onClick={() => onToggleKeepLocal(item.key)}
                    >
                      <CheckIcon className="size-3" />
                      {isKept ? "恢复待处理" : "保留本地不动"}
                    </Button>
                  )}

                  {canUpdateRepo && (
                    <Button
                      size="xs"
                      disabled={isBusy}
                      onClick={() => void executeCopyAction(item, "update")}
                    >
                      {isRowBusy ? <Spinner className="size-3" /> : <RefreshCwIcon className="size-3" />}
                      更新为仓库新版
                    </Button>
                  )}

                  {canRepairMissing && (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void executeCopyAction(item, "repair")}
                    >
                      {isRowBusy ? <Spinner className="size-3" /> : null}
                      补齐缺失文件
                    </Button>
                  )}

                  {showRefreshButton && (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={isBusy || !canRefreshReceipt}
                      title={
                        canRefreshReceipt
                          ? "两端内容已一致，仅刷新受管回执而不重写文件"
                          : "需先将本地修改同步回仓库源码使两端字节一致，方可仅刷新回执"
                      }
                      onClick={() => void executeCopyAction(item, "refresh")}
                    >
                      {isRowBusy && canRefreshReceipt ? <Spinner className="size-3" /> : null}
                      已手工带回源码，仅刷新回执
                    </Button>
                  )}

                  {canReplaceWithBackup && (
                    <Button
                      size="xs"
                      variant="outline"
                      className="border-[#dfa056] text-[#92400e] hover:bg-[#fffbeb]"
                      disabled={isBusy}
                      onClick={() =>
                        setConfirmState(
                          isConfirming === "replace" ? null : { key: item.key, action: "replace" },
                        )
                      }
                    >
                      <ArchiveIcon className="size-3" />
                      自动备份本地修改并替换为新版
                    </Button>
                  )}

                  {canUninstallRetired && (
                    <Button
                      size="xs"
                      variant="outline"
                      className="border-[#e5a4a0] text-[#b42318] hover:bg-[#fef2f2]"
                      disabled={isBusy}
                      onClick={() => void executeCopyAction(item, "uninstall")}
                    >
                      {isRowBusy ? <Spinner className="size-3" /> : <Trash2Icon className="size-3" />}
                      卸载退役副本
                    </Button>
                  )}

                  {(canArchiveRetired || canArchiveStandalone) && (
                    <Button
                      size="xs"
                      variant="outline"
                      className="border-[#dfa056] text-[#92400e] hover:bg-[#fffbeb]"
                      disabled={isBusy}
                      onClick={() =>
                        setConfirmState(
                          isConfirming === "archive" ? null : { key: item.key, action: "archive" },
                        )
                      }
                    >
                      <ArchiveIcon className="size-3" />
                      {canArchiveRetired ? "备份并移除退役副本" : "备份并移除副本"}
                    </Button>
                  )}
                </div>

                {isConfirming && (
                  <div className="rounded-xl border border-[#f59e0b]/50 bg-[#fffbeb] p-3 flex items-center justify-between gap-3 flex-wrap">
                    <div className="min-w-0 flex-1 text-xs text-[#78350f]">
                      <span className="font-semibold">备份落点预览：</span>
                      将先把当前本地目录完整备份至{" "}
                      <code className="path font-semibold text-[#1a1918] break-all">
                        {backupPreviewPath}
                      </code>
                      （可在「历史」页一键恢复），
                      {isConfirming === "replace" ? "再写入仓库新版副本。" : "再从当前目录安全移除。"}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={isBusy}
                        onClick={() => setConfirmState(null)}
                      >
                        取消
                      </Button>
                      <Button
                        size="xs"
                        disabled={isBusy}
                        onClick={() => void executeCopyAction(item, isConfirming)}
                      >
                        {isRowBusy ? <Spinner className="size-3" /> : null}
                        {isConfirming === "replace" ? "确认备份并替换" : "确认备份并移除"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      )}
    </Card>
  );
}

function formatUpstreamWriteComparison(agent: AgentInfo): { label: string; mismatch: boolean } {
  if (agent.upstreamWrite === "shared") {
    return { label: "共享 ~/.agents/skills", mismatch: false };
  }
  if (agent.upstreamWrite === "own") {
    if (agent.writeMode === "shared") {
      return { label: "上游写私有 · 本仓改写共享去重", mismatch: true };
    }
    return { label: "独立专属目录", mismatch: false };
  }
  return { label: "上游未收录", mismatch: false };
}

function IssuesOverviewCard({
  model,
  issues,
  hideWhenEmpty = false,
  onFixIssue,
  onOpenForeign,
}: {
  model: WorkspaceModel;
  issues: DirectoryIssue[];
  hideWhenEmpty?: boolean;
  onFixIssue: (issue: DirectoryIssue) => Promise<string | null>;
  onOpenForeign: (target: ForeignTargetRef) => void;
}) {
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [removingDuplicates, setRemovingDuplicates] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const [fixNotice, setFixNotice] = useState<string | null>(null);
  const dupIssues = issues.filter((i) => i.kind === "duplicate-remove" && i.preview);
  const dupCount = dupIssues.length;

  if (hideWhenEmpty && issues.length === 0 && !fixNotice && !fixError) {
    return null;
  }

  const removeDuplicates = async () => {
    setFixError(null);
    setFixNotice(null);
    setRemovingDuplicates(true);
    let doneCount = 0;
    let lastWarning: string | null = null;
    try {
      for (const iss of dupIssues) {
        setFixingId(iss.id);
        try {
          const warning = await onFixIssue(iss);
          if (warning) lastWarning = warning;
        } catch (err) {
          setFixError(`已移除 ${doneCount}/${dupCount} 项。在 ${iss.locationDisplay}/${iss.skillName} 停止。${(err as Error).message}`);
          return;
        }
        doneCount++;
      }
      setFixNotice(
        lastWarning
          ? `已移除 ${doneCount} 个重复副本。${lastWarning}`
          : `已移除 ${doneCount} 个重复副本。可在「历史」页查看卸载记录。`,
      );
    } finally {
      setFixingId(null);
      setRemovingDuplicates(false);
    }
  };

  return (
    <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0 overflow-hidden">
      <CardHeader className="px-5 py-4 border-b border-[#eae8e2]">
        <CardTitle className="text-[15px]">目录问题与重复副本</CardTitle>
        <CardDescription className="text-xs">
          保留共享目录并一键清理冗余私有副本；坏链接与外来目录保持不动，绝不覆盖。
        </CardDescription>
        {dupCount > 0 && (
          <CardAction>
            <Button
              size="xs"
              variant="outline"
              disabled={fixingId !== null}
              onClick={removeDuplicates}
            >
              {removingDuplicates ? <Spinner className="size-3" /> : null}
              移除受管重复副本 ({dupCount})
            </Button>
          </CardAction>
        )}
      </CardHeader>

      {fixError && (
        <div className="px-5 pt-3">
          <Alert variant="error">
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>目录修复失败</AlertTitle>
            <AlertDescription>{fixError}</AlertDescription>
          </Alert>
        </div>
      )}
      {fixNotice && (
        <div className="px-5 pt-3">
          <Alert variant="success">
            <CheckIcon className="size-4" />
            <AlertTitle>{fixNotice}</AlertTitle>
          </Alert>
        </div>
      )}
      {issues.length === 0 ? (
        <CardContent className="py-12 text-center text-sm text-muted-foreground flex flex-col items-center gap-2">
          <span className="inline-flex items-center justify-center size-9 rounded-full bg-[#e8f6ee] text-[#177245]">
            <CheckIcon className="size-5" />
          </span>
          <div>本机所有技能目录健康，无坏链接、重复加载或同名冲突。</div>
        </CardContent>
      ) : (
        <>
          <CardContent className="p-0">
            <Table className="table-fixed w-full">
              <TableHeader>
                <TableRow className="bg-[#faf9f6]">
                  <TableHead className="w-[115px] whitespace-normal">风险类型</TableHead>
                  <TableHead className="w-[175px] whitespace-normal">技能名称</TableHead>
                  <TableHead className="w-[215px] whitespace-normal">所在目录</TableHead>
                  <TableHead className="whitespace-normal">原因与安全处置方式</TableHead>
                  <TableHead className="w-[165px] text-right whitespace-normal">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {issues.map((iss) => {
                  const issLoc = model.locById.get(iss.locationId);
                  const issCopyPath = issLoc
                    ? joinNativePath(issLoc.path, iss.skillName)
                    : `${iss.locationDisplay}/${iss.skillName}`;
                  const isForeignOrBroken = iss.kind === "broken-link" || iss.kind === "conflict-takeover";
                  const openForeignRow = () =>
                    onOpenForeign({
                      locationId: iss.locationId,
                      locationDisplay: iss.locationDisplay,
                      name: iss.skillName,
                    });
                  return (
                  <TableRow
                    key={iss.id}
                    className={isForeignOrBroken ? "cursor-pointer hover:bg-[#faf9f6]" : undefined}
                    onClick={isForeignOrBroken ? openForeignRow : undefined}
                  >
                    <TableCell className="whitespace-normal align-top">
                      <ToneBadge tone={iss.tone}>{iss.kindLabel}</ToneBadge>
                    </TableCell>
                    <TableCell className="whitespace-normal break-words align-top font-mono text-xs font-medium text-[#1a1918]">
                      {iss.skillName}
                    </TableCell>
                    <TableCell
                      className="whitespace-normal break-all align-top"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <LocalPath
                        display={iss.locationDisplay}
                        copyPath={issCopyPath}
                        reveal={{ kind: "location", locationId: iss.locationId, skillName: iss.skillName }}
                        codeClassName="break-all"
                      />
                    </TableCell>
                    <TableCell className="whitespace-normal break-words align-top text-xs text-[#57544f]">
                      {iss.detail}
                    </TableCell>
                    <TableCell
                      className="whitespace-normal align-top text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isForeignOrBroken ? (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={fixingId !== null}
                          onClick={openForeignRow}
                        >
                          {iss.kind === "broken-link" ? "预览与清理" : "预览与接管"}
                        </Button>
                      ) : (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={!iss.preview || fixingId !== null}
                          onClick={async () => {
                            setFixingId(iss.id);
                            setFixError(null);
                            setFixNotice(null);
                            try {
                              const warning = await onFixIssue(iss);
                              setFixNotice(
                                `已处理 ${iss.locationDisplay}/${iss.skillName}（${iss.fixLabel}）。${warning ? ` ${warning}` : ""}`,
                              );
                            } catch (err) {
                              setFixError(`${iss.locationDisplay}/${iss.skillName}：${(err as Error).message}`);
                            } finally {
                              setFixingId(null);
                            }
                          }}
                        >
                          {fixingId === iss.id ? <Spinner className="size-3" /> : null}
                          {iss.preview ? iss.fixLabel : "仅查看"}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
      <CardFooter className="bg-[#faf9f6] border-t border-[#eae8e2] px-5 py-3 text-xs text-muted-foreground flex justify-between flex-wrap gap-2">
            <span>移除前会重新核对两处副本。共享目录中的文件保持原样。</span>
            <span>可移除 {dupCount} 项 · 其他待核对 {issues.length - dupCount} 项</span>
          </CardFooter>
        </>
      )}
    </Card>
  );
}

function ForeignEntriesCard({
  rows,
  notice,
  showEmpty = false,
  onOpenForeign,
}: {
  rows: TriageForeignEntry[];
  notice: string | null;
  showEmpty?: boolean;
  onOpenForeign: (target: ForeignTargetRef) => void;
}) {
  if (rows.length === 0 && !notice && !showEmpty) return null;

  const badgeForStatus = ({ status, linkState }: SkillEntry): { label: string; tone: "info" | "muted" | "warn" | "bad" } => {
    if (linkState === "broken-managed-link") return { label: "受管断链", tone: "warn" };
    if (status === "foreign-link" || status === "repo-link") return { label: "外来软链", tone: "info" };
    if (status === "foreign-dir") return { label: "外来目录", tone: "muted" };
    if (status === "broken-link") return { label: "坏链接", tone: "warn" };
    return { label: "异常条目", tone: "bad" };
  };

  return (
    <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0 overflow-hidden mt-4">
      <CardHeader className="px-5 py-4 border-b border-[#eae8e2]">
        <CardTitle className="text-[15px]">存量外来技能与软链 ({rows.length})</CardTitle>
        <CardDescription className="text-xs">
          其他工具（如 <code className="path">npx skills add</code> 或宿主插件）写入的软链与未纳管目录。点击任意条目可只读预览{" "}
          <code className="path">SKILL.md</code> 与文件清单，一键无损接管为受管独立副本或安全备份移除。
        </CardDescription>
      </CardHeader>

      {notice && (
        <div className="px-5 pt-3">
          <Alert variant="success">
            <CheckIcon className="size-4" />
            <AlertTitle>{notice}</AlertTitle>
          </Alert>
        </div>
      )}

      {rows.length === 0 ? (
        <CardContent className="py-8 text-center text-xs text-muted-foreground">
          所有外来技能与软链均已处理完毕。
        </CardContent>
      ) : (
        <CardContent className="p-0">
          <Table className="table-fixed w-full">
            <TableHeader>
              <TableRow className="bg-[#faf9f6]">
                <TableHead className="w-[115px] whitespace-normal">条目类型</TableHead>
                <TableHead className="w-[175px] whitespace-normal">技能名称</TableHead>
                <TableHead className="w-[215px] whitespace-normal">所在目录</TableHead>
                <TableHead className="whitespace-normal">软链指向与功能摘要</TableHead>
                <TableHead className="w-[165px] text-right whitespace-normal">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const badge = badgeForStatus(row.entry);
                const copyPath = joinNativePath(row.locationPath, row.entry.name);
                const canAdoptCandidate =
                  row.entry.status === "foreign-link" ||
                  row.entry.status === "foreign-dir" ||
                  row.entry.status === "repo-link";
                const open = () =>
                  onOpenForeign({
                    locationId: row.locationId,
                    locationDisplay: row.locationDisplay,
                    name: row.entry.name,
                  });
                return (
                  <TableRow
                    key={row.key}
                    className="cursor-pointer hover:bg-[#faf9f6]"
                    onClick={open}
                  >
                    <TableCell className="whitespace-normal align-top">
                      <ToneBadge tone={badge.tone}>{badge.label}</ToneBadge>
                    </TableCell>
                    <TableCell className="whitespace-normal break-words align-top font-mono text-xs font-medium text-[#1a1918]">
                      {row.entry.name}
                    </TableCell>
                    <TableCell
                      className="whitespace-normal break-all align-top"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <LocalPath
                        display={row.locationDisplay}
                        copyPath={copyPath}
                        reveal={{ kind: "location", locationId: row.locationId, skillName: row.entry.name }}
                        codeClassName="break-all"
                      />
                    </TableCell>
                    <TableCell className="whitespace-normal break-words align-top text-xs text-[#57544f]">
                      {row.entry.linkTarget && (
                        <div className="font-mono text-[11px] text-[#1a1918] break-all">
                          → {row.entry.linkTarget}
                        </div>
                      )}
                      {row.entry.error ? (
                        <div className="text-[#b45309]">{row.entry.error}</div>
                      ) : row.entry.description ? (
                        <div className="line-clamp-2">{row.entry.description}</div>
                      ) : (
                        <span className="text-muted-foreground">点击预览文件清单与 SKILL.md</span>
                      )}
                    </TableCell>
                    <TableCell
                      className="whitespace-normal align-top text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button size="xs" variant="outline" onClick={open}>
                        {canAdoptCandidate ? "预览与接管" : "预览与移除"}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      )}
    </Card>
  );
}

function AgentRoutingCard({
  snapshot,
  model,
  selectedAgents,
  setSelectedAgents,
}: {
  snapshot: Snapshot;
  model: WorkspaceModel;
  selectedAgents: string[];
  setSelectedAgents: React.Dispatch<React.SetStateAction<string[]>>;
}) {
  const [agentMarket, setAgentMarket] = useState<"all" | "intl" | "cn">("all");
  const [onlyDetected, setOnlyDetected] = useState(false);
  const selectedAgentSet = useMemo(() => new Set(selectedAgents), [selectedAgents]);

  const visibleAgents = useMemo(
    () =>
      snapshot.agents.filter((a) => {
        if (agentMarket !== "all" && a.market !== agentMarket) return false;
        if (onlyDetected && !a.detected) return false;
        return true;
      }),
    [snapshot.agents, agentMarket, onlyDetected],
  );

  return (
    <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0 overflow-hidden">
      <CardHeader className="px-5 py-4 border-b border-[#eae8e2]">
        <CardTitle className="text-[15px]">18 个编程 Agent 读取路径与写入决策</CardTitle>
        <CardDescription className="text-xs">
          区分「Agent 读取路径」与「实际安装写入路径」：全局直读 <code className="path">~/.agents/skills</code>{" "}
          的宿主统一只写共享目录避免双写重复加载；未实机核实宿主默认不勾。
        </CardDescription>
        <CardAction>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex rounded-lg border border-[#e2dfd7] bg-[#faf9f6] p-0.5 text-xs">
              {(
                [
                  ["all", "全部"],
                  ["intl", "国际"],
                  ["cn", "国内"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setAgentMarket(val)}
                  className={cn(
                    "px-2.5 py-1 rounded-md",
                    agentMarket === val ? "bg-white text-[#1a1918] font-medium shadow-2xs" : "text-[#6b6861]",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-xs text-[#5c5a55] cursor-pointer">
              <Checkbox checked={onlyDetected} onCheckedChange={(v) => setOnlyDetected(Boolean(v))} />
              仅已检测
            </label>
          </div>
        </CardAction>
      </CardHeader>

      <CardContent className="p-0">
        <Table className="table-fixed w-full">
          <TableHeader>
            <TableRow className="bg-[#faf9f6]">
              <TableHead className="w-[46px] whitespace-normal">目标</TableHead>
              <TableHead className="w-[162px] whitespace-normal">Agent 与探测信号</TableHead>
              <TableHead className="w-[205px] whitespace-normal">读取路径（按优先级）</TableHead>
              <TableHead className="w-[172px] whitespace-normal">安装写入决策</TableHead>
              <TableHead className="w-[155px] whitespace-normal">上游默认对照</TableHead>
              <TableHead className="whitespace-normal">取舍依据与核实等级</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleAgents.map((agent) => {
              const checked = selectedAgentSet.has(agent.id);
              const writeLocId = agent.writeMode === "shared" ? "shared" : agent.ownLocationId;
              const writeLoc = model.locById.get(writeLocId);
              const writeDest = formatAgentWriteDest(agent, model.locById);
              const upstreamCmp = formatUpstreamWriteComparison(agent);
              return (
                <TableRow key={agent.id}>
                  <TableCell className="whitespace-normal align-top">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => setSelectedAgents((prev) => toggleAgentId(prev, agent.id))}
                      aria-label={`安装给 ${agent.name}`}
                    />
                  </TableCell>
                  <TableCell className="whitespace-normal break-words align-top">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[13px] text-[#1a1918]">{agent.name}</span>
                      {agent.market === "cn" && <ToneBadge tone="muted">国内</ToneBadge>}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                      {agent.detected ? (
                        <ToneBadge tone="ok">已检测</ToneBadge>
                      ) : (
                        <ToneBadge tone="muted">未检测</ToneBadge>
                      )}
                      <span className="text-[11px] text-muted-foreground break-all">
                        {agent.detectReason}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal break-words align-top">
                    <div className="flex flex-col gap-1">
                      {agent.reads.map((r, idx) => {
                        const rLoc = model.locById.get(r.locationId);
                        return (
                          <div key={`${r.locationId}-${r.conditional ?? "always"}`} className="text-xs leading-snug">
                            <span className="text-muted-foreground mr-1">{idx + 1}.</span>
                            <LocalPath
                              display={rLoc?.display ?? r.locationId}
                              copyPath={rLoc?.path ?? r.locationId}
                              reveal={rLoc ? { kind: "location", locationId: r.locationId } : undefined}
                              codeClassName="break-all"
                            />
                            {r.shadowsShared && (
                              <span className="text-[11px] text-[#177245] ml-1">（同名优先不重复）</span>
                            )}
                            {r.conditional && (
                              <div className="text-[11px] text-[#8a867e] pl-3">条件：{r.conditional}</div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal break-words align-top">
                    <div className="flex flex-col gap-1">
                      <LocalPath
                        display={writeLoc?.display ?? writeDest}
                        copyPath={writeLoc?.path ?? writeDest}
                        suffix={agent.writeMode === "shared" ? "（共享）" : undefined}
                        reveal={writeLoc ? { kind: "location", locationId: writeLocId } : undefined}
                        codeClassName="break-all font-medium text-[#1a1918]"
                      />
                      <span className="text-[11px] text-muted-foreground">
                        {agent.writeMode === "shared" ? "统一写共享避免双写" : "需写独立专属目录"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal break-words align-top text-xs">
                    {upstreamCmp.mismatch ? (
                      <div className="flex flex-col gap-1 items-start">
                        <ToneBadge tone="info">本仓去重优化</ToneBadge>
                        <span className="text-[11px] text-[#57544f] leading-snug">{upstreamCmp.label}</span>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">{upstreamCmp.label}</span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-normal break-words align-top">
                    <div className="flex flex-col gap-1">
                      <div>
                        <EvidenceBadge level={agent.evidenceLevel} />
                      </div>
                      {agent.decisionNote ? (
                        <p className="text-xs text-[#57544f] leading-relaxed">{agent.decisionNote}</p>
                      ) : agent.skillNote ? (
                        <p className="text-xs text-muted-foreground leading-relaxed">{agent.skillNote}</p>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function LocationsOverviewCard({
  model,
  onRefresh,
  onOpenForeign,
}: {
  model: WorkspaceModel;
  onRefresh: () => Promise<void>;
  onOpenForeign: (target: ForeignTargetRef) => void;
}) {
  const [showEmptyDirs, setShowEmptyDirs] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmClearKey, setConfirmClearKey] = useState<string | null>(null);
  const [dirError, setDirError] = useState<string | null>(null);
  const [dirNotice, setDirNotice] = useState<string | null>(null);
  const [dirWarning, setDirWarning] = useState<string | null>(null);
  const targetKeySet = useMemo(() => new Set(model.targets.map((t) => t.key)), [model.targets]);

  const visibleLocations = useMemo(
    () =>
      model.uniqueLocations.filter(
        (loc) => showEmptyDirs || loc.exists || targetKeySet.has(loc.normalizedKey),
      ),
    [model.uniqueLocations, showEmptyDirs, targetKeySet],
  );

  const removeRepoSkillsInDir = async (locKey: string, locDisplay: string, skillNames: string[]) => {
    if (skillNames.length === 0) return;
    setBusyKey(locKey);
    setDirError(null);
    setDirNotice(null);
    setDirWarning(null);
    try {
      const res = await api.applySkills({
        verb: "uninstall",
        agents: [],
        skills: skillNames,
        onlyKeys: [locKey],
      });
      setConfirmClearKey(null);
      setDirWarning(res.historyWarning ?? null);
      const failedTargets = res.targets.filter((t) => !t.ok || Boolean(t.error));
      if (failedTargets.length > 0) {
        setDirError(
          failedTargets
            .map((t) => `${t.display}：${t.error || "目录操作失败"}`)
            .join("；"),
        );
      } else {
        const skippedText = res.targets
          .flatMap((t) => t.skipped.map((item) => `${item.name} · ${item.reason}`))
          .join("，");
        setDirNotice(
          `${locDisplay} · 移除 ${res.targets[0]?.removed.length ?? 0} 项。${skippedText}`,
        );
      }
      try {
        await onRefresh();
      } catch {
      }
    } catch (err) {
      setDirError((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0 overflow-hidden">
      <CardHeader className="px-5 py-4 border-b border-[#eae8e2]">
        <CardTitle className="text-[15px]">物理技能目录清单（按平台路径归一化去重）</CardTitle>
        <CardDescription className="text-xs">
          支持按目录展开查看已安装的本仓技能、单独移除或清空某个停用宿主目录的本仓副本（绝不触碰外来真实目录）。
        </CardDescription>
        <CardAction>
          <label className="flex items-center gap-1.5 text-xs text-[#5c5a55] cursor-pointer">
            <Checkbox
              checked={showEmptyDirs}
              onCheckedChange={(v) => setShowEmptyDirs(Boolean(v))}
            />
            显示本机不存在的登记目录 ({model.uniqueLocations.length})
          </label>
        </CardAction>
      </CardHeader>

      {dirError && (
        <div className="px-5 pt-3">
          <Alert variant="error">
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>目录操作失败</AlertTitle>
            <AlertDescription>{dirError}</AlertDescription>
          </Alert>
        </div>
      )}
      {dirNotice && (
        <div className="px-5 pt-3">
          <Alert variant="success">
            <CheckIcon className="size-4" />
            <AlertTitle>{dirNotice}</AlertTitle>
          </Alert>
        </div>
      )}
      {dirWarning && (
        <div className="px-5 pt-3">
          <Alert variant="warning">
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>操作历史记录提示</AlertTitle>
            <AlertDescription>{dirWarning}</AlertDescription>
          </Alert>
        </div>
      )}

      <CardContent className="p-0">
        <Table className="table-fixed w-full">
          <TableHeader>
            <TableRow className="bg-[#faf9f6]">
              <TableHead className="w-[235px] whitespace-normal">物理目录</TableHead>
              <TableHead className="w-[130px] whitespace-normal">当前角色</TableHead>
              <TableHead className="w-[200px] whitespace-normal">目录内容统计</TableHead>
              <TableHead className="whitespace-normal">无条件读取此目录的 Agent</TableHead>
              <TableHead className="w-[175px] text-right whitespace-normal">按目录管理</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleLocations.map((loc) => {
              const isTarget = targetKeySet.has(loc.normalizedKey);
              const adoptedSet = new Set(
                loc.copies.filter((c) => c.isLocalAdopted).map((c) => c.name),
              );
              const linkLabels = new Map(loc.copies.filter((c) => c.linkTarget).map((c) => [c.name, copyLabels[c.state]]));
              const repoNames: string[] = [];
              const adoptedNames: string[] = [];
              const foreignList: SkillEntry[] = [];
              let brokenCount = 0;
              for (const e of loc.entries) {
                if (e.status === "managed") {
                  if (adoptedSet.has(e.name)) adoptedNames.push(e.name);
                  else repoNames.push(e.name);
                } else if (e.status === "foreign-dir" || e.status === "foreign-link" || e.status === "repo-link") {
                  foreignList.push(e);
                } else if (e.status === "broken-link" || e.status === "anomaly") {
                  brokenCount += 1;
                  foreignList.push(e);
                }
              }
              const foreignCount = foreignList.length - brokenCount;
              const hasAnyDetails = repoNames.length + adoptedNames.length + foreignList.length > 0;
              const unconditionalReaderIds = model.unconditionalReaderIdsByKey.get(loc.normalizedKey) ?? [];
              const isExpanded = expandedKey === loc.normalizedKey;
              const isConfirmingClear = confirmClearKey === loc.normalizedKey;

              return (
                <TableRow key={loc.normalizedKey}>
                  <TableCell className="whitespace-normal break-all align-top">
                    <LocalPath
                      display={loc.display}
                      copyPath={loc.path}
                      reveal={{ kind: "location", locationId: loc.id }}
                      codeClassName="font-medium text-[#1a1918] break-all"
                    />
                    {loc.viaEnv && (
                      <div className="mt-1">
                        <ToneBadge tone="info">环境变量 {loc.viaEnv}</ToneBadge>
                      </div>
                    )}
                    {isExpanded && hasAnyDetails && (
                      <div className="mt-2.5 flex flex-wrap gap-1 pt-2 border-t border-[#eae8e2]">
                        {repoNames.map((name) => (
                          <span
                            key={`repo:${name}`}
                            className="inline-flex items-center gap-1 rounded-md border border-[#d6d3cb] bg-[#faf9f6] px-1.5 py-0.5 font-mono text-[11px] text-[#1a1918]"
                          >
                            {name}
                            {linkLabels.has(name) && (
                              <span className="font-sans text-[10px] text-[#2563eb]">{linkLabels.get(name)}</span>
                            )}
                            <button
                              type="button"
                              title={`在文件管理器中定位 ${joinNativePath(loc.path, name)}`}
                              aria-label="打开所在文件夹"
                              className="text-[#8a867e] hover:text-[#1a1918] leading-none cursor-pointer"
                              onClick={() => void api.revealPath({ kind: "location", locationId: loc.id, skillName: name })}
                            >
                              <FolderOpenIcon className="size-3" />
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              title={`仅从 ${loc.display} 移除 ${name}`}
                              className="text-[#b42318] hover:underline font-bold leading-none"
                              onClick={() => void removeRepoSkillsInDir(loc.normalizedKey, loc.display, [name])}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        {adoptedNames.map((name) => (
                          <span
                            key={`adopted:${name}`}
                            className="inline-flex items-center gap-1 rounded-md border border-[#bfd8f2] bg-[#f0f7ff] px-1.5 py-0.5 font-mono text-[11px] text-[#1a1918]"
                            title="已接管为本地独立受管副本"
                          >
                            {name}
                            <span className="font-sans text-[10px] text-[#2563eb]">已接管</span>
                            <button
                              type="button"
                              title={`在文件管理器中定位 ${joinNativePath(loc.path, name)}`}
                              aria-label="打开所在文件夹"
                              className="text-[#8a867e] hover:text-[#1a1918] leading-none cursor-pointer"
                              onClick={() => void api.revealPath({ kind: "location", locationId: loc.id, skillName: name })}
                            >
                              <FolderOpenIcon className="size-3" />
                            </button>
                          </span>
                        ))}
                        {foreignList.map((fe) => (
                          <button
                            key={`foreign:${fe.name}`}
                            type="button"
                            onClick={() =>
                              onOpenForeign({
                                locationId: loc.id,
                                locationDisplay: loc.display,
                                name: fe.name,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-dashed border-[#c7c3b8] bg-white hover:bg-[#faf9f6] px-1.5 py-0.5 font-mono text-[11px] text-[#1a1918] cursor-pointer"
                            title="点击预览并接管或备份移除"
                          >
                            {fe.name}
                            <span className="font-sans text-[10px] text-[#8a867e]">
                              {fe.status === "broken-link" || fe.status === "anomaly" ? "异常·点击处理" : "外来·点击接管"}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-normal align-top">
                    <div className="flex flex-col gap-1 items-start">
                      {isTarget ? (
                        <ToneBadge tone="ok">当前写入目标</ToneBadge>
                      ) : (
                        <ToneBadge tone="muted">只读扫描</ToneBadge>
                      )}
                      {loc.shared && <ToneBadge tone="muted">跨宿主共享</ToneBadge>}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal align-top text-xs">
                    {!loc.exists ? (
                      <span className="text-muted-foreground">尚未创建（首次写入时自动建立）</span>
                    ) : (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <ToneBadge tone="ok">本仓 {repoNames.length}</ToneBadge>
                        {adoptedNames.length > 0 && <ToneBadge tone="info">已接管 {adoptedNames.length}</ToneBadge>}
                        {foreignCount > 0 && <ToneBadge tone="muted">外来 {foreignCount}</ToneBadge>}
                        {brokenCount > 0 && <ToneBadge tone="warn">坏链 {brokenCount}</ToneBadge>}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-normal break-words align-top text-xs text-[#57544f]">
                    {unconditionalReaderIds.length > 0
                      ? formatAgentNames(unconditionalReaderIds, model.agentById)
                      : "仅条件读取"}
                  </TableCell>
                  <TableCell className="whitespace-normal align-top text-right">
                    {hasAnyDetails ? (
                      <div className="flex items-center justify-end gap-1 flex-wrap">
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => setExpandedKey(isExpanded ? null : loc.normalizedKey)}
                        >
                          {isExpanded ? <ChevronDownIcon className="size-3" /> : <ChevronRightIcon className="size-3" />}
                          明细
                        </Button>
                        {repoNames.length > 0 && (isConfirmingClear ? (
                          <>
                            <Button
                              size="xs"
                              variant="destructive"
                              disabled={busyKey !== null}
                              onClick={() => void removeRepoSkillsInDir(loc.normalizedKey, loc.display, repoNames)}
                            >
                              {busyKey === loc.normalizedKey ? <Spinner className="size-3" /> : "确认清空"}
                            </Button>
                            <Button size="xs" variant="ghost" onClick={() => setConfirmClearKey(null)}>
                              取消
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="xs"
                            variant="outline"
                            className="border-[#e5a4a0] text-[#b42318] hover:bg-[#fef2f2]"
                            disabled={busyKey !== null}
                            onClick={() => setConfirmClearKey(loc.normalizedKey)}
                          >
                            <Trash2Icon className="size-3" /> 清空本仓
                          </Button>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function LocalStatusView({
  snapshot,
  selectedAgents,
  setSelectedAgents,
  model,
  onFixIssue,
  onRefresh,
  onGlobalWarning,
}: {
  snapshot: Snapshot;
  selectedAgents: string[];
  setSelectedAgents: React.Dispatch<React.SetStateAction<string[]>>;
  model: WorkspaceModel;
  onFixIssue: (issue: DirectoryIssue) => Promise<string | null>;
  onRefresh: () => Promise<void>;
  onGlobalWarning?: (msg: string) => void;
}) {
  const foreignRows = model.foreignEntries;
  const counts = model.triageCounts;
  const backupBaseDisplay =
    snapshot.backupRootDisplay ?? snapshot.backupDisplay ?? "~/.parking-agents/backups";

  const [subTab, setSubTab] = useState<string>(() =>
    counts.total > 0 ? "issues" : "agents",
  );
  const [triageFilter, setTriageFilter] = useState<TriageFilterId>("all");
  const [keptKeys, setKeptKeys] = useState<Set<string>>(() => new Set());
  const [triageNotice, setTriageNotice] = useState<{
    title: string;
    backupPath?: string | null;
    historyRecorded?: boolean;
  } | null>(null);
  const [triageError, setTriageError] = useState<string | null>(null);
  const [selectedForeign, setSelectedForeign] = useState<ForeignTargetRef | null>(null);
  const [foreignNotice, setForeignNotice] = useState<string | null>(null);

  const detectedCount = useMemo(
    () => snapshot.agents.filter((a) => a.detected).length,
    [snapshot.agents],
  );
  const existingLocCount = useMemo(
    () => model.uniqueLocations.filter((l) => l.exists).length,
    [model.uniqueLocations],
  );
  const corruptLinkLocations = useMemo(
    () => model.uniqueLocations.filter((l) => l.linkIndexCorrupt),
    [model.uniqueLocations],
  );
  const hasCorruptLinkIndex = corruptLinkLocations.length > 0;
  const corruptLinkDetails = corruptLinkLocations.map(
    (l) => `${l.display}：${l.linkIndexError || "链接索引文件损坏"}`,
  );

  const filterPills: { id: TriageFilterId; label: string; count: number }[] = [
    { id: "all", label: "全部异常", count: counts.total },
    { id: "both-changed", label: "两边都有改动", count: counts.bothChanged },
    { id: "local-changed", label: "本地有改动", count: counts.localChanged },
    { id: "source-changed", label: "仓库有更新", count: counts.sourceChanged },
    { id: "duplicate", label: "重复读取风险", count: counts.duplicate },
    { id: "foreign", label: "未接管外来项", count: counts.foreign },
    { id: "retired", label: "已退役", count: counts.retired },
    ...(counts.otherDrift > 0
      ? [{ id: "other-drift" as const, label: "其他异常", count: counts.otherDrift }]
      : []),
  ];

  const filteredTriageCopies = useMemo(() => {
    if (triageFilter === "duplicate" || triageFilter === "foreign") return [];
    if (triageFilter === "all") return model.triageCopies;
    return model.triageCopies.filter((item) => item.category === triageFilter);
  }, [model.triageCopies, triageFilter]);

  const showDriftedCard =
    triageFilter === "both-changed" ||
    triageFilter === "local-changed" ||
    triageFilter === "source-changed" ||
    triageFilter === "retired" ||
    triageFilter === "other-drift" ||
    (triageFilter === "all" && model.triageCopies.length > 0);

  const showDuplicateCard = triageFilter === "all" || triageFilter === "duplicate";
  const showForeignCard = triageFilter === "all" || triageFilter === "foreign";

  const handleToggleKeepLocal = (key: string) => {
    setKeptKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="hero-title">本机状态与冲突精修中心</h1>
          <p className="page-sub mt-1">
            查看 {snapshot.agents.length} 个编程 Agent 的读取路径和安装位置，一站式精修多端文本漂移、重复加载、外来软链与已退役副本。
          </p>
        </div>
      </div>

      {hasCorruptLinkIndex && (
        <div className="mb-4">
          <Alert variant="warning">
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>检测到共享目录链接索引损坏，已降级保护共享写入</AlertTitle>
            <AlertDescription className="text-xs break-all">
              <div>
                状态扫描仍可读取，但为防止误断其他宿主联接，共享副本的破坏性写入与卸载操作将被拦截，请先核对或修复链接索引文件。
              </div>
              {corruptLinkDetails.map((detail) => (
                <div key={detail} className="font-mono">
                  {detail}
                </div>
              ))}
            </AlertDescription>
          </Alert>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 mb-6">
        <Card className="shadow-xs border-[#e2dfd7] py-4 px-5 gap-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>目录与副本健康度</span>
            <ShieldCheckIcon className="size-4 text-[#78746c]" />
          </div>
          <div className="text-xl font-semibold text-[#1a1918]">
            {counts.total === 0 ? "全部正常" : `${counts.total} 项待处理`}
          </div>
          <div className="text-xs text-muted-foreground">
            {counts.total === 0
              ? "无文本漂移、重复加载、未接管外来项或已退役副本"
              : `备份落点根目录：${backupBaseDisplay}`}
          </div>
        </Card>

        <Card className="shadow-xs border-[#e2dfd7] py-4 px-5 gap-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>目标 Agent 覆盖</span>
            <UsersIcon className="size-4 text-[#78746c]" />
          </div>
          <div className="text-xl font-semibold text-[#1a1918]">
            已选 {selectedAgents.length} 个 · 去重写 {model.targets.length} 处
          </div>
          <div className="text-xs text-muted-foreground">
            本机检测到 {detectedCount} / {snapshot.agents.length} 个已登记 Agent
          </div>
        </Card>

        <Card className="shadow-xs border-[#e2dfd7] py-4 px-5 gap-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>登记技能目录</span>
            <FolderIcon className="size-4 text-[#78746c]" />
          </div>
          <div className="text-xl font-semibold text-[#1a1918]">
            {existingLocCount} 个物理目录已存在
          </div>
          <div className="text-xs text-muted-foreground">
            共监控 {model.uniqueLocations.length} 个去重物理路径 · 外来条目 {foreignRows.length} 项
          </div>
        </Card>
      </div>

      <Tabs value={subTab} onValueChange={setSubTab}>
        <TabsList className="bg-[#e8e6df] p-1 rounded-[10px] mb-4">
          <TabsTrigger value="issues">
            异常与冲突精修 ({counts.total})
          </TabsTrigger>
          <TabsTrigger value="agents">Agent 路由 ({snapshot.agents.length})</TabsTrigger>
          <TabsTrigger value="locations">技能目录 ({model.uniqueLocations.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="issues">
          <fieldset
            aria-label="异常类型筛选"
            className="flex items-center gap-1.5 flex-wrap mb-4 border-0 p-0 min-w-0"
          >
            {filterPills.map((pill) => {
              const active = triageFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTriageFilter(pill.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                    active
                      ? "border-[#1a1918] bg-[#1a1918] text-white shadow-2xs"
                      : "border-[#e2dfd7] bg-white text-[#5c5a55] hover:bg-[#faf9f6] hover:text-[#1a1918]",
                  )}
                >
                  <span>
                    {pill.label} ({pill.count})
                  </span>
                </button>
              );
            })}
          </fieldset>

          {triageError && (
            <div className="mb-4">
              <Alert variant="error">
                <AlertTriangleIcon className="size-4" />
                <AlertTitle>冲突处置失败</AlertTitle>
                <AlertDescription>{triageError}</AlertDescription>
              </Alert>
            </div>
          )}

          {triageNotice && (
            <div className="mb-4">
              <Alert variant={triageNotice.historyRecorded === false ? "warning" : "success"}>
                {triageNotice.historyRecorded === false ? (
                  <AlertTriangleIcon className="size-4" />
                ) : (
                  <CheckIcon className="size-4" />
                )}
                <AlertTitle>{triageNotice.title}</AlertTitle>
                {triageNotice.backupPath && (
                  <AlertDescription className="text-xs break-all mt-1">
                    原副本备份落点：<code className="path">{triageNotice.backupPath}</code>
                    {triageNotice.historyRecorded === false
                      ? "（未写入操作历史，请妥善保留该备份路径）"
                      : "（可在「历史」页查看或一键恢复）"}
                  </AlertDescription>
                )}
              </Alert>
            </div>
          )}

          {showDriftedCard && (
            <DriftedCopiesTriageCard
              items={filteredTriageCopies}
              backupBaseDisplay={backupBaseDisplay}
              keptKeys={keptKeys}
              onToggleKeepLocal={handleToggleKeepLocal}
              onActionSuccess={(title, backupPath, historyRecorded) => {
                setTriageError(null);
                setTriageNotice({ title, backupPath, historyRecorded });
              }}
              onActionError={(msg) => {
                if (msg) setTriageNotice(null);
                setTriageError(msg || null);
              }}
              onRefresh={onRefresh}
              onGlobalWarning={onGlobalWarning}
            />
          )}

          {showDuplicateCard && (
            <IssuesOverviewCard
              model={model}
              issues={triageFilter === "duplicate" ? model.duplicateIssues : model.issues}
              hideWhenEmpty={triageFilter === "all" && counts.total > 0}
              onFixIssue={onFixIssue}
              onOpenForeign={setSelectedForeign}
            />
          )}

          {showForeignCard && (
            <ForeignEntriesCard
              rows={foreignRows}
              notice={foreignNotice}
              showEmpty={triageFilter === "foreign"}
              onOpenForeign={setSelectedForeign}
            />
          )}
        </TabsContent>

        <TabsContent value="agents">
          <AgentRoutingCard
            snapshot={snapshot}
            model={model}
            selectedAgents={selectedAgents}
            setSelectedAgents={setSelectedAgents}
          />
        </TabsContent>

        <TabsContent value="locations">
          <LocationsOverviewCard
            model={model}
            onRefresh={onRefresh}
            onOpenForeign={setSelectedForeign}
          />
        </TabsContent>
      </Tabs>

      {selectedForeign && (
        <ForeignSkillSheet
          key={`${selectedForeign.locationId}:${selectedForeign.name}`}
          target={selectedForeign}
          backupRootDisplay={backupBaseDisplay}
          onClose={() => setSelectedForeign(null)}
          onCompleted={async (notice) => {
            setForeignNotice(notice);
            setTriageNotice({ title: notice });
            await onRefresh();
          }}
        />
      )}
    </div>
  );
}
