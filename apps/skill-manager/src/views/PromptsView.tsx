import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangleIcon, CheckIcon } from "lucide-react";
import { ApiError, api } from "~/api";
import { LocalPath, joinNativePath } from "~/components/LocalPath";
import { ToneBadge } from "~/components/SkillIcons";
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
import { Spinner } from "~/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import type { InstructionFile, PromptContent, Snapshot } from "~/types";

interface PromptEntryItem {
  key: string;
  agentId: string;
  agentName: string;
  coveredAgents: string[];
  file: InstructionFile;
  isSharedGroup: boolean;
  readsSharedAgentsMd: boolean;
  sharedReaderNames: string[];
}
interface DiffLineRow {
  id: string;
  op: " " | "+" | "-";
  line: string;
}

const normalizeLf = (text: string) => text.replace(/\r\n/g, "\n");

function computeLineDiff(oldText: string, newText: string): DiffLineRow[] {
  const a = normalizeLf(oldText).split("\n");
  const b = normalizeLf(newText).split("\n");
  const remaining = new Map<string, number>();
  for (const line of a) {
    remaining.set(line, (remaining.get(line) ?? 0) + 1);
  }
  const consumeA = (line: string) => {
    const cur = remaining.get(line) ?? 0;
    if (cur <= 1) remaining.delete(line);
    else remaining.set(line, cur - 1);
  };

  const rows: DiffLineRow[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      consumeA(a[i]!);
      rows.push({ id: `eq-${i}-${j}`, op: " ", line: a[i]! });
      i += 1;
      j += 1;
    } else if (j < b.length && !remaining.has(b[j]!)) {
      rows.push({ id: `add-${i}-${j}`, op: "+", line: b[j]! });
      j += 1;
    } else if (i < a.length) {
      consumeA(a[i]!);
      rows.push({ id: `del-${i}-${j}`, op: "-", line: a[i]! });
      i += 1;
    } else {
      rows.push({ id: `add-${i}-${j}`, op: "+", line: b[j]! });
      j += 1;
    }
  }
  return rows;
}

export function PromptsView({
  snapshot,
  refresh,
}: {
  snapshot: Snapshot;
  refresh: () => Promise<void>;
}) {
  const entries = useMemo<PromptEntryItem[]>(() => {
    const normPathKey = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const agentNameById = new Map(snapshot.agents.map((a) => [a.id, a.name]));
    const items: PromptEntryItem[] = [];
    const byPhysicalPath = new Map<string, PromptEntryItem>();

    for (const agent of snapshot.agents) {
      const primaryFile = agent.instructionFiles[0];
      if (!primaryFile) continue;
      const pKey = normPathKey(primaryFile.path);
      const existing = byPhysicalPath.get(pKey);
      if (existing) {
        if (!existing.coveredAgents.includes(agent.name)) {
          existing.coveredAgents.push(agent.name);
          existing.agentName = existing.coveredAgents.join(" · ");
        }
        if (agent.readsSharedAgentsMd) existing.readsSharedAgentsMd = true;
        continue;
      }
      const entry: PromptEntryItem = {
        key: `${agent.id}::${primaryFile.id}`,
        agentId: agent.id,
        agentName: agent.name,
        coveredAgents: [agent.name],
        file: primaryFile,
        isSharedGroup: false,
        readsSharedAgentsMd: Boolean(agent.readsSharedAgentsMd),
        sharedReaderNames: [],
      };
      byPhysicalPath.set(pKey, entry);
      items.push(entry);
    }

    for (const shared of snapshot.sharedPrompts ?? []) {
      const primaryFile = shared.instructionFiles[0];
      if (!primaryFile) continue;
      items.push({
        key: `${shared.id}::${primaryFile.id}`,
        agentId: shared.id,
        agentName: shared.name,
        coveredAgents: [shared.name],
        file: primaryFile,
        isSharedGroup: true,
        readsSharedAgentsMd: false,
        sharedReaderNames: shared.readers.map((id) => agentNameById.get(id) ?? id),
      });
    }
    return items;
  }, [snapshot.agents, snapshot.sharedPrompts]);

  const [activeKey, setActiveKey] = useState<string>(() => entries[0]?.key ?? "");
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 960px)").matches : false,
  );
  const [loadedByKey, setLoadedByKey] = useState<Record<string, PromptContent>>({});
  const [draftByKey, setDraftByKey] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<"edit" | "diff">("edit");
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflictKey, setConflictKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 960px)");
    const handleMediaChange = (e: MediaQueryListEvent) => {
      setIsCompactViewport(e.matches);
    };
    setIsCompactViewport(mq.matches);
    mq.addEventListener("change", handleMediaChange);
    return () => mq.removeEventListener("change", handleMediaChange);
  }, []);

  const activeEntry = useMemo(
    () => entries.find((e) => e.key === activeKey) ?? entries[0] ?? null,
    [entries, activeKey],
  );

  const clearDraftForKey = useCallback((key: string) => {
    setDraftByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const loadFile = useCallback(
    async (entry: PromptEntryItem, forceClearDraft: boolean) => {
      setLoadingKey(entry.key);
      setErrorMsg(null);
      try {
        const res = await api.readPrompt(entry.agentId, entry.file.id);
        setLoadedByKey((prev) => ({ ...prev, [entry.key]: res }));
        if (forceClearDraft) clearDraftForKey(entry.key);
      } catch (err) {
        setErrorMsg((err as Error).message);
      } finally {
        setLoadingKey((cur) => (cur === entry.key ? null : cur));
      }
    },
    [clearDraftForKey],
  );

  useEffect(() => {
    if (!activeEntry) return;
    if (loadedByKey[activeEntry.key] !== undefined) return;
    void loadFile(activeEntry, false);
  }, [activeEntry, loadedByKey, loadFile]);

  const loaded = activeEntry ? loadedByKey[activeEntry.key] : undefined;
  const draft = activeEntry ? (draftByKey[activeEntry.key] ?? loaded?.content ?? "") : "";
  const baseText = loaded?.content ?? "";
  const diffRows = useMemo(
    () => (mode === "diff" ? computeLineDiff(baseText, draft) : []),
    [mode, baseText, draft],
  );

  if (!activeEntry) {
    return (
      <div className="page">
        <Card className="p-8 text-center text-sm text-muted-foreground">暂无已登记的全局指令文件。</Card>
      </div>
    );
  }

  const isDirty = loaded !== undefined && normalizeLf(draft) !== normalizeLf(baseText);
  const enc = loaded?.encoding ?? activeEntry.file.encoding;
  const encLabel = `UTF-8 · ${enc.eol} · ${enc.bom ? "含 BOM" : "无 BOM"}`;
  const hasConflict = conflictKey === activeEntry.key;

  const handleSave = async () => {
    if (!loaded) return;
    const targetKey = activeEntry.key;
    const targetAgentId = activeEntry.agentId;
    const targetFileId = activeEntry.file.id;
    const savingContent = draft;
    const savingBaseSha = loaded.sha256;
    setSaving(true);
    setErrorMsg(null);
    setSavedNotice(null);
    try {
      const saved = await api.writePrompt({
        agentId: targetAgentId,
        fileId: targetFileId,
        content: savingContent,
        baseSha256: savingBaseSha,
      });
      setLoadedByKey((prev) => ({
        ...prev,
        [targetKey]: {
          ...(prev[targetKey] ?? loaded),
          ...saved,
          content: savingContent,
        },
      }));
      setDraftByKey((prev) => {
        if (prev[targetKey] !== savingContent) return prev;
        const next = { ...prev };
        delete next[targetKey];
        return next;
      });
      setConflictKey((cur) => (cur === targetKey ? null : cur));
      setMode("edit");
      setSavedNotice(
        saved.historyWarning
          ? `已备份并保存（${encLabel}）。${saved.historyWarning}`
          : `已备份并保存（${encLabel}）`,
      );
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictKey(targetKey);
      } else {
        setErrorMsg((err as Error).message);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="hero-title">Global Instructions</h1>
          <p className="page-sub mt-1">
            用户级全局指令文件（CLAUDE.md / AGENTS.md / GEMINI.md 等）；仅读写白名单登记路径，保存前自动备份、基于 SHA-256 拦截并发冲突并保留 UTF-8 BOM 与 CRLF。
          </p>
        </div>
      </div>

      {isCompactViewport && (
        <div className="mb-3 flex items-center gap-2 flex-wrap rounded-xl border border-[#e2dfd7] bg-white px-3 py-2.5 shadow-2xs">
          <label htmlFor="half-prompt-switcher" className="text-xs font-medium text-[#57544f] shrink-0">
            切换文件
          </label>
          <select
            id="half-prompt-switcher"
            value={activeEntry.key}
            onChange={(e) => {
              setActiveKey(e.target.value);
              setSavedNotice(null);
              setErrorMsg(null);
            }}
            className="h-8 flex-1 min-w-[200px] rounded-lg border border-[#e2dfd7] bg-[#faf9f6] px-2.5 text-xs text-[#1a1918] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1a1918]/20"
          >
            {entries.map((item) => {
              const itemLoaded = loadedByKey[item.key];
              const itemDraft = draftByKey[item.key];
              const itemDirty =
                itemLoaded !== undefined &&
                itemDraft !== undefined &&
                normalizeLf(itemDraft) !== normalizeLf(itemLoaded.content);
              const existsFlag = itemLoaded?.exists ?? item.file.exists;
              const hasSavedContent =
                itemLoaded !== undefined ? itemLoaded.content.trim().length > 0 : Boolean(item.file.hasContent);
              const sharedSuffix = item.isSharedGroup
                ? ` [共享读取: ${item.sharedReaderNames.join("、") || "无"}]`
                : item.readsSharedAgentsMd
                  ? " [兼读 ~/.agents/AGENTS.md]"
                  : "";
              const stateSuffix = hasSavedContent ? "" : existsFlag ? "（空文件）" : "（未创建）";
              return (
                <option key={item.key} value={item.key}>
                  {item.agentName} · {item.file.label}
                  {sharedSuffix}
                  {itemDirty ? " ● 未保存" : ""}
                  {stateSuffix}
                </option>
              );
            })}
          </select>
          {isDirty ? <ToneBadge tone="warn">未保存草稿</ToneBadge> : null}
        </div>
      )}

      <div className="prompt-split">
        {!isCompactViewport && (
          <Card className="prompt-sidebar shadow-xs border-[#e2dfd7] py-0 gap-0 overflow-hidden sticky top-[68px]">
            <CardHeader className="px-3.5 py-3 border-b border-[#eae8e2]">
              <CardTitle className="text-[13px]">权威全局指令 ({entries.length})</CardTitle>
              <CardDescription className="text-[11px] mt-0.5">
                每宿主仅保留 1 个权威全局文件，附带共享 ~/.agents/AGENTS.md
              </CardDescription>
            </CardHeader>
            <CardContent className="p-1.5 flex flex-col gap-0.5 max-h-[calc(100vh-190px)] overflow-auto">
            {entries.map((item) => {
              const itemLoaded = loadedByKey[item.key];
              const itemDraft = draftByKey[item.key];
              const itemDirty =
                itemLoaded !== undefined &&
                itemDraft !== undefined &&
                normalizeLf(itemDraft) !== normalizeLf(itemLoaded.content);
              const existsFlag = itemLoaded?.exists ?? item.file.exists;
              const hasSavedContent =
                itemLoaded !== undefined ? itemLoaded.content.trim().length > 0 : Boolean(item.file.hasContent);
              const isSelected = item.key === activeEntry.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setActiveKey(item.key);
                    setSavedNotice(null);
                    setErrorMsg(null);
                  }}
                  className={cn(
                    "text-left px-2.5 py-2 rounded-lg text-xs transition-colors flex items-start justify-between gap-2",
                    item.isSharedGroup && "mt-1 border-t border-dashed border-[#e2dfd7] pt-2.5",
                    isSelected ? "bg-[#f0efe9] text-[#1a1918] font-medium" : "hover:bg-[#faf9f6] text-[#57544f]",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[#1a1918] leading-snug">{item.agentName}</span>
                      {item.coveredAgents.length > 1 && (
                        <ToneBadge tone="ok" className="text-[10px] px-1.5 h-4">
                          同厂公约数
                        </ToneBadge>
                      )}
                      {item.isSharedGroup && (
                        <ToneBadge tone="info" className="text-[10px] px-1.5 h-4">
                          共享读取: {item.sharedReaderNames.join("、") || "无"}
                        </ToneBadge>
                      )}
                      {item.readsSharedAgentsMd && (
                        <ToneBadge tone="info" className="text-[10px] px-1.5 h-4">
                          兼读 ~/.agents
                        </ToneBadge>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground truncate mt-0.5">
                      {item.file.display}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 pt-1 shrink-0">
                    {itemDirty && (
                      <span
                        className="size-2 rounded-full bg-[#d97706]"
                        title="有未保存草稿"
                      />
                    )}
                    <span
                      className={cn("dot", hasSavedContent ? "dot-ok" : "dot-off")}
                      title={hasSavedContent ? "已有指令内容" : existsFlag ? "空文件（无有效内容）" : "尚未创建"}
                    />
                  </div>
                </button>
              );
            })}
            </CardContent>
          </Card>
        )}

        <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0 overflow-hidden">
          <CardHeader className="px-5 py-3.5 border-b border-[#eae8e2]">
            <div className="flex items-center gap-2 flex-wrap">
              <CardTitle className="text-[15px]">
                {activeEntry.agentName} · {activeEntry.file.label}
              </CardTitle>
              {(loaded !== undefined ? loaded.content.trim().length > 0 : Boolean(activeEntry.file.hasContent)) ? (
                <ToneBadge tone="ok">已配置内容</ToneBadge>
              ) : (loaded?.exists ?? activeEntry.file.exists) ? (
                <ToneBadge tone="muted">空文件（无内容）</ToneBadge>
              ) : (
                <ToneBadge tone="dashed">保存时新建</ToneBadge>
              )}
              {activeEntry.isSharedGroup && (
                <ToneBadge tone="info">
                  共享读取宿主：{activeEntry.sharedReaderNames.join("、") || "暂无"}
                </ToneBadge>
              )}
              {activeEntry.readsSharedAgentsMd && (
                <ToneBadge tone="info">同时共享读取 ~/.agents/AGENTS.md</ToneBadge>
              )}
              <ToneBadge tone="muted">{encLabel}</ToneBadge>
              {isDirty && <ToneBadge tone="warn">未保存草稿</ToneBadge>}
            </div>
            <CardDescription className="text-xs mt-0.5 flex items-center gap-1 flex-wrap">
              <LocalPath
                display={activeEntry.file.display}
                copyPath={activeEntry.file.path}
                reveal={{ kind: "prompt", agentId: activeEntry.agentId, fileId: activeEntry.file.id }}
              />
              {activeEntry.file.note ? <span>· {activeEntry.file.note}</span> : null}
            </CardDescription>
            <CardAction>
              <Tabs value={mode} onValueChange={(v) => setMode(v as "edit" | "diff")}>
                <TabsList className="bg-[#efede7]">
                  <TabsTrigger value="edit">编辑</TabsTrigger>
                  <TabsTrigger value="diff">保存前对比{isDirty ? " ●" : ""}</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardAction>
          </CardHeader>

          <CardContent className="p-4 flex flex-col gap-3">
            {errorMsg && (
              <Alert variant="error">
                <AlertTriangleIcon className="size-4" />
                <AlertTitle>读写失败</AlertTitle>
                <AlertDescription>{errorMsg}</AlertDescription>
              </Alert>
            )}

            {savedNotice && (
              <Alert variant="success">
                <CheckIcon className="size-4" />
                <AlertTitle>{savedNotice}</AlertTitle>
              </Alert>
            )}

            {hasConflict && (
              <Alert variant="warning">
                <AlertTriangleIcon className="size-4" />
                <AlertTitle>检测到外部并发修改（409 Conflict）</AlertTitle>
                <AlertDescription>
                  <p>该文件在你打开之后已被外部编辑器修改，已拒绝覆盖以保护外部改动。</p>
                  <div className="flex items-center gap-2 mt-2">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={async () => {
                        setConflictKey(null);
                        await loadFile(activeEntry, true);
                      }}
                    >
                      载入新版本再改
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setConflictKey(null)}>
                      保留我的草稿
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            )}

            {loadingKey === activeEntry.key && !loaded ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground min-h-[46vh]">
                <Spinner className="size-4" /> 正在读取指令文件…
              </div>
            ) : mode === "edit" ? (
              <Textarea
                aria-label={`${activeEntry.agentName} ${activeEntry.file.label}`}
                value={draft}
                disabled={saving}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftByKey((prev) => ({ ...prev, [activeEntry.key]: val }));
                  setSavedNotice(null);
                }}
                className="font-mono text-[13px] min-h-[46vh] bg-[#faf9f6] has-focus-visible:bg-white [&_textarea]:min-h-[46vh]"
              />
            ) : (
              <pre className="diff">
                {diffRows.map((row) => (
                  <div
                    key={row.id}
                    className={row.op === "+" ? "diff-new" : row.op === "-" ? "diff-old" : ""}
                  >
                    {row.op} {row.line}
                  </div>
                ))}
              </pre>
            )}
          </CardContent>

          <CardFooter className="bg-[#faf9f6] border-t border-[#eae8e2] px-5 py-3.5 flex items-center justify-between gap-3 flex-wrap">
            <span className="text-xs text-muted-foreground inline-flex items-center gap-1 flex-wrap">
              <span>保存前自动备份原文件至</span>
              <LocalPath
                display={snapshot.backupDisplay ?? "~/.parking-agents/backups"}
                copyPath={snapshot.backupRoot ?? joinNativePath(snapshot.home, ".parking-agents/backups")}
                reveal={{ kind: "backup-root" }}
              />
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                disabled={!isDirty || saving}
                onClick={() => {
                  clearDraftForKey(activeEntry.key);
                  setConflictKey(null);
                  setMode("edit");
                }}
              >
                放弃修改
              </Button>
              {mode === "edit" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="bg-white"
                  disabled={!isDirty}
                  onClick={() => setMode("diff")}
                >
                  预览变更
                </Button>
              )}
              <Button
                size="sm"
                disabled={!loaded || (!isDirty && loaded.exists) || saving}
                onClick={() => void handleSave()}
              >
                {saving ? <Spinner className="size-3.5" /> : null}
                备份并保存
              </Button>
            </div>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
