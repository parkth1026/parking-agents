import { FileChanges } from "~/components/FileChanges";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  DownloadIcon,
  InfoIcon,
  RotateCcwIcon,
  StarIcon,
  TerminalIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import {
  ApiError,
  STALE_PREVIEW_NOTICE,
  api,
  formatInstallerConflictMessage,
  isDeterministicPreWriteError,
  isInstallerConflictApiError,
  isStalePreviewApiError,
} from "~/api";
import { summarizeInstallation } from "~/catalog.mjs";
import { confirmationError, InstallationResult } from "./InstallationResult";
import { InstallModeField, TopologyNotes, useInstallMode } from "~/components/InstallMode";
import { copyLabels } from "~/model";
import { CopyDetails } from "~/components/CopyDetails";
import { LocalPath, joinNativePath } from "~/components/LocalPath";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "~/components/ui/sheet";
import { Spinner } from "~/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";
import {
  formatAgentNames,
  isFormalSkill,
  isSkillRemovable,
  resolveSkillScope,
  toggleAgentId,
  type DerivedTarget,
  type DirectoryIssue,
  type PerTargetSkillState,
  type WorkspaceModel,
} from "~/model";
import type {
  AgentInfo,
  ExternalDoctorCollision,
  ExternalSourceAddResponse,
  ExternalSourcePreviewResponse,
  ForeignInspectKind,
  ForeignInspectResponse,
  InstallMode,
  PlanRequestState,
  PlanResponse,
  PlanVerb,
  PresetApplyResponse,
  ProfileExportResponse,
  ProfileImportResponse,
  SkillDocResponse,
  SkillPreset,
  Snapshot,
} from "~/types";
import { SkillIcon, SkillStatusBadges, ToneBadge } from "./SkillIcons";

function formatSkipReason(reason: string): string {
  if (copyLabels[reason]) return copyLabels[reason];
  if (reason.startsWith("untracked files need explicit inclusion:")) {
    return `仓库源目录含未纳入版本管理的文件：${reason.slice("untracked files need explicit inclusion:".length).trim()}`;
  }
  return reason;
}

function useCopyFeedback() {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      window.clearTimeout(timerRef.current);
    };
  }, []);

  const copy = useCallback((text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopied(true);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1500);
  }, []);

  return { copied, copy };
}

export function AgentTargetPicker({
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
  const selectedAgentSet = useMemo(() => new Set(selectedAgents), [selectedAgents]);
  const { detectedShared, detectedOwn, undetectedVerified, optInAgents } = useMemo(
    () => {
      const detected = snapshot.agents.filter((a) => a.detected && !a.optIn);
      return {
        detectedShared: detected.filter((a) => a.writeMode === "shared"),
        detectedOwn: detected.filter((a) => a.writeMode === "own"),
        undetectedVerified: snapshot.agents.filter((a) => !a.detected && !a.optIn),
        optInAgents: snapshot.agents.filter((a) => a.optIn),
      };
    },
    [snapshot.agents],
  );
  const [showSharedDetails, setShowSharedDetails] = useState(false);
  const [showOther, setShowOther] = useState(false);

  const sharedLoc = model.locById.get("shared");
  const sharedLocDisplay = sharedLoc?.display ?? "~/.agents/skills";
  const sharedLocPath = sharedLoc?.path ?? joinNativePath(snapshot.home, ".agents/skills");
  const selectedDetectedSharedCount = detectedShared.filter((a) => selectedAgentSet.has(a.id)).length;
  const allDetectedSharedSelected =
    detectedShared.length > 0 && selectedDetectedSharedCount === detectedShared.length;
  const someDetectedSharedSelected =
    selectedDetectedSharedCount > 0 && selectedDetectedSharedCount < detectedShared.length;

  const toggleDetectedSharedGroup = () => {
    const sharedIds = new Set(detectedShared.map((a) => a.id));
    setSelectedAgents((prev) => {
      if (allDetectedSharedSelected) {
        return prev.filter((id) => !sharedIds.has(id));
      }
      const next = new Set(prev);
      for (const id of sharedIds) next.add(id);
      return [...next];
    });
  };

  const renderGroup = (list: AgentInfo[]) =>
    list.map((agent) => {
      const writeLocId = agent.writeMode === "shared" ? "shared" : agent.ownLocationId;
      const writeLoc = model.locById.get(writeLocId);
      return (
        <label
          key={agent.id}
          className="flex items-start gap-2.5 p-2 rounded-lg hover:bg-[#f5f4f0] cursor-pointer text-xs"
        >
          <Checkbox
            checked={selectedAgentSet.has(agent.id)}
            onCheckedChange={() => setSelectedAgents((prev) => toggleAgentId(prev, agent.id))}
            className="mt-0.5"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-medium text-[#1a1918]">{agent.name}</span>
              {agent.market === "cn" && <ToneBadge tone="muted">国内</ToneBadge>}
              {agent.detected && <ToneBadge tone="ok">已检测</ToneBadge>}
              {agent.optIn && <ToneBadge tone="dashed">未实机</ToneBadge>}
            </div>
            <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1 flex-wrap">
              <span>写入</span>
              <LocalPath
                display={writeLoc?.display ?? writeLocId}
                copyPath={writeLoc?.path ?? writeLocId}
                suffix={agent.writeMode === "shared" ? "（共享）" : undefined}
                reveal={writeLoc ? { kind: "location", locationId: writeLocId } : undefined}
              />
            </div>
            {agent.decisionNote && (
              <div className="text-[11px] text-[#78746c] mt-0.5">{agent.decisionNote}</div>
            )}
          </div>
        </label>
      );
    });
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="h-8 rounded-lg border-[#e2dfd7] bg-white hover:bg-[#efede7] text-[#1a1918] gap-1.5 text-xs font-medium"
          />
        }
      >
        <span className="dot dot-ok" />
        <span>
          装给 <b>{selectedAgents.length}</b> 个 Agent · {model.targets.length} 处
        </span>
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[430px] p-3.5 flex flex-col gap-3 max-h-[82vh] overflow-auto">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-semibold text-[#1a1918]">安装给哪些编程 Agent</div>
            <div className="text-[11px] text-muted-foreground">共享目录宿主已合并展示，按实际物理目录去重</div>
          </div>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setSelectedAgents(snapshot.defaultAgents)}
          >
            恢复默认检测
          </Button>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="sec-title">已检测到 ({detectedShared.length + detectedOwn.length})</div>
          {detectedShared.length === 0 && detectedOwn.length === 0 ? (
            <div className="text-xs text-muted-foreground py-1">本机未探测到已安装特征目录，已保守回退至共享 + Claude。</div>
          ) : (
            <>
              {detectedShared.length > 0 && (
                <div className="rounded-lg border border-[#e5e3dc] bg-[#faf9f6] p-2.5 flex flex-col gap-2">
                  <label className="flex items-start gap-2.5 cursor-pointer text-xs">
                    <Checkbox
                      checked={allDetectedSharedSelected}
                      indeterminate={someDetectedSharedSelected}
                      onCheckedChange={toggleDetectedSharedGroup}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-[#1a1918]">共享目录</span>
                        <LocalPath
                          display={sharedLocDisplay}
                          copyPath={sharedLocPath}
                          reveal={{ kind: "location", locationId: "shared" }}
                          codeClassName="text-[#1a1918]"
                        />
                        <ToneBadge tone="ok">已检测 {detectedShared.length} 个</ToneBadge>
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        以下宿主共用同一共享目录，勾选一次即可全部生效（不重复写入私有目录）：
                      </div>
                      <div className="flex items-center gap-1 flex-wrap mt-1.5">
                        {detectedShared.map((a) => (
                          <span
                            key={a.id}
                            className={cn(
                              "inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] border",
                              selectedAgentSet.has(a.id)
                                ? "bg-white border-[#d6d3cb] text-[#1a1918]"
                                : "bg-transparent border-dashed border-[#d6d3cb] text-[#8a867e] line-through",
                            )}
                          >
                            {a.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  </label>
                  <div className="pl-6">
                    <button
                      type="button"
                      className="text-[11px] text-[#5c5a55] hover:text-[#1a1918] underline underline-offset-2"
                      onClick={() => setShowSharedDetails((v) => !v)}
                    >
                      {showSharedDetails
                        ? "收起单个共享宿主"
                        : `按单个宿主细调 (${selectedDetectedSharedCount}/${detectedShared.length})`}
                    </button>
                    {showSharedDetails && (
                      <div className="mt-1.5 flex flex-col gap-0.5 border-t border-[#eae8e2] pt-1.5">
                        {renderGroup(detectedShared)}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {detectedOwn.length > 0 && renderGroup(detectedOwn)}
            </>
          )}
        </div>
        {(undetectedVerified.length > 0 || optInAgents.length > 0) && (
          <div>
            <button
              type="button"
              className="text-xs text-[#5c5a55] hover:text-[#1a1918] underline underline-offset-2"
              onClick={() => setShowOther((v) => !v)}
            >
              {showOther
                ? "收起未检测与仅上游登记宿主"
                : `展开未检测 / 仅上游登记宿主 (${undetectedVerified.length + optInAgents.length})`}
            </button>
            {showOther && (
              <div className="mt-2 flex flex-col gap-2">
                {undetectedVerified.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <div className="sec-title">已核实但本机未检测到 ({undetectedVerified.length})</div>
                    {renderGroup(undetectedVerified)}
                  </div>
                )}
                {optInAgents.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <div className="sec-title">仅上游登记 · 未实机验证（默认不勾）</div>
                    {renderGroup(optInAgents)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <Separator />

        <div className="flex flex-col gap-1.5">
          <div className="sec-title">推导出的物理写入目录（去重后 {model.targets.length} 处）</div>
          {model.targets.length === 0 ? (
            <div className="text-xs text-[#c83e37]">未勾选任何 Agent，无法执行安装。</div>
          ) : (
            model.targets.map((t) => (
              <div
                key={t.key}
                className="rounded-lg bg-[#faf9f6] border border-[#eae8e2] px-2.5 py-1.5 text-xs flex flex-col gap-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <LocalPath
                    display={t.display}
                    copyPath={t.path}
                    reveal={{ kind: "location", locationId: t.primaryLocationId }}
                    codeClassName="font-medium"
                  />
                  {t.viaEnv && <ToneBadge tone="info">env:{t.viaEnv}</ToneBadge>}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  覆盖：{formatAgentNames(t.demandedBy, model.agentById)}
                </div>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

type TargetExecOutcome =
  | { ok: true; wrote: boolean; skippedCount: number }
  | { ok: false; error: string };

function StalePreviewAlert({ notice }: { notice: string | null }) {
  if (!notice) return null;
  return (
    <Alert variant="warning">
      <AlertTriangleIcon className="size-4" />
      <AlertTitle>预览已变化，未写入磁盘</AlertTitle>
      <AlertDescription>{notice}</AlertDescription>
    </Alert>
  );
}

export function PlanSheet({
  planReq,
  selectedAgents,
  model,
  onClose,
  onApplied,
}: {
  planReq: PlanRequestState;
  selectedAgents: string[];
  model: WorkspaceModel;
  onClose: (succeeded: boolean) => void;
  onApplied: () => Promise<void>;
}) {
  const [syncSet, setSyncSet] = useState<string>(() => planReq.set ?? "default");
  const [installMode, setInstallMode] = useInstallMode();
  const [preview, setPreview] = useState<PlanResponse | null>(null);
  const [previewScopeKey, setPreviewScopeKey] = useState<string>("");
  const [allUninstallTargets, setAllUninstallTargets] = useState<PlanResponse["targets"] | null>(null);
  const [uninstallScope, setUninstallScope] = useState<"selected" | "all">("selected");
  const [checkedTargetKeys, setCheckedTargetKeys] = useState<Set<string> | null>(null);
  const [planVersion, setPlanVersion] = useState(0);
  const [frozenTargets, setFrozenTargets] = useState<PlanResponse["targets"] | null>(null);
  const [frozenApplyParams, setFrozenApplyParams] = useState<{
    verb: PlanVerb;
    agents: string[];
    skills?: string[];
    set?: string;
    installMode?: InstallMode;
    onlyKeys?: string[];
  } | null>(null);
  const [execByKey, setExecByKey] = useState<Record<string, TargetExecOutcome> | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(true);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);
  const [historyWarning, setHistoryWarning] = useState<string | null>(null);
  const [showList, setShowList] = useState(false);
  const { copied, copy } = useCopyFeedback();
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const selectedAgentSet = useMemo(() => new Set(selectedAgents), [selectedAgents]);
  const isInstall = planReq.verb === "install";
  const isSyncSet = planReq.verb === "sync-set";
  const isUninstall = planReq.verb === "uninstall";
  const scopeChosenFor = useRef<typeof planReq | null>(null);
  const checkedKeysRef = useRef<Set<string> | null>(null);
  checkedKeysRef.current = checkedTargetKeys;

  useEffect(() => {
    if (frozenApplyParams) return;
    let active = true;
    setLoadingPlan(true);
    setErrorMsg(null);
    setPreview(null);
    setPreviewScopeKey("");
    setAllUninstallTargets(null);
    api
      .planSkills({
        verb: planReq.verb,
        agents: selectedAgents,
        skills: planReq.verb === "sync-set" ? undefined : planReq.names,
        set: planReq.verb === "sync-set" ? syncSet : undefined,
        installMode: planReq.verb === "uninstall" ? undefined : installMode,
      })
      .then((res) => {
        if (!active) return;
        if (planReq.verb === "uninstall") {
          setAllUninstallTargets(res.targets);
          const allKeys = res.targets.map((t) => t.key);
          const inScopeKeys = res.targets.filter((t) => !t.outsideSelected).map((t) => t.key);
          // A refresh of the same dialog keeps what the user ticked; only a new request picks the defaults.
          const kept = scopeChosenFor.current === planReq ? checkedKeysRef.current : null;
          const nextKeys = kept
            ? allKeys.filter((k) => kept.has(k))
            : inScopeKeys.length > 0 ? inScopeKeys : allKeys;
          if (!kept) setUninstallScope(inScopeKeys.length > 0 && inScopeKeys.length < allKeys.length ? "selected" : "all");
          scopeChosenFor.current = planReq;
          checkedKeysRef.current = new Set(nextKeys);
          setCheckedTargetKeys(checkedKeysRef.current);
          if (nextKeys.length === allKeys.length) {
            const scopeKey = `${planVersion}|${[...allKeys].sort().join(",")}`;
            setPreview(res);
            setPreviewScopeKey(scopeKey);
            setLoadingPlan(false);
          }
        } else {
          setCheckedTargetKeys(null);
          setPreview(res);
          setPreviewScopeKey(`${planVersion}|default`);
          setLoadingPlan(false);
        }
      })
      .catch((err: Error) => {
        if (active) {
          setPreview(null);
          setErrorMsg(err.message);
          setLoadingPlan(false);
        }
      });
    return () => {
      active = false;
    };
  }, [planReq, selectedAgents, syncSet, installMode, frozenApplyParams, planVersion]);

  const sortedCheckedKeys = useMemo(
    () => (checkedTargetKeys ? [...checkedTargetKeys].sort() : []),
    [checkedTargetKeys],
  );
  const desiredUninstallScopeKey = isUninstall ? `${planVersion}|${sortedCheckedKeys.join(",")}` : "";

  useEffect(() => {
    if (frozenApplyParams || !isUninstall || allUninstallTargets === null || checkedTargetKeys === null) return;
    if (sortedCheckedKeys.length === 0) {
      setPreview(null);
      setPreviewScopeKey(desiredUninstallScopeKey);
      setLoadingPlan(false);
      setErrorMsg(null);
      return;
    }
    // Ticking back to the previewed set cancels the request in flight, so its spinner ends here.
    if (previewScopeKey === desiredUninstallScopeKey) {
      setLoadingPlan(false);
      if (preview) setErrorMsg(null);
      return;
    }
    let active = true;
    setLoadingPlan(true);
    setErrorMsg(null);
    const onlyKeys =
      sortedCheckedKeys.length < allUninstallTargets.length ? sortedCheckedKeys : undefined;
    api
      .planSkills({
        verb: "uninstall",
        agents: selectedAgents,
        skills: planReq.names,
        onlyKeys,
      })
      .then((res) => {
        if (active) {
          setPreview(res);
          setPreviewScopeKey(desiredUninstallScopeKey);
        }
      })
      .catch((err: Error) => {
        if (active) {
          setPreview(null);
          // Marks this set as tried: no retry loop, and another set is fetched again.
          setPreviewScopeKey(desiredUninstallScopeKey);
          setErrorMsg(err.message);
        }
      })
      .finally(() => {
        if (active) setLoadingPlan(false);
      });
    return () => {
      active = false;
    };
  }, [
    frozenApplyParams,
    isUninstall,
    allUninstallTargets,
    checkedTargetKeys,
    sortedCheckedKeys,
    desiredUninstallScopeKey,
    previewScopeKey,
    selectedAgents,
    planReq.names,
  ]);

  const scopedTargetByKey = useMemo(
    () => new Map((preview?.targets ?? []).map((t) => [t.key, t])),
    [preview],
  );
  const shownTargets = frozenTargets
    ?? (isUninstall
      ? (allUninstallTargets ?? []).map((t) => scopedTargetByKey.get(t.key) ?? t)
      : (preview?.targets ?? []));
  const skillNames = preview?.skills ?? planReq.names;
  const deprecatedSelected = skillNames.filter((n) => model.skillByName.get(n)?.category === "deprecated");

  const dupRisks = (preview?.duplicateRisks ?? []).map((risk) => ({
    agentName: model.agentById.get(risk.agentId)?.name ?? risk.agentId,
    displays: risk.locationIds.map((id) => model.locById.get(id)?.display ?? id),
  }));

  const uncheckedTargets = shownTargets.filter(t => isUninstall && checkedTargetKeys && !checkedTargetKeys.has(t.key));
  const activeTargetsForCount = isUninstall && checkedTargetKeys
    ? shownTargets.filter((t) => checkedTargetKeys.has(t.key))
    : shownTargets;
  const totalMutations = activeTargetsForCount.reduce(
    (acc, t) => acc + t.created.length + t.repaired.length + t.removed.length,
    0,
  );
  const plannedNames = new Set(activeTargetsForCount.flatMap(t => [...t.created, ...t.repaired, ...t.removed]));
  const batch = planReq.batch;
  const hiddenChanges = batch?.hidden.filter(name => plannedNames.has(name)) ?? [];
  const skipped = batch?.selected.filter(name => !plannedNames.has(name)) ?? [];
  const skipReason = (name: string) => {
    const reason = activeTargetsForCount.flatMap(t => t.skipped).find(row => row.name === name)?.reason;
    if (reason) return formatSkipReason(reason);
    if (!planReq.names.includes(name)) {
      const protectedCopy = model.statusByName[name]?.copies.find(c => !c.allowedActions.includes("uninstall"));
      if (isUninstall && protectedCopy) return copyLabels[protectedCopy.state] ?? protectedCopy.state;
      return isUninstall ? "无可卸载副本" : "已安装，无需更新";
    }
    return isUninstall ? "所选目录中无可卸载副本" : "所选目录无需变更";
  };
  const hasExecuted = execByKey !== null;
  const failedKeys = execByKey
    ? Object.entries(execByKey)
        .filter(([, outcome]) => !outcome.ok)
        .map(([k]) => k)
    : [];

  const applyUninstallScopePreset = (mode: "selected" | "all") => {
    setUninstallScope(mode);
    setStaleNotice(null);
    const list = allUninstallTargets ?? [];
    if (mode === "all") {
      setCheckedTargetKeys(new Set(list.map((t) => t.key)));
    } else {
      setCheckedTargetKeys(new Set(list.filter((t) => !t.outsideSelected).map((t) => t.key)));
    }
  };

  const toggleUninstallTargetKey = (key: string) => {
    setStaleNotice(null);
    setCheckedTargetKeys((prev) => {
      const next = new Set(prev ?? shownTargets.map((t) => t.key));
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const runApply = async (retryKeys?: string[]) => {
    if (!preview && !frozenApplyParams) return;
    if (!retryKeys && isUninstall && previewScopeKey !== desiredUninstallScopeKey) return;
    const allCount = allUninstallTargets?.length ?? preview?.targets.length ?? 0;
    const applyParams = frozenApplyParams ?? {
      verb: planReq.verb,
      agents: [...selectedAgents],
      skills: planReq.verb === "sync-set" ? undefined : [...planReq.names],
      set: planReq.verb === "sync-set" ? syncSet : undefined,
      installMode: isUninstall ? undefined : installMode,
      onlyKeys:
        isUninstall && sortedCheckedKeys.length > 0 && sortedCheckedKeys.length < allCount
          ? sortedCheckedKeys
          : undefined,
    };
    setRunning(true);
    setErrorMsg(null);
    setStaleNotice(null);
    try {
      let previewsToApply = preview?.previews;
      const targetOnlyKeys = retryKeys ?? applyParams.onlyKeys;
      if (retryKeys) {
        const fresh = await api.planSkills({
          verb: applyParams.verb,
          agents: applyParams.agents,
          skills: applyParams.skills,
          set: applyParams.set,
          installMode: applyParams.installMode,
          onlyKeys: retryKeys,
        });
        previewsToApply = fresh.previews;
      }
      const res = await api.applySkills({
        ...applyParams,
        previews: previewsToApply,
        onlyKeys: targetOnlyKeys,
      });
      setHistoryWarning(res.historyWarning ?? null);
      setFrozenApplyParams((prev) => prev ?? applyParams);
      setFrozenTargets((prev) => {
        if (!retryKeys || !prev) return res.targets;
        const byKey = new Map(res.targets.map((t) => [t.key, t]));
        const merged = prev.map((t) => byKey.get(t.key) ?? t);
        for (const t of res.targets) {
          if (!prev.some((p) => p.key === t.key)) merged.push(t);
        }
        return merged;
      });
      setExecByKey((prev) => {
        const next: Record<string, TargetExecOutcome> = { ...(prev ?? {}) };
        for (const t of res.targets) {
          if (!t.ok) {
            next[t.key] = { ok: false, error: t.error ?? "写入失败" };
          } else {
            const wrote =
              t.created.length + t.repaired.length + t.removed.length + (t.materialized?.length ?? 0) > 0;
            next[t.key] = { ok: true, wrote, skippedCount: t.skipped.length };
          }
        }
        return next;
      });
      try {
        await onApplied();
      } catch {
      }
    } catch (err) {
      if (isStalePreviewApiError(err)) {
        if (retryKeys) {
          setStaleNotice("重试目录的预览已过期（磁盘状态在重试期间变化），已保留先前完成结果，请再次点击重试。");
        } else {
          setFrozenTargets(null);
          setFrozenApplyParams(null);
          setExecByKey(null);
          setStaleNotice("预览已过期（磁盘状态或关联宿主已变化），已自动刷新预览，请核对后重新确认。");
          setPlanVersion((v) => v + 1);
        }
      } else if (isInstallerConflictApiError(err)) {
        setErrorMsg(formatInstallerConflictMessage(err));
      } else {
        setErrorMsg((err as Error).message);
      }
    } finally {
      setRunning(false);
    }
  };

  const titleText = isSyncSet
    ? `按套档整档同步 · ${frozenApplyParams?.set ?? syncSet} 档`
    : batch ? `${planReq.label} · 已选 ${batch.selected.length} 项` : `${isInstall ? "安装" : "卸载"} ${skillNames.length} 个技能${planReq.label ? ` · ${planReq.label}` : ""}`;

  return (
    <Sheet
      open={true}
      onOpenChange={(open) => {
        if (!open && !running) onClose(false);
      }}
    >
      <SheetPopup
        side="right"
        className="sm:max-w-[620px] w-[620px] gap-0 bg-white"
        initialFocus={titleRef}
      >
        <SheetHeader className="border-b border-[#eae8e2]">
          <SheetTitle ref={titleRef} tabIndex={-1} className="outline-none">
            {titleText}
          </SheetTitle>
          <SheetDescription>
            {isUninstall
              ? "默认仅卸载当前作用范围对应目录（与安装对称），也可切换全部目录或逐个勾选；绝不删除外来真实目录或仓库源文件。"
              : `由所选 ${selectedAgents.length} 个 Agent 自动推导并按物理路径去重，同名外来目录自动跳过不覆盖。`}
          </SheetDescription>

          {isUninstall && !hasExecuted && shownTargets.length > 0 && (
            <div className="pt-1 flex items-center gap-1.5 flex-wrap">
              <Button
                size="xs"
                variant={uninstallScope === "selected" ? "default" : "outline"}
                disabled={running}
                onClick={() => applyUninstallScopePreset("selected")}
              >
                仅当前作用范围目录
              </Button>
              <Button
                size="xs"
                variant={uninstallScope === "all" ? "default" : "outline"}
                disabled={running}
                onClick={() => applyUninstallScopePreset("all")}
              >
                全部已装目录 ({shownTargets.length})
              </Button>
            </div>
          )}
          {isSyncSet && !hasExecuted && (
            <div className="pt-1">
              <Tabs
                value={syncSet}
                onValueChange={(next) => {
                  if (!running && !hasExecuted) setSyncSet(next);
                }}
              >
                <TabsList className="bg-[#efede7]">
                  <TabsTrigger value="default" disabled={running}>
                    default（正式全集）
                  </TabsTrigger>
                  <TabsTrigger value="progress" disabled={running}>
                    progress（含开发中）
                  </TabsTrigger>
                  <TabsTrigger value="all" disabled={running}>
                    all（含已废弃）
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          )}

          {batch && preview && !hasExecuted && (
            <section aria-label="批量变更清单" className="rounded-xl bg-[#f7f6f2] p-3 text-xs leading-5 break-all max-h-44 overflow-auto">
              <p className="font-semibold">将{isInstall ? "安装" : "卸载"} {plannedNames.size} 项 · 其中隐藏 {hiddenChanges.length} 项</p>
              <p>{[...plannedNames].map(name => batch.hidden.includes(name) ? `${name}（隐藏）` : name).join("、")}</p>
              {skipped.length > 0 && (
                <div className="mt-1 text-amber-800">
                  <strong>跳过 {skipped.length} 项</strong>
                  {skipped.map(name => <p key={name}>{name}{batch.hidden.includes(name) && "（隐藏）"} · {skipReason(name)}</p>)}
                </div>
              )}
            </section>
          )}
          {!batch && skillNames.length > 0 && (
            <div>
              <button
                type="button"
                className="text-xs text-[#1a1918] underline underline-offset-2 text-left w-fit"
                onClick={() => setShowList((v) => !v)}
              >
                {showList ? "收起技能清单" : `查看技能清单 (${skillNames.length})`}
              </button>
              {showList && (
                <div className="mt-1.5 text-xs text-muted-foreground max-h-24 overflow-auto font-mono bg-[#f5f4f0] p-2 rounded-md">
                  {skillNames.join("  ")}
                </div>
              )}
            </div>
          )}
        </SheetHeader>

        <div className="flex-1 overflow-auto p-4 flex flex-col gap-3">
          {!isUninstall && !hasExecuted && (
            <InstallModeField value={installMode} onChange={setInstallMode} disabled={running} />
          )}
          {loadingPlan && !frozenTargets && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
              <Spinner className="size-4" /> 正在推导物理写入目录与变更计划…
            </div>
          )}

          <StalePreviewAlert notice={staleNotice} />

          {historyWarning && (
            <Alert variant="warning">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>操作历史记录提示</AlertTitle>
              <AlertDescription>{historyWarning}</AlertDescription>
            </Alert>
          )}

          {errorMsg && (
            <Alert variant="error">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>计划或执行异常</AlertTitle>
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          )}

          {deprecatedSelected.length > 0 && planReq.verb !== "uninstall" && (
            <Alert variant="warning">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>包含 {deprecatedSelected.length} 个已废弃技能</AlertTitle>
              <AlertDescription>
                <code className="path">{deprecatedSelected.join(", ")}</code> 已标记为废弃，仅供历史兼容。
              </AlertDescription>
            </Alert>
          )}

          {dupRisks.length > 0 && planReq.verb !== "uninstall" && (
            <Alert variant="info">
              <InfoIcon className="size-4" />
              <AlertTitle>跨目录同时可见说明</AlertTitle>
              <AlertDescription>
                {dupRisks.map((r) => (
                  <div key={r.agentName}>
                    <b>{r.agentName}</b> 同时读取 {r.displays.join(" 与 ")}；为确保 Claude Code 独立可用，两处均需保留安装。
                  </div>
                ))}
              </AlertDescription>
            </Alert>
          )}

          {planReq.verb === "uninstall" && planReq.names.some((n) => !model.skillByName.has(n)) && (
            <Alert variant="warning">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>包含已退役技能，卸载后不可从仓库重装恢复</AlertTitle>
              <AlertDescription>
                {planReq.names.filter((n) => !model.skillByName.has(n)).join("、")} 已从当前仓库退役；无本地修改的副本直接卸载后无仓库源可恢复。若需留档，请先在技能详情中执行「备份并移除」。
              </AlertDescription>
            </Alert>
          )}

          {uncheckedTargets.length > 0 && (
            <Alert variant="info">
              <InfoIcon className="size-4" />
              <AlertTitle>保留未勾选目录中的副本</AlertTitle>
              <AlertDescription>
                本次卸载不会移除 {uncheckedTargets.map(t => t.display).join("、")} 中的技能。
                {activeTargetsForCount.some(t => t.shared) && "其中联接到共享副本的技能会先转为独立副本，保持可用。"}
              </AlertDescription>
            </Alert>
          )}

          {shownTargets.length === 0 && !loadingPlan && (
            <div className="rounded-xl border border-[#e5e3dc] bg-[#faf9f6] p-4 text-xs text-muted-foreground">
              {planReq.verb === "uninstall"
                ? "所有已登记目录中均未发现指向本仓的待卸载副本。"
                : "未推导出任何写入目标，请先勾选至少 1 个目标 Agent。"}
            </div>
          )}

          {shownTargets.map((t) => {
            const outcome = execByKey?.[t.key];
            const demandedSet = new Set(t.demandedBy);
            const unconditionalOtherReaders = t.readers
              .filter((r) => !r.conditional && !demandedSet.has(r.agentId))
              .map((r) => {
                const name = model.agentById.get(r.agentId)?.name ?? r.agentId;
                return selectedAgentSet.has(r.agentId) ? name : `${name}（未选但会读）`;
              });
            const conditionalReaders = t.readers
              .filter((r) => Boolean(r.conditional))
              .map((r) => {
                const name = model.agentById.get(r.agentId)?.name ?? r.agentId;
                return `${name}（${r.conditional}）`;
              });

            const isCheckedForUninstall = !isUninstall || !checkedTargetKeys || checkedTargetKeys.has(t.key);
            const changes = [...t.created, ...t.repaired, ...t.removed];
            const sharedReaderNames = t.readers
              .filter((r) => !r.conditional)
              .map((r) => model.agentById.get(r.agentId)?.name ?? r.agentId);

            return (
              <div
                key={t.key}
                className={cn(
                  "rounded-xl border p-3.5 flex flex-col gap-1.5 text-xs bg-white",
                  outcome && !outcome.ok
                    ? "border-[#e5a4a0] bg-[#fffafa]"
                    : outcome?.ok
                      ? "border-[#b7e1cd]"
                      : isUninstall && !isCheckedForUninstall
                        ? "border-dashed border-[#e5e3dc] opacity-60"
                        : "border-[#e5e3dc]",
                )}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {isUninstall && !hasExecuted && (
                      <Checkbox
                        checked={isCheckedForUninstall}
                        disabled={running}
                        onCheckedChange={() => toggleUninstallTargetKey(t.key)}
                        aria-label={`从 ${t.display} 卸载`}
                      />
                    )}
                    <LocalPath
                      display={t.display}
                      copyPath={t.path}
                      reveal={t.locationIds[0] ? { kind: "location", locationId: t.locationIds[0] } : undefined}
                      codeClassName="font-semibold text-[#1a1918]"
                    />
                    {t.shared && <ToneBadge tone={isUninstall ? "warn" : "muted"}>{isUninstall ? "共享目录 · 联动影响" : "共享目录"}</ToneBadge>}
                    {t.outsideSelected && !t.implicit && <ToneBadge tone="info">当前范围外</ToneBadge>}
                    {t.viaEnv && <ToneBadge tone="info">env:{t.viaEnv}</ToneBadge>}
                  </div>
                  {outcome?.ok && outcome.wrote && (
                    <ToneBadge tone="ok">
                      <CheckIcon className="size-3" /> {isUninstall ? "已移除" : "已写入"}
                    </ToneBadge>
                  )}
                  {outcome?.ok && !outcome.wrote && outcome.skippedCount > 0 && (
                    <ToneBadge tone="warn">已跳过（未写入）</ToneBadge>
                  )}
                  {outcome?.ok && !outcome.wrote && outcome.skippedCount === 0 && (
                    <ToneBadge tone="muted">无变更</ToneBadge>
                  )}
                  {outcome && !outcome.ok && <ToneBadge tone="bad">失败</ToneBadge>}
                </div>

                {!hasExecuted && !isSyncSet && isCheckedForUninstall && changes.length > 0 && (
                  <p className="font-medium break-all">
                    {t.shared ? "共享目录" : "当前目录"} · 实际{isUninstall ? "移除" : "写入"} {changes.length} 次 · {changes.join("、")}
                  </p>
                )}
                {!hasExecuted && isUninstall && t.shared && t.removed.length > 0 && sharedReaderNames.length > 0 && isCheckedForUninstall && (
                  <div className="text-[11px] text-[#b45309]">
                    移除此共享目录中的安装将同时从共用它的宿主消失：{sharedReaderNames.join("、")}
                  </div>
                )}
                {t.demandedBy.length > 0 && (
                  <div className="text-[11px] text-muted-foreground">
                    请求宿主：{formatAgentNames(t.demandedBy, model.agentById)}
                  </div>
                )}
                {unconditionalOtherReaders.length > 0 && (
                  <div className="text-[11px] text-muted-foreground">
                    同时读取：{unconditionalOtherReaders.join("、")}
                  </div>
                )}
                {conditionalReaders.length > 0 && (
                  <div className="text-[11px] text-[#8a867e]">
                    条件读取：{conditionalReaders.join("；")}
                  </div>
                )}

                {isCheckedForUninstall && <div className="flex items-center gap-2 flex-wrap pt-0.5">
                  <FileChanges changes={t.changes} />
                  <TopologyNotes target={t} />
                  {t.skipped.map(item => <p key={item.name} className="break-all text-amber-800 text-xs">{item.name} · {formatSkipReason(item.reason)}</p>)}
                  {t.created.length > 0 && <ToneBadge tone="ok">+{t.created.length} 新建</ToneBadge>}
                  {t.repaired.length > 0 && <ToneBadge tone="info">↻{t.repaired.length} 更新</ToneBadge>}
                  {t.removed.length > 0 && (
                    <ToneBadge tone="warn">
                      -{t.removed.length} 移除受管安装（{t.removed.slice(0, 4).join(", ")}
                      {t.removed.length > 4 ? "…" : ""}）
                    </ToneBadge>
                  )}
                  {t.kept.length > 0 && <ToneBadge tone="muted">{t.kept.length} 保持现状</ToneBadge>}
                  {t.skippedConflict.length > 0 && (
                    <ToneBadge tone="bad">
                      ! {t.skippedConflict.length} 受保护，跳过（{t.skippedConflict.slice(0, 3).join(", ")}
                      {t.skippedConflict.length > 3 ? "…" : ""}）
                    </ToneBadge>
                  )}
                  {(t.skippedSource?.length ?? 0) > 0 && (
                    <ToneBadge tone="warn">
                      ! {t.skippedSource!.length} 源目录未就绪，跳过（{t.skippedSource!.slice(0, 3).join(", ")}
                      {t.skippedSource!.length > 3 ? "…" : ""}）
                    </ToneBadge>
                  )}
                  {t.created.length === 0 &&
                    t.repaired.length === 0 &&
                    t.removed.length === 0 &&
                    t.kept.length === 0 &&
                    t.skippedConflict.length === 0 &&
                    (t.skippedSource?.length ?? 0) === 0 && <ToneBadge tone="muted">无变更</ToneBadge>}
                </div>}

                {outcome && !outcome.ok && (
                  <div className="mt-1 flex items-center justify-between gap-2 text-[#c83e37]">
                    <span>错误：{outcome.error}</span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={running}
                      onClick={() => void runApply([t.key])}
                    >
                      <RotateCcwIcon className="size-3" /> 仅重试此目录
                    </Button>
                  </div>
                )}
              </div>
            );
          })}

          {preview?.cliEquivalent && !uncheckedTargets.length && !hasExecuted && (
            <div className="cli-hint">
              <TerminalIcon className="size-4 shrink-0 mt-0.5 text-[#5c5a55]" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#1a1918]">等价 CLI 命令</span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-[11px] text-[#1a1918] hover:underline"
                    onClick={() => copy(preview.cliEquivalent.command)}
                  >
                    <CopyIcon className="size-3" />
                    {copied ? "已复制" : "复制完整命令"}
                  </button>
                </div>
                <code className="path block break-all mt-1">{preview.cliEquivalent.command}</code>
              </div>
            </div>
          )}
        </div>

        <SheetFooter className="border-t border-[#eae8e2] flex-row items-center justify-end gap-2">
          {!hasExecuted ? (
            <>
              <Button variant="ghost" onClick={() => onClose(false)} disabled={running}>
                取消
              </Button>
              <Button
                variant={planReq.verb === "uninstall" ? "destructive" : "default"}
                disabled={
                  loadingPlan
                  || running
                  || !preview
                  || totalMutations === 0
                  || (isUninstall && previewScopeKey !== desiredUninstallScopeKey)
                }
                onClick={() => void runApply()}
              >
                {running ? <Spinner className="size-3.5" /> : null}
                {isSyncSet ? "确认整档同步" : isInstall ? "确认安装" : "确认卸载"} · {totalMutations} 项变更
              </Button>
            </>
          ) : (
            <>
              {failedKeys.length > 0 && (
                <Button
                  variant="outline"
                  disabled={running}
                  onClick={() => void runApply(failedKeys)}
                >
                  <RotateCcwIcon className="size-3.5" /> 重试全部失败目录 ({failedKeys.length})
                </Button>
              )}
              <Button disabled={running} onClick={() => onClose(failedKeys.length === 0)}>完成</Button>
            </>
          )}
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}

const ICON_SOURCE_LABELS: Record<string, string> = {
  "openai.yaml": "包内 agents/openai.yaml (icon_small)",
  "catalog-brand": "策展配置 config/catalog.json 品牌/意象图标",
  "category-fallback": "所属分类语义色块图标",
};

const SUMMARY_SOURCE_LABELS: Record<string, string> = {
  "catalog-curated": "策展配置 config/catalog.json 中文简介",
  "openai.yaml": "agents/openai.yaml (short_description)",
  "skill.md": "SKILL.md frontmatter description",
};

function describeTargetRowState(row: PerTargetSkillState): [string, string] {
  if (row.st === "ok") return ["dot dot-ok", "已安装"];
  if (row.conflict) {
    return [
      "dot dot-bad",
      row.foreignEntry?.status === "foreign-link" ? "同名外来链接（跳过不覆盖）" : "同名外来真实目录（跳过不覆盖）",
    ];
  }
  if (row.st === "broken") return ["dot dot-warn", "坏链接"];
  return ["dot dot-off", "未安装"];
}

export function SkillDetailSheet({
  skillName,
  snapshot,
  model,
  selectedAgents,
  onClose,
  onOpenPlan,
  onFixIssue,
  onRefresh,
  onGlobalWarning,
}: {
  skillName: string;
  snapshot: Snapshot;
  model: WorkspaceModel;
  selectedAgents: string[];
  onClose: () => void;
  onOpenPlan: (verb: PlanVerb, names: string[], label?: string) => void;
  onFixIssue: (issue: DirectoryIssue) => Promise<string | null>;
  onRefresh: () => Promise<void>;
  onGlobalWarning?: (msg: string) => void;
}) {
  const [showTrigger, setShowTrigger] = useState(false);
  const [showRawDoc, setShowRawDoc] = useState(false);
  const [rawDoc, setRawDoc] = useState<SkillDocResponse | null>(null);
  const [loadingRawDoc, setLoadingRawDoc] = useState(false);
  const [rawDocError, setRawDocError] = useState<string | null>(null);
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [fixError, setFixError] = useState<string | null>(null);
  const [fixWarning, setFixWarning] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  const repoSkill = model.skillByName.get(skillName);
  const retiredItem = model.retiredSkills.find((r) => r.name === skillName) ?? null;
  const status = model.statusByName[skillName];
  const skill =
    repoSkill ??
    (retiredItem
      ? {
          name: retiredItem.name,
          category: "retired",
          dir: "",
          source: retiredItem.renamedTo ? `已退役（替代技能：${retiredItem.renamedTo}）` : "仓库已退役",
          pack: "retired",
          suiteId: null,
          bizCategoryId: null,
          recommended: false,
          isOwn: retiredItem.isOwn,
          description: null,
          displayName: retiredItem.name,
          shortDescription:
            retiredItem.description ??
            "该技能已从当前仓库退役，可在此查看本地副本差异、卸载未修改副本，或将含本地改动的副本备份归档后移除。",
          summary:
            retiredItem.description ??
            "该技能已从当前仓库退役，可在此查看本地副本差异、卸载未修改副本，或将含本地改动的副本备份归档后移除。",
          summarySource: "skill.md" as const,
          iconUrl: null,
          iconKey: null,
          iconSource: "category-fallback" as const,
        }
      : null);
  if (!skill || !status) return null;

  const isRetiredOrphan = !repoSkill;
  const groupId = skill.suiteId ?? skill.bizCategoryId ?? "maturity";
  const scopeLabel = isRetiredOrphan ? "已退役" : resolveSkillScope(snapshot.catalog, skill);
  const actionableIssues = status.issues.filter(
    (i) => i.preview,
  );
  const canInstall = !isRetiredOrphan && (status.state !== "installed" || status.broken);
  const canUninstall = isSkillRemovable(status);

  const handleSingleDirAction = async (verb: "install" | "uninstall", locationKey: string, locationId: string) => {
    setTogglingKey(locationKey);
    setFixError(null);
    setFixWarning(null);
    try {
      let agentsForCall = selectedAgents;
      if (verb === "install") {
        const owner = snapshot.agents.find((a) =>
          locationId === "shared" ? a.writeMode === "shared" : a.ownLocationId === locationId,
        );
        if (owner) agentsForCall = [owner.id];
      }
      const response = await api.applySkills({
        verb,
        agents: agentsForCall,
        skills: [skill.name],
        onlyKeys: [locationKey],
      });
      setFixWarning(response.historyWarning ?? null);
      if (response.historyWarning) {
        onGlobalWarning?.(response.historyWarning);
      }
      const failedTarget = response.targets.find((t) => !t.ok || Boolean(t.error));
      if (failedTarget) {
        setFixError(failedTarget.error || "目录操作失败");
      } else if (response.targets.some((t) => t.skipped.length > 0)) {
        const msg = response.targets.flatMap((t) => t.skipped.map((s) => formatSkipReason(s.reason)))[0];
        setFixError(msg || "副本受保护，请核对状态");
      }
      try {
        await onRefresh();
      } catch {
      }
    } catch (err) {
      if (isInstallerConflictApiError(err)) {
        setFixError(formatInstallerConflictMessage(err));
      } else {
        setFixError((err as Error).message);
      }
    } finally {
      setTogglingKey(null);
    }
  };
  return (
    <Sheet open={true} onOpenChange={(open) => !open && onClose()}>
      <SheetPopup
        side="right"
        className="sm:max-w-[520px] w-[520px] gap-0 bg-white"
        initialFocus={titleRef}
      >
        <SheetHeader className="border-b border-[#eae8e2]">
          <div className="flex items-start gap-3.5">
            <SkillIcon skill={skill} groupId={groupId} size={46} />
            <div className="min-w-0 flex-1">
              <SheetTitle ref={titleRef} tabIndex={-1} className="flex items-center gap-2 flex-wrap outline-none">
                <span className="truncate">{skill.displayName}</span>
                {skill.recommended && (
                  <ToneBadge tone="rec">
                    <StarIcon className="size-2.5 fill-current" />
                    默认推荐
                  </ToneBadge>
                )}
                {skill.isOwn && (
                  <ToneBadge tone="muted" className="rounded-md">
                    自研
                  </ToneBadge>
                )}
              </SheetTitle>
              <SheetDescription className="mt-0.5">
                <code className="path">{skill.name}</code> · {scopeLabel}
              </SheetDescription>
              <div className="mt-2">
                <SkillStatusBadges status={status} />
              </div>
            </div>
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-auto p-4 flex flex-col gap-4 text-sm">
          <CopyDetails copies={status.copies} refresh={onRefresh} onGlobalWarning={onGlobalWarning} />
          {fixError && (
            <Alert variant="error">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>修复失败</AlertTitle>
              <AlertDescription>{fixError}</AlertDescription>
            </Alert>
          )}
          {fixWarning && (
            <Alert variant="warning">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>操作历史记录提示</AlertTitle>
              <AlertDescription>{fixWarning}</AlertDescription>
            </Alert>
          )}

          <div>
            <div className="sec-title mb-1.5">功能简介</div>
            <p className="text-[13px] leading-relaxed text-[#2c2b28]">{skill.summary}</p>
            <div className="mt-2 flex items-center gap-3 flex-wrap">
              {skill.description && skill.description !== skill.summary && (
                <button
                  type="button"
                  className="text-xs text-[#5c5a55] hover:text-[#1a1918] underline underline-offset-2"
                  onClick={() => setShowTrigger((v) => !v)}
                >
                  {showTrigger ? "收起模型触发说明" : "展开模型触发说明"}
                </button>
              )}
              {!isRetiredOrphan && (
                <button
                  type="button"
                  className="text-xs text-[#5c5a55] hover:text-[#1a1918] underline underline-offset-2"
                  onClick={() => {
                    const next = !showRawDoc;
                    setShowRawDoc(next);
                    if (next && !rawDoc && !loadingRawDoc) {
                      setLoadingRawDoc(true);
                      setRawDocError(null);
                      api
                        .readSkillDoc(skill.name)
                        .then((doc) => setRawDoc(doc))
                        .catch((err: Error) => setRawDocError(err.message))
                        .finally(() => setLoadingRawDoc(false));
                    }
                  }}
                >
                  {showRawDoc ? "收起 SKILL.md 原文" : "查看 SKILL.md 原文"}
                </button>
              )}
            </div>
            {showTrigger && skill.description && (
              <div className="mt-2 rounded-lg bg-[#faf9f6] border border-[#eae8e2] p-2.5 text-xs text-[#5c5a55] leading-relaxed whitespace-pre-wrap">
                {skill.description}
              </div>
            )}
            {showRawDoc && !isRetiredOrphan && (
              <div className="mt-2 rounded-lg bg-[#faf9f6] border border-[#eae8e2] p-2.5 text-xs text-[#2c2b28]">
                {loadingRawDoc ? (
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Spinner className="size-3.5" /> 正在读取 SKILL.md…
                  </div>
                ) : rawDocError ? (
                  <div className="text-[#c83e37]">读取失败：{rawDocError}</div>
                ) : (
                  <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words max-h-72 overflow-auto">
                    {rawDoc?.content ?? ""}
                  </pre>
                )}
              </div>
            )}
          </div>

          {!isRetiredOrphan && (
            <div className="rounded-xl bg-[#faf9f6] border border-[#eae8e2] p-3 text-xs flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground shrink-0">仓库路径</span>
                <LocalPath
                  display={skill.source}
                  copyPath={skill.dir}
                  reveal={{ kind: "repo-skill", skillName: skill.name }}
                  codeClassName="text-right break-all"
                  className="justify-end"
                />
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">简介来源</span>
                <span className="text-right">{SUMMARY_SOURCE_LABELS[skill.summarySource] ?? skill.summarySource}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">图标来源</span>
                <span className="text-right">{ICON_SOURCE_LABELS[skill.iconSource] ?? skill.iconSource}</span>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <div className="sec-title">安装位置（物理路径去重）</div>
            {status.per.map((row) => {
              const [dotClass, stateLabel] = describeTargetRowState(row);
              const rowLoc = model.locById.get(row.locationId);
              const hasEntry = row.st !== null || row.conflict;
              const rowCopyPath = rowLoc
                ? hasEntry
                  ? joinNativePath(rowLoc.path, skill.name)
                  : rowLoc.path
                : row.display;
              return (
                <div
                  key={row.key}
                  className="flex items-center gap-2 py-1.5 text-xs border-b border-[#f0efe9] last:border-b-0"
                >
                  <span className={dotClass} />
                  <div className="flex-1 min-w-0">
                    <LocalPath
                      display={row.display}
                      copyPath={rowCopyPath}
                      reveal={{
                        kind: "location",
                        locationId: row.locationId,
                        skillName: hasEntry ? skill.name : undefined,
                      }}
                      codeClassName="truncate"
                    />
                  </div>
                  <span className={cn("shrink-0", row.conflict ? "text-[#c83e37] font-medium" : "text-muted-foreground")}>
                    {stateLabel}
                  </span>
                  {row.st === "ok" &&
                    (row.canUninstall ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        className="h-6 px-2 text-[11px] text-[#b42318] hover:bg-[#fef2f2] shrink-0"
                        disabled={togglingKey !== null}
                        onClick={() => void handleSingleDirAction("uninstall", row.key, row.locationId)}
                      >
                        {togglingKey === row.key ? <Spinner className="size-3" /> : "从此目录移除"}
                      </Button>
                    ) : (
                      <span className="text-[11px] text-amber-800 shrink-0">受保护</span>
                    ))}
                  {!isRetiredOrphan && row.st === null && !row.conflict && (
                    <Button
                      size="xs"
                      variant="outline"
                      className="h-6 px-2 text-[11px] shrink-0"
                      disabled={togglingKey !== null}
                      onClick={() => void handleSingleDirAction("install", row.key, row.locationId)}
                    >
                      {togglingKey === row.key ? <Spinner className="size-3" /> : "装到此目录"}
                    </Button>
                  )}
                </div>
              );
            })}
            {status.elsewhere.map((row) => {
              const rowLoc = model.locById.get(row.locationId);
              const rowCopyPath = rowLoc ? joinNativePath(rowLoc.path, skill.name) : row.display;
              return (
                <div
                  key={row.key}
                  className="flex items-center gap-2 py-1.5 text-xs text-muted-foreground border-b border-dashed border-[#eae8e2]"
                >
                  <span className="dot dot-ok" />
                  <div className="flex-1 min-w-0">
                    <LocalPath
                      display={row.display}
                      copyPath={rowCopyPath}
                      reveal={{ kind: "location", locationId: row.locationId, skillName: skill.name }}
                      codeClassName="truncate"
                    />
                  </div>
                  <span className="shrink-0">范围外已有副本</span>
                  {row.canUninstall ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="h-6 px-2 text-[11px] text-[#b42318] hover:bg-[#fef2f2] shrink-0"
                      disabled={togglingKey !== null}
                      onClick={() => void handleSingleDirAction("uninstall", row.key, row.locationId)}
                    >
                      {togglingKey === row.key ? <Spinner className="size-3" /> : "移除"}
                    </Button>
                  ) : (
                    <span className="text-[11px] text-amber-800 shrink-0">受保护</span>
                  )}
                </div>
              );
            })}
            {status.extraForeign.map((row) => {
              const rowLoc = model.locById.get(row.locationId);
              const rowCopyPath = rowLoc ? joinNativePath(rowLoc.path, skill.name) : row.display;
              return (
                <div
                  key={row.key}
                  className="flex items-center gap-2 py-1.5 text-xs border-b border-dashed border-[#eae8e2]"
                >
                  <AlertTriangleIcon className="size-3 text-[color:var(--info)] shrink-0" />
                  <div className="flex-1 min-w-0">
                    <LocalPath
                      display={row.display}
                      copyPath={rowCopyPath}
                      reveal={{ kind: "location", locationId: row.locationId, skillName: skill.name }}
                      codeClassName="truncate"
                    />
                  </div>
                  <span className="shrink-0">外来副本{row.dupOfShared ? " · 与共享目录重复加载" : ""}</span>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="sec-title">谁能用到</div>
            <p className="text-xs text-[#1a1918]">
              <span className="text-muted-foreground">读到本仓版本：</span>
              {status.repoReaders.length > 0
                ? formatAgentNames(status.repoReaders, model.agentById)
                : "暂无"}
            </p>
            {status.foreignReaders.length > 0 && (
              <p className="text-xs text-[#b45309]">
                <span>读到外来非本仓版本：</span>
                {formatAgentNames(status.foreignReaders, model.agentById)}（未接管，保留当前目录）
              </p>
            )}
            <p className="text-[11px] text-[#9c9890]">按目录读取规则推导，目录存在不等于运行时已加载。</p>
          </div>
        </div>

        <SheetFooter className="border-t border-[#eae8e2] flex-row justify-end flex-wrap gap-2">
          {actionableIssues.map((iss) => (
            <Button
              key={iss.id}
              variant="outline"
              disabled={fixingId !== null}
              onClick={async () => {
                setFixingId(iss.id);
                setFixError(null);
                setFixWarning(null);
                try {
                  const warning = await onFixIssue(iss);
                  if (warning) setFixWarning(warning);
                } catch (err) {
                  setFixError((err as Error).message);
                } finally {
                  setFixingId(null);
                }
              }}
            >
              {fixingId === iss.id ? <Spinner className="size-3.5" /> : null}
              {iss.fixLabel}
            </Button>
          ))}
          {canUninstall && (
            <Button
              variant="outline"
              onClick={() => {
                onClose();
                onOpenPlan("uninstall", [skill.name], skill.displayName);
              }}
            >
              <Trash2Icon className="size-3.5" /> 卸载
            </Button>
          )}
          {canInstall && (
            <Button
              onClick={() => {
                onClose();
                onOpenPlan("install", [skill.name], skill.displayName);
              }}
            >
              <DownloadIcon className="size-3.5" />
              {status.state === "partial" ? "补齐安装" : "安装"}
            </Button>
          )}
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}

export function CliPreviewDialog({
  open,
  setOpen,
  snapshot,
  selectedAgents,
  targets,
  model,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  snapshot: Snapshot;
  selectedAgents: string[];
  targets: DerivedTarget[];
  model: WorkspaceModel;
}) {
  const { copied, copy } = useCopyFeedback();
  const recCount = snapshot.catalog.recommended.skills.length;
  const formalCount = useMemo(
    () => snapshot.repo.skills.filter(isFormalSkill).length,
    [snapshot.repo.skills],
  );
  const headlessCmd = `node scripts/install-skills.mjs --agents ${selectedAgents.join(",")} --set default`;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogPopup className="sm:max-w-[600px] bg-white">
        <DialogHeader>
          <DialogTitle>命令行快速安装器 (CLI)</DialogTitle>
          <DialogDescription>
            CLI 专注快速安装且与本管理台共享同一套 Agent 路由推导与物理目录去重规则；界面管理台负责可视化浏览、差异核对与回滚。
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-3 text-xs">
          <div className="rounded-xl bg-[#1a1918] text-[#f5f4f0] p-3.5 font-mono text-[12px] leading-relaxed overflow-x-auto">
            <div className="text-[#a8a49c]"># 交互式向导（双击 install-skills.cmd 或终端运行）</div>
            <div className="text-[#fbbf24]">$ node scripts/install-skills.mjs</div>
            <div className="mt-1 text-[#d6d3cb]">
              ? 安装范围 › ● 正式全集 ({formalCount}) / ○ 精选推荐组合 ({recCount}) / ○ 按套装选择
            </div>
            <div className="text-[#d6d3cb]">
              ? 目标 Agent › {formatAgentNames(selectedAgents.slice(0, 5), model.agentById)}
              {selectedAgents.length > 5 ? "…" : ""} → 去重写入 {targets.length} 处
            </div>
            <div className="mt-2.5 text-[#a8a49c]"># 非交互一键同步当前所选 Agent 正式全集</div>
            <div className="text-[#86efac]">$ {headlessCmd}</div>
            <div className="mt-2.5 text-[#a8a49c]"># 独立启动本图形管理台（与安装目标列表解耦）</div>
            <div className="text-[#93c5fd]">$ manage-skills.cmd   # macOS/Linux: ./manage-skills.command</div>
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button
            variant="outline"
            size="sm"
            onClick={() => copy(headlessCmd)}
          >
            <CopyIcon className="size-3.5" />
            {copied ? "已复制命令" : "复制非交互同步命令"}
          </Button>
          <Button size="sm" onClick={() => setOpen(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

const FOREIGN_KIND_BADGES: Record<ForeignInspectKind, { label: string; tone: "info" | "muted" | "warn" | "ok" | "bad" }> = {
  "foreign-link": { label: "外来软链", tone: "info" },
  "foreign-dir": { label: "外来目录", tone: "muted" },
  "broken-link": { label: "坏链接", tone: "warn" },
  managed: { label: "受管副本", tone: "ok" },
  absent: { label: "已移除", tone: "muted" },
  anomaly: { label: "异常条目", tone: "bad" },
};

function formatByteCount(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatForeignBlockReason(reason: string): string {
  if (reason === "missing SKILL.md" || reason === "missing regular SKILL.md") return "目录缺少常规 SKILL.md 文件";
  if (reason === "dangling link target" || reason === "dangling-target") return "软链指向的目标路径不存在（悬空断链）";
  if (reason === "link target is not a directory") return "软链指向的目标不是目录";
  if (reason === "link target overlaps target directory") return "软链指向与当前技能目录存在嵌套重叠";
  if (reason === "entry is not a directory or link") return "条目是散落文件而非技能目录";
  if (reason === "already managed by this installer") return "该条目已是受管副本";
  if (reason.startsWith("contains non-regular entries:")) {
    return `目录内部包含嵌套软链或非常规条目：${reason.slice("contains non-regular entries:".length).trim()}`;
  }
  if (reason.startsWith("files in use:")) {
    return `部分文件正被其他进程占用：${reason.slice("files in use:".length).trim()}`;
  }
  return reason;
}

export function ForeignSkillSheet({
  target,
  backupRootDisplay,
  onClose,
  onCompleted,
}: {
  target: { locationId: string; locationDisplay: string; name: string };
  backupRootDisplay?: string;
  onClose: () => void;
  onCompleted: (notice: string) => Promise<void>;
}) {
  const [info, setInfo] = useState<ForeignInspectResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<"adopt" | "remove" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);
  const [inspectEpoch, setInspectEpoch] = useState(0);
  const [showFullMd, setShowFullMd] = useState(false);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    setInfo(null);
    api
      .inspectForeign(target.locationId, target.name)
      .then((res) => {
        if (active) setInfo(res);
      })
      .catch((err: Error) => {
        if (active) setErrorMsg(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [target.locationId, target.name, inspectEpoch]);

  const handleForeignError = (err: unknown) => {
    if (isStalePreviewApiError(err)) {
      setStaleNotice("预览已过期（磁盘条目已变化），已自动重新扫描最新状态，请核对后再确认。");
      setInspectEpoch((n) => n + 1);
    } else if (isInstallerConflictApiError(err)) {
      setErrorMsg(formatInstallerConflictMessage(err));
    } else {
      setErrorMsg((err as Error).message);
    }
  };

  const handleAdopt = async () => {
    if (!info?.adoptable) return;
    setBusyAction("adopt");
    setErrorMsg(null);
    setStaleNotice(null);
    try {
      const res = await api.adoptForeign({
        locationId: target.locationId,
        name: target.name,
        preview: info.preview,
      });
      const backupSuffix = res.backup ? `（原条目备份落点：${res.backup}）` : "";
      const warningSuffix = res.historyWarning ? ` ${res.historyWarning}` : "";
      await onCompleted(
        `已将 ${target.locationDisplay}/${target.name} 无损接管为独立受管副本${info.kind === "foreign-link" ? "（外部源目录未改动）" : ""}${backupSuffix}。${warningSuffix}`,
      );
      onClose();
    } catch (err) {
      handleForeignError(err);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemove = async () => {
    if (!info) return;
    setBusyAction("remove");
    setErrorMsg(null);
    setStaleNotice(null);
    try {
      const res = await api.removeForeign({
        locationId: target.locationId,
        name: target.name,
        preview: info.preview,
      });
      const warningSuffix = res.historyWarning ? ` ${res.historyWarning}` : "";
      const historyRecorded = !res.historyWarning && Boolean(res.historyEntry);
      let note: string;
      if (res.action === "backed-up" && historyRecorded) {
        note = `已将 ${target.locationDisplay}/${target.name} 备份移出${res.backup ? `（备份落点：${res.backup}）` : ""}，可在「历史」页一键恢复。${warningSuffix}`;
      } else if (res.action === "backed-up") {
        note = `已将 ${target.locationDisplay}/${target.name} 备份移出${res.backup ? `（备份落点：${res.backup}，未写入操作历史，请妥善保留该路径）` : ""}。${warningSuffix}`;
      } else if (historyRecorded) {
        note = `已移除软链 ${target.locationDisplay}/${target.name}（外部源目录未改动，可在「历史」页恢复软链）。${warningSuffix}`;
      } else {
        note = `已移除软链 ${target.locationDisplay}/${target.name}（外部源目录未改动）。${warningSuffix}`;
      }
      await onCompleted(note);
      onClose();
    } catch (err) {
      handleForeignError(err);
    } finally {
      setBusyAction(null);
    }
  };

  const badge = info ? FOREIGN_KIND_BADGES[info.kind] : null;

  return (
    <Sheet
      open={true}
      onOpenChange={(open) => {
        if (!open && busyAction === null) onClose();
      }}
    >
      <SheetPopup
        side="right"
        className="sm:max-w-[560px] w-[560px] gap-0 bg-white"
        initialFocus={titleRef}
      >
        <SheetHeader className="border-b border-[#eae8e2]">
          <SheetTitle ref={titleRef} tabIndex={-1} className="flex items-center gap-2 flex-wrap outline-none">
            <span className="font-mono">{target.name}</span>
            {badge && <ToneBadge tone={badge.tone}>{badge.label}</ToneBadge>}
            {info?.adoptable && <ToneBadge tone="ok">可无损接管</ToneBadge>}
          </SheetTitle>
          <SheetDescription>
            所在目录：<code className="path">{target.locationDisplay}</code>
            {info?.declaredName && info.declaredName !== target.name ? ` · 声明名称 ${info.declaredName}` : ""}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-auto p-4 flex flex-col gap-3.5 text-xs">
          {loading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-6">
              <Spinner className="size-4" /> 正在只读扫描外来条目与文件清单…
            </div>
          )}

          <StalePreviewAlert notice={staleNotice} />

          {errorMsg && (
            <Alert variant="error">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>操作失败</AlertTitle>
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          )}

          {info && (
            <>
              <div className="rounded-xl bg-[#faf9f6] border border-[#eae8e2] p-3 flex flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-muted-foreground shrink-0">本地入口</span>
                  <LocalPath
                    display={info.installDir}
                    copyPath={info.installDir}
                    reveal={{ kind: "location", locationId: target.locationId, skillName: target.name }}
                    codeClassName="text-right break-all"
                    className="justify-end"
                  />
                </div>
                {info.linkTarget !== null && (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-muted-foreground shrink-0">软链指向</span>
                      <code className="path text-right break-all">{info.linkTarget}</code>
                    </div>
                    {info.resolvedTarget && info.resolvedTarget !== info.linkTarget && (
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-muted-foreground shrink-0">物理源路径</span>
                        <code className="path text-right break-all">{info.resolvedTarget}</code>
                      </div>
                    )}
                  </>
                )}
                <div className="text-[11px] text-[#5c5a55] pt-1 border-t border-[#eae8e2] flex flex-col gap-1">
                  <div>
                    {info.kind === "foreign-link"
                      ? "接管时将在当前目录创建独立物理副本，外部软链源目录保持 100% 原样不写入回执。"
                      : info.kind === "foreign-dir"
                        ? "接管时将先备份原未纳管目录，再在受管副本内写入 .skill-receipt.json；后续按档同步不会误删此本地技能。"
                        : "此条目无法直接接管为受管副本，可执行「安全备份移除」清理目录异常。"}
                  </div>
                  <div className="text-[#78746c]">
                    备份落点：
                    {info.kind === "foreign-link"
                      ? "接管归档至同级 .skills-previous-links；移除仅解除软链不删源目录"
                      : `接管备份至 ${target.locationDisplay}/.skill-install/backup；移除移至同级 skills-backup-<时间戳>/${target.name}`}
                    {backupRootDisplay ? `（历史日志归档于 ${backupRootDisplay}）` : ""}
                  </div>
                </div>
              </div>

              {!info.adoptable && info.reasons.length > 0 && (
                <Alert variant="warning">
                  <AlertTriangleIcon className="size-4" />
                  <AlertTitle>当前条目不可直接接管</AlertTitle>
                  <AlertDescription>
                    {info.reasons.map((r) => (
                      <div key={r}>{formatForeignBlockReason(r)}</div>
                    ))}
                  </AlertDescription>
                </Alert>
              )}

              {(info.description || info.skillMdText) && (
                <div className="flex flex-col gap-1.5">
                  <div className="sec-title">SKILL.md 摘要与预览</div>
                  {info.description && (
                    <p className="text-[13px] leading-relaxed text-[#2c2b28]">{info.description}</p>
                  )}
                  {info.skillMdText && (
                    <div>
                      <button
                        type="button"
                        className="text-xs text-[#5c5a55] hover:text-[#1a1918] underline underline-offset-2"
                        onClick={() => setShowFullMd((v) => !v)}
                      >
                        {showFullMd ? "收起 SKILL.md 原文" : "展开查看 SKILL.md 原文"}
                        {info.skillMdTruncated ? "（前 64 KiB）" : ""}
                      </button>
                      {showFullMd && (
                        <pre className="mt-2 rounded-lg bg-[#faf9f6] border border-[#eae8e2] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words max-h-64 overflow-auto text-[#2c2b28]">
                          {info.skillMdText}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              )}

              {info.files.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div className="sec-title">
                    文件清单（{info.files.length} 个文件 · 共 {formatByteCount(info.totalBytes)}）
                  </div>
                  <div className="rounded-xl border border-[#eae8e2] divide-y divide-[#f0efe9] max-h-56 overflow-auto bg-white">
                    {info.files.map((f) => (
                      <div key={f.path} className="px-3 py-1.5 flex items-center justify-between gap-2">
                        <code className="path break-all text-[#1a1918]">{f.path}</code>
                        <span className="shrink-0 text-[11px] text-muted-foreground font-mono">
                          {formatByteCount(f.size)} · {f.sha256.slice(0, 8)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <SheetFooter className="border-t border-[#eae8e2] flex-row items-center justify-end flex-wrap gap-2">
          <Button variant="ghost" disabled={busyAction !== null} onClick={onClose}>
            关闭
          </Button>
          {info && info.kind !== "absent" && info.kind !== "managed" && (
            <Button
              variant="outline"
              className="border-[#e5a4a0] text-[#b42318] hover:bg-[#fef2f2]"
              disabled={loading || busyAction !== null}
              onClick={() => void handleRemove()}
            >
              {busyAction === "remove" ? <Spinner className="size-3.5" /> : <Trash2Icon className="size-3.5" />}
              安全备份移除
            </Button>
          )}
          {info?.adoptable && (
            <Button disabled={loading || busyAction !== null} onClick={() => void handleAdopt()}>
              {busyAction === "adopt" ? <Spinner className="size-3.5" /> : <DownloadIcon className="size-3.5" />}
              接管为独立副本
            </Button>
          )}
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}

function formatCollisionReason(col: ExternalDoctorCollision): string {
  if (col.kind === "builtin") {
    return `${col.name} 与本仓内置/委托技能（${col.builtInName ?? col.name}）重名冲突`;
  }
  if (col.kind === "duplicate-in-source") {
    return `${col.name} 在当前外部源内出现重复技能标识`;
  }
  return `${col.name} 在目标目录 ${col.targetDisplay ?? col.target ?? ""} 已被其他来源占用（${col.existingSource ?? "未知来源"}）`;
}

export function ExternalSourceSheet({
  selectedAgents,
  model,
  onClose,
  onApplied,
}: {
  selectedAgents: string[];
  model: WorkspaceModel;
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const [sourceInput, setSourceInput] = useState("");
  const [refInput, setRefInput] = useState("");
  const [skillsInput, setSkillsInput] = useState("");
  const [scopeMode, setScopeMode] = useState<"global" | "project">("global");
  const [projectDirInput, setProjectDirInput] = useState("");
  const [preview, setPreview] = useState<ExternalSourcePreviewResponse | null>(null);
  const [installedRes, setInstalledRes] = useState<ExternalSourceAddResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  const buildPayload = () => {
    const skills = skillsInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      source: sourceInput.trim(),
      ...(refInput.trim() ? { ref: refInput.trim() } : {}),
      ...(skills.length > 0 ? { skills } : {}),
      ...(scopeMode === "project"
        ? { projectDir: projectDirInput.trim() }
        : { agentIds: selectedAgents }),
    };
  };

  const resetPreview = () => {
    setPreview(null);
    setInstalledRes(null);
    setErrorMsg(null);
    setStaleNotice(null);
  };

  const handleRunPreview = async (keepStaleNotice = false) => {
    if (!sourceInput.trim()) {
      setErrorMsg("请输入外部技能源（owner/repo、Git URL、本地文件夹路径或 .zip/.skill 文件路径）");
      return;
    }
    if (scopeMode === "project" && !projectDirInput.trim()) {
      setErrorMsg("选择项目作用域时，请填写目标项目根目录路径");
      return;
    }
    if (scopeMode === "global" && selectedAgents.length === 0) {
      setErrorMsg("全局作用域下请先在右上角勾选至少 1 个目标 Agent");
      return;
    }
    setLoadingPreview(true);
    setErrorMsg(null);
    if (!keepStaleNotice) setStaleNotice(null);
    setInstalledRes(null);
    try {
      const res = await api.previewExternalSource(buildPayload());
      setPreview(res);
    } catch (err) {
      setPreview(null);
      setErrorMsg((err as Error).message);
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleConfirmInstall = async () => {
    if (!preview || preview.doctor.blocked || !preview.ok) return;
    setInstalling(true);
    setErrorMsg(null);
    setStaleNotice(null);
    try {
      const res = await api.addExternalSource({
        ...buildPayload(),
        preview: preview.preview,
      });
      setInstalledRes(res);
      try {
        await onApplied();
      } catch {
      }
    } catch (err) {
      if (isStalePreviewApiError(err)) {
        setStaleNotice(STALE_PREVIEW_NOTICE);
        await handleRunPreview(true);
        return;
      }
      if (err instanceof ApiError && err.doctor && preview) {
        setPreview({ ...preview, ok: false, blocked: err.doctor.blocked, doctor: err.doctor });
      }
      setErrorMsg(isInstallerConflictApiError(err) ? formatInstallerConflictMessage(err) : (err as Error).message);
    } finally {
      setInstalling(false);
    }
  };

  const busy = loadingPreview || installing;
  const doctor = (installedRes ?? preview)?.doctor ?? null;
  const displayedTargets = (installedRes ?? preview)?.targets ?? [];

  const installOutcome = useMemo(() => {
    if (!installedRes) return null;
    const failedTargets = installedRes.targets.filter((t) => !t.ok || Boolean(t.error));
    const sourceSkipDetails = installedRes.targets.flatMap((t) => [
      ...t.skippedSource.map((name) => `${t.display} · ${name} · 来源错误跳过`),
      ...t.skipped
        .filter((s) => s.kind === "source" && !t.skippedSource.includes(s.name))
        .map((s) => `${t.display} · ${s.name} · ${formatSkipReason(s.reason)}`),
    ]);
    const otherSkipDetails = installedRes.targets.flatMap((t) => {
      const detailedNames = new Set(t.skipped.map((s) => s.name));
      const rows = t.skipped
        .filter((s) => s.kind !== "source")
        .map((s) => `${t.display} · ${s.name} · ${formatSkipReason(s.reason)}`);
      for (const name of t.skippedConflict) {
        if (!detailedNames.has(name)) rows.push(`${t.display} · ${name} · 受保护跳过`);
      }
      return rows;
    });
    const wroteCount = installedRes.targets.reduce(
      (acc, t) => acc + t.created.length + t.repaired.length,
      0,
    );
    const hasFailure =
      !installedRes.ok || installedRes.blocked || failedTargets.length > 0 || sourceSkipDetails.length > 0;
    const hasWarning = !hasFailure && (otherSkipDetails.length > 0 || Boolean(installedRes.historyWarning));
    const isUnchanged = !hasFailure && !hasWarning && wroteCount === 0;
    let variant: "error" | "warning" | "info" = "info";
    let title = "外部技能安装完成";
    if (hasFailure) {
      variant = "error";
      title = wroteCount > 0 ? "外部技能部分安装失败" : "外部技能安装失败";
    } else if (hasWarning) {
      variant = "warning";
      title = wroteCount > 0 ? "外部技能部分完成（存在跳过项）" : "未写入新副本（全部跳过）";
    } else if (isUnchanged) {
      title = "外部技能已就绪（无新增写入）";
    }
    return {
      failedTargets,
      sourceSkipDetails,
      otherSkipDetails,
      wroteCount,
      hasFailure,
      hasWarning,
      isUnchanged,
      variant,
      title,
    };
  }, [installedRes]);

  return (
    <Sheet
      open={true}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <SheetPopup
        side="right"
        className="sm:max-w-[640px] w-[640px] gap-0 bg-white"
        initialFocus={titleRef}
      >
        <SheetHeader className="border-b border-[#eae8e2]">
          <SheetTitle ref={titleRef} tabIndex={-1} className="outline-none">
            添加外部技能源与安装前体检
          </SheetTitle>
          <SheetDescription>
            支持 GitHub <code className="path">owner/repo</code>、完整 Git URL、本机目录与{" "}
            <code className="path">.zip</code> / <code className="path">.skill</code>{" "}
            归档包；远端提交缓存于用户目录，绝不污染本仓工作树。
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-auto p-4 flex flex-col gap-3.5 text-xs">
          <div className="rounded-xl border border-[#e5e3dc] bg-[#faf9f6] p-3.5 flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label className="font-medium text-[#1a1918]">
                外部技能源地址或本地路径 <span className="text-[#c83e37]">*</span>
              </label>
              <Input
                value={sourceInput}
                disabled={busy || Boolean(installedRes)}
                onChange={(e) => {
                  setSourceInput(e.target.value);
                  resetPreview();
                }}
                placeholder="例如: owner/repo、https://github.com/org/skills.git、D:\skills\my-pack 或 ./demo.skill"
                className="h-9 bg-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <label className="font-medium text-[#1a1918]">Git 引用（可选 --ref）</label>
                <Input
                  value={refInput}
                  disabled={busy || Boolean(installedRes)}
                  onChange={(e) => {
                    setRefInput(e.target.value);
                    resetPreview();
                  }}
                  placeholder="分支、Tag 或 Commit SHA（默认 HEAD）"
                  className="h-8 bg-white"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-medium text-[#1a1918]">指定子技能（可选 --skill）</label>
                <Input
                  value={skillsInput}
                  disabled={busy || Boolean(installedRes)}
                  onChange={(e) => {
                    setSkillsInput(e.target.value);
                    resetPreview();
                  }}
                  placeholder="逗号分隔，留空则安装源内全部技能"
                  className="h-8 bg-white"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="font-medium text-[#1a1918]">写入作用域</label>
              <Tabs
                value={scopeMode}
                onValueChange={(val) => {
                  if (!busy && !installedRes) {
                    setScopeMode(val as "global" | "project");
                    resetPreview();
                  }
                }}
              >
                <TabsList className="bg-[#e8e6df]">
                  <TabsTrigger value="global" disabled={busy || Boolean(installedRes)}>
                    全局已选 Agent（{selectedAgents.length} 个 · {model.targets.length} 处）
                  </TabsTrigger>
                  <TabsTrigger value="project" disabled={busy || Boolean(installedRes)}>
                    指定项目 .agents/skills
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              {scopeMode === "project" ? (
                <Input
                  value={projectDirInput}
                  disabled={busy || Boolean(installedRes)}
                  onChange={(e) => {
                    setProjectDirInput(e.target.value);
                    resetPreview();
                  }}
                  placeholder="输入目标项目根目录绝对路径（将写入 <项目>/.agents/skills）"
                  className="h-8 bg-white mt-1"
                />
              ) : (
                <div className="text-[11px] text-muted-foreground">
                  覆盖宿主：{formatAgentNames(selectedAgents, model.agentById) || "未选择"}
                </div>
              )}
            </div>

            {!installedRes && (
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="outline"
                  className="bg-white"
                  disabled={busy}
                  onClick={() => void handleRunPreview()}
                >
                  {loadingPreview ? <Spinner className="size-3.5" /> : null}
                  1. 体检预览
                </Button>
              </div>
            )}
          </div>

          <StalePreviewAlert notice={staleNotice} />

          {errorMsg && (
            <Alert variant="error">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>体检或安装异常</AlertTitle>
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          )}

          {installedRes && installOutcome && (
            <Alert variant={installOutcome.variant}>
              {installOutcome.hasFailure || installOutcome.hasWarning ? (
                <AlertTriangleIcon className="size-4" />
              ) : installOutcome.isUnchanged ? (
                <InfoIcon className="size-4" />
              ) : (
                <CheckIcon className="size-4" />
              )}
              <AlertTitle>{installOutcome.title}</AlertTitle>
              <AlertDescription className="break-all">
                <div>
                  {installedRes.installedSkills.length > 0 ? (
                    <>
                      来源 <b>{installedRes.source.label}</b>
                      {installedRes.source.commit ? ` (${installedRes.source.commit.slice(0, 10)})` : ""}
                      ，已安装技能：
                      <code className="path ml-1">{installedRes.installedSkills.join(", ")}</code>
                      {installOutcome.wroteCount > 0 ? `（写入 ${installOutcome.wroteCount} 处）` : ""}。
                    </>
                  ) : (
                    <>
                      来源 <b>{installedRes.source.label}</b> 未成功安装任何外部技能。
                    </>
                  )}
                </div>
                {installOutcome.failedTargets.map((t) => (
                  <div key={`fail:${t.key}`}>
                    {t.display} · {t.error || "目录操作失败"}
                  </div>
                ))}
                {installOutcome.sourceSkipDetails.map((line) => (
                  <div key={`src:${line}`}>{line}</div>
                ))}
                {installOutcome.otherSkipDetails.map((line) => (
                  <div key={`skip:${line}`}>{line}</div>
                ))}
                {installedRes.historyWarning && <div>{installedRes.historyWarning}</div>}
              </AlertDescription>
            </Alert>
          )}

          {preview && doctor && (
            <div className="flex flex-col gap-3">
              <div className="rounded-xl border border-[#e5e3dc] bg-white p-3.5 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-[13px] text-[#1a1918]">安装前静态体检报告</span>
                    {doctor.blocked ? (
                      <ToneBadge tone="bad">阻断 ({doctor.summary.blockers})</ToneBadge>
                    ) : doctor.status === "warn" ? (
                      <ToneBadge tone="warn">存在兼容/执行提示 ({doctor.summary.warnings})</ToneBadge>
                    ) : (
                      <ToneBadge tone="ok">全部通过</ToneBadge>
                    )}
                  </div>
                  <span className="text-[11px] text-muted-foreground font-mono">
                    {preview.source.kind.toUpperCase()}
                    {preview.source.commit ? ` · ${preview.source.commit.slice(0, 12)}` : ""}
                  </span>
                </div>

                {doctor.collisions.length > 0 && (
                  <Alert variant="error">
                    <AlertTriangleIcon className="size-4" />
                    <AlertTitle>重名冲突阻断（安装前已拦截，目标零写入）</AlertTitle>
                    <AlertDescription>
                      {doctor.collisions.map((c) => (
                        <div key={`${c.kind}:${c.name}:${c.target ?? ""}`}>{formatCollisionReason(c)}</div>
                      ))}
                    </AlertDescription>
                  </Alert>
                )}

                <div className="flex flex-col gap-1.5">
                  <div className="sec-title">① SKILL.md 元数据校验 ({doctor.skills.length} 个候选技能)</div>
                  {doctor.skills.map((sk) => (
                    <div
                      key={sk.name}
                      className="rounded-lg bg-[#faf9f6] border border-[#eae8e2] px-2.5 py-2 flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <code className="path font-semibold text-[#1a1918]">{sk.name}</code>
                          {sk.subdir !== "." && (
                            <span className="text-[11px] text-muted-foreground">({sk.subdir})</span>
                          )}
                        </div>
                        {sk.frontmatter.errors.length > 0 ? (
                          <ToneBadge tone="bad">SKILL.md 阻断</ToneBadge>
                        ) : sk.frontmatter.valid ? (
                          <ToneBadge tone="ok">元数据合法</ToneBadge>
                        ) : (
                          <ToneBadge tone="warn">元数据缺失字段</ToneBadge>
                        )}
                      </div>
                      {sk.frontmatter.description && (
                        <div className="text-[11.5px] text-[#57544f] line-clamp-2">
                          {sk.frontmatter.description}
                        </div>
                      )}
                      {sk.frontmatter.errors.map((e) => (
                        <div key={e} className="text-[11px] text-[#c83e37]">
                          ✗ {e}
                        </div>
                      ))}
                      {sk.frontmatter.warnings.map((w) => (
                        <div key={w} className="text-[11px] text-[#b45309]">
                          ! {w}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="sec-title">
                    ② 跨平台宿主私有工具名扫描 ({doctor.toolNameWarnings.length})
                  </div>
                  {doctor.toolNameWarnings.length === 0 ? (
                    <div className="text-[11.5px] text-muted-foreground">
                      未检出硬编码的单一宿主私有工具名。
                    </div>
                  ) : (
                    <div className="rounded-lg border border-[#fde68a] bg-[#fffbeb] p-2.5 flex flex-col gap-1 max-h-36 overflow-auto">
                      {doctor.toolNameWarnings.map((w, idx) => (
                        <div key={`${w.skill ?? ""}:${w.file}:${w.line}:${w.tool}:${idx}`} className="text-[11px] text-[#92400e]">
                          <code className="path">
                            {w.skill ? `${w.skill}/` : ""}
                            {w.file}:{w.line}
                          </code>{" "}
                          使用了 <b>{w.harness}</b> 私有工具 <code className="path">{w.tool}</code>（跨宿主运行可能降级）
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="sec-title">
                    ③ 可执行脚本与二进制清单 ({doctor.executables.length})
                  </div>
                  {doctor.executables.length === 0 ? (
                    <div className="text-[11.5px] text-muted-foreground">纯文档技能，未携带脚本或二进制文件。</div>
                  ) : (
                    <div className="rounded-lg border border-[#eae8e2] divide-y divide-[#f0efe9] max-h-36 overflow-auto">
                      {doctor.executables.map((ex) => (
                        <div
                          key={`${ex.skill ?? ""}:${ex.path}`}
                          className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <code className="path break-all text-[#1a1918]">
                            {ex.skill ? `${ex.skill}/` : ""}
                            {ex.path}
                          </code>
                          <ToneBadge tone={ex.kind === "binary" ? "warn" : "info"}>
                            {ex.kind === "binary" ? "二进制" : "脚本"} · {ex.format}
                          </ToneBadge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {(installedRes || !doctor.blocked) && displayedTargets.length > 0 && (
                <div className="rounded-xl border border-[#e5e3dc] bg-white p-3.5 flex flex-col gap-2">
                  <div className="sec-title">
                    {installedRes ? `安装目标明细 (${displayedTargets.length} 处)` : `目标写入预览 (${displayedTargets.length} 处)`}
                  </div>
                  {displayedTargets.map((t) => (
                    <div key={t.key} className="flex flex-col gap-1 border-b border-[#f0efe9] last:border-b-0 pb-1.5 last:pb-0">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <code className="path font-medium text-[#1a1918] break-all">{t.display}</code>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {(!t.ok || t.error) && <ToneBadge tone="bad">失败</ToneBadge>}
                          {t.created.length > 0 && <ToneBadge tone="ok">+{t.created.length} 新建</ToneBadge>}
                          {t.repaired.length > 0 && <ToneBadge tone="info">↻{t.repaired.length} 更新</ToneBadge>}
                          {t.kept.length > 0 && <ToneBadge tone="muted">{t.kept.length} 已同步</ToneBadge>}
                          {t.skippedConflict.length > 0 && (
                            <ToneBadge tone="bad">{t.skippedConflict.length} 受保护跳过</ToneBadge>
                          )}
                          {t.skippedSource.length > 0 && (
                            <ToneBadge tone="warn">{t.skippedSource.length} 来源错误跳过</ToneBadge>
                          )}
                        </div>
                      </div>
                      {(!t.ok || t.error) && (
                        <div className="text-[11px] text-[#c83e37] break-all">
                          错误：{t.error || "目录操作失败"}
                        </div>
                      )}
                      {t.skipped.map((item) => (
                        <div key={`${t.key}:${item.name}`} className="text-[11px] text-[#b45309] break-all">
                          {item.name} · {formatSkipReason(item.reason)}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <SheetFooter className="border-t border-[#eae8e2] flex-row items-center justify-end gap-2">
          {installedRes ? (
            <Button onClick={onClose}>完成</Button>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={onClose}>
                取消
              </Button>
              <Button
                disabled={busy || !preview || preview.doctor.blocked || !preview.ok}
                onClick={() => void handleConfirmInstall()}
              >
                {installing ? <Spinner className="size-3.5" /> : <DownloadIcon className="size-3.5" />}
                2. 确认安装
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}

export function SavePresetDialog({
  open,
  initialSkills,
  onClose,
  onSaved,
}: {
  open: boolean;
  initialSkills: string[];
  onClose: () => void;
  onSaved: (historyWarning?: string | null) => Promise<void>;
}) {
  const [presetId, setPresetId] = useState("");
  const [title, setTitle] = useState("");
  const [blurb, setBlurb] = useState("");
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPresetId("");
      setTitle("");
      setBlurb("");
      setErrorMsg(null);
    }
  }, [open]);

  const handleSave = async () => {
    if (!presetId.trim()) {
      setErrorMsg("请填写预设英文标识 ID（例如: my-daily-pack）");
      return;
    }
    if (!title.trim()) {
      setErrorMsg("请填写预设显示名称");
      return;
    }
    if (initialSkills.length === 0) {
      setErrorMsg("当前没有可保存的技能，请先勾选或安装至少 1 个技能");
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await api.savePreset({
        id: presetId.trim(),
        title: title.trim(),
        blurb: blurb.trim(),
        skills: initialSkills,
      });
      await onSaved(res.historyWarning ?? null);
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogPopup className="sm:max-w-[520px] bg-white">
        <DialogHeader>
          <DialogTitle>保存为自定义预设组</DialogTitle>
          <DialogDescription>
            保存在本机 <code className="path">~/.parking-agents/presets.json</code>，支持一键复现与随配置清单导出。
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-3 text-xs">
          {errorMsg && (
            <Alert variant="error">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>保存失败</AlertTitle>
              <AlertDescription>{errorMsg}</AlertDescription>
            </Alert>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="flex flex-col gap-1">
              <label className="font-medium text-[#1a1918]">
                预设标识 ID <span className="text-[#c83e37]">*</span>
              </label>
              <Input
                value={presetId}
                disabled={saving}
                onChange={(e) => setPresetId(e.target.value)}
                placeholder="例如: my-daily-pack"
                className="h-8 bg-white font-mono"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="font-medium text-[#1a1918]">
                显示名称 <span className="text-[#c83e37]">*</span>
              </label>
              <Input
                value={title}
                disabled={saving}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如: 我的主力工作台"
                className="h-8 bg-white"
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="font-medium text-[#1a1918]">场景说明（可选）</label>
            <Input
              value={blurb}
              disabled={saving}
              onChange={(e) => setBlurb(e.target.value)}
              placeholder="简述该预设适用的工作场景"
              className="h-8 bg-white"
            />
          </div>
          <div className="rounded-lg border border-[#eae8e2] bg-[#faf9f6] p-2.5 flex flex-col gap-1.5">
            <div className="font-medium text-[#1a1918]">包含技能 ({initialSkills.length})</div>
            <div className="flex flex-wrap gap-1 max-h-28 overflow-auto">
              {initialSkills.map((name) => (
                <span key={name} className="preview-chip">
                  {name}
                </span>
              ))}
            </div>
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="ghost" size="sm" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button size="sm" disabled={saving || initialSkills.length === 0} onClick={() => void handleSave()}>
            {saving ? <Spinner className="size-3.5" /> : null}
            保存预设
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function PresetApplySheet({
  preset,
  selectedAgents,
  model,
  onClose,
  onApplied,
}: {
  preset: SkillPreset;
  selectedAgents: string[];
  model: WorkspaceModel;
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"fill" | "refresh" | "sync">("fill");
  const [installMode, setInstallMode] = useInstallMode();
  const [preview, setPreview] = useState<PresetApplyResponse | null>(null);
  const [retry, setRetry] = useState(0);
  const [appliedRes, setAppliedRes] = useState<PresetApplyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (appliedRes) return;
    setPreview(null);
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    api
      .applyPreset({
        id: preset.id,
        agentIds: selectedAgents,
        sync: mode === "sync",
        fillMissing: mode === "fill",
        installMode,
        dryRun: true,
      })
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch((err: Error) => {
        if (active) {
          setPreview(null);
          setErrorMsg(`预检失败：${err.message}`);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [preset.id, selectedAgents, mode, installMode, appliedRes, retry]);

  const handleConfirm = async () => {
    if (!preview?.preview || !summary?.canSubmit) return;
    setInstalling(true);
    setErrorMsg(null);
    setStaleNotice(null);
    try {
      const res = await api.applyPreset({
        id: preset.id,
        agentIds: selectedAgents,
        sync: mode === "sync",
        fillMissing: mode === "fill",
        installMode,
        dryRun: false,
        preview: preview.preview,
      });
      setPreview(null);
      setAppliedRes(res);
      try {
        await onApplied();
      } catch {
      }
    } catch (err) {
      if (isStalePreviewApiError(err)) {
        setPreview(null);
        setStaleNotice(STALE_PREVIEW_NOTICE);
        setRetry((n) => n + 1);
        return;
      }
      setErrorMsg(confirmationError(err));
      if (!isDeterministicPreWriteError(err)) {
        setPreview(null);
        try {
          await onApplied();
        } catch {
        }
      }
    } finally {
      setInstalling(false);
    }
  };

  const shown = appliedRes ?? preview;
  const summary = shown ? summarizeInstallation(shown) : null;
  const totalChanges = summary?.completed ?? 0;

  return (
    <Sheet
      open={true}
      onOpenChange={(open) => {
        if (!open && !installing) onClose();
      }}
    >
      <SheetPopup
        side="right"
        className="sm:max-w-[580px] w-[580px] gap-0 bg-white"
        initialFocus={titleRef}
      >
        <SheetHeader className="border-b border-[#eae8e2]">
          <SheetTitle ref={titleRef} tabIndex={-1} className="flex items-center gap-2 flex-wrap outline-none">
            <span>按预设安装 · {preset.title}</span>
            <ToneBadge tone={preset.builtin ? "rec" : "info"}>
              {preset.builtin ? "内置预设" : "自定义预设"}
            </ToneBadge>
          </SheetTitle>
          <SheetDescription>
            预设包含 {preset.skillCount} 个技能。已选 {selectedAgents.length} 个 Agent（
            {formatAgentNames(selectedAgents, model.agentById) || "未选择"}）。共享目录只计一次。
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-auto p-4 flex flex-col gap-3 text-xs">
          {!appliedRes && (
            <fieldset className="rounded-xl border border-[#e5e3dc] bg-[#faf9f6] p-3 grid gap-2" disabled={loading || installing}>
              <legend className="px-1 font-medium">应用方式</legend>
              {([
                ["fill", "仅补齐缺少的副本", "保留已安装的副本及本地改动。"],
                ["refresh", "补齐并更新已有副本", "更新来源已变化的副本，跳过本地改动。"],
                ["sync", "整组对齐", "同时移除预设以外、没有本地改动的受管副本。"],
              ] as const).map(([value, label, description]) => (
                <label key={value} className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="preset-mode"
                    checked={mode === value}
                    onChange={() => {
                      setStaleNotice(null);
                      setMode(value);
                    }}
                  />
                  <span>
                    <span className="font-medium">{label}</span>
                    <span className="block text-muted-foreground mt-0.5">{description}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {!appliedRes && (
            <InstallModeField
              value={installMode}
              onChange={(next) => {
                setStaleNotice(null);
                setInstallMode(next);
              }}
              disabled={installing}
            />
          )}

          <div className="rounded-xl border border-[#eae8e2] bg-white p-3 flex flex-col gap-1.5">
            <div className="sec-title">预设成员技能 ({preset.skills.length})</div>
            <div className="flex flex-wrap gap-1">
              {preset.skills.map((name) => (
                <span key={name} className="preview-chip">
                  {name}
                </span>
              ))}
            </div>
          </div>

          {loading && !appliedRes && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
              <Spinner className="size-4" /> 正在生成去重安装预览…
            </div>
          )}

          <StalePreviewAlert notice={staleNotice} />

          {errorMsg && (
            <Alert variant="error">
              <AlertTriangleIcon className="size-4" />
              <AlertTitle>预设操作异常</AlertTitle>
              <AlertDescription>{errorMsg}</AlertDescription>
              <Button
                disabled={installing}
                onClick={() => {
                  setStaleNotice(null);
                  setRetry((n) => n + 1);
                }}
              >
                重新预览
              </Button>
            </Alert>
          )}

          {summary && <InstallationResult summary={summary} successTitle="预设应用完成" />}
          {shown?.targets.map((t) => (
            <div
              key={t.key}
              className="rounded-xl border border-[#e5e3dc] bg-white p-3 flex items-center justify-between gap-2 flex-wrap"
            >
              <code className="path font-semibold text-[#1a1918]">{t.display}</code>
              {t.created.length > 0 && <span className="break-all">补齐 {t.created.join("、")}</span>}
              <FileChanges changes={t.changes} />
              <div className="flex items-center gap-1.5 flex-wrap">
                <TopologyNotes target={t} />
                {t.created.length > 0 && <ToneBadge tone="ok">+{t.created.length} 新建</ToneBadge>}
                {t.repaired.length > 0 && <ToneBadge tone="info">↻{t.repaired.length} 更新</ToneBadge>}
                {t.removed.length > 0 && <ToneBadge tone="warn">-{t.removed.length} 移除</ToneBadge>}
                {t.kept.length > 0 && <ToneBadge tone="muted">{t.kept.length} 已就绪</ToneBadge>}
              </div>
            </div>
          ))}
        </div>

        <SheetFooter className="border-t border-[#eae8e2] flex-row items-center justify-end gap-2">
          {appliedRes ? (
            <Button onClick={onClose}>完成</Button>
          ) : (
            <>
              <Button variant="ghost" disabled={installing} onClick={onClose}>
                取消
              </Button>
              <Button
                disabled={loading || installing || !summary?.canSubmit}
                onClick={() => void handleConfirm()}
              >
                {installing ? <Spinner className="size-3.5" /> : <DownloadIcon className="size-3.5" />}
                {!summary || summary.failed ? "确认安装预设" : totalChanges === 0 ? "无可执行变更" : `确认安装预设 · ${totalChanges} 项变更`}
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}

export function ProfileSheet({
  selectedSkills,
  selectedAgents,
  model,
  onClose,
  onApplied,
}: {
  selectedSkills: string[];
  selectedAgents: string[];
  model: WorkspaceModel;
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const [tab, setTab] = useState<"export" | "import">("export");
  const [exportScope, setExportScope] = useState<"installed" | "selected">(
    selectedSkills.length > 0 ? "selected" : "installed",
  );
  const [exportRes, setExportRes] = useState<ProfileExportResponse | null>(null);
  const [loadingExport, setLoadingExport] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);

  const [importText, setImportText] = useState("");
  const [installMode, setInstallMode] = useInstallMode();
  const [scopeMode, setScopeMode] = useState<"global" | "project">("global");
  const [projectDirInput, setProjectDirInput] = useState("");
  const [importPreview, setImportPreview] = useState<ProfileImportResponse | null>(null);
  const [importedRes, setImportedRes] = useState<ProfileImportResponse | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const [loadingImportPreview, setLoadingImportPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importErr, setImportErr] = useState<string | null>(null);
  const [importStaleNotice, setImportStaleNotice] = useState<string | null>(null);

  const { copied, copy } = useCopyFeedback();
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const previewSeqRef = useRef(0);
  const exportSkillsKey = exportScope === "selected" ? selectedSkills.join("\0") : "";

  useEffect(() => {
    if (tab !== "export") return;
    let active = true;
    setLoadingExport(true);
    setExportErr(null);
    setExportRes(null);
    const skills = exportSkillsKey ? exportSkillsKey.split("\0") : [];
    const body = exportScope === "selected" && skills.length > 0 ? { skills } : {};
    api
      .exportProfile(body)
      .then((res) => {
        if (active) setExportRes(res);
      })
      .catch((err: Error) => {
        if (active) {
          setExportRes(null);
          setExportErr(err.message);
        }
      })
      .finally(() => {
        if (active) setLoadingExport(false);
      });
    return () => {
      active = false;
    };
  }, [tab, exportScope, exportSkillsKey]);

  const handleDownloadJson = () => {
    if (!exportRes) return;
    const blob = new Blob([exportRes.json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "skills-profile.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const resetImportPreview = () => {
    previewSeqRef.current += 1;
    setReadingFile(false);
    setLoadingImportPreview(false);
    setImportPreview(null);
    setImportedRes(null);
    setImportErr(null);
    setImportStaleNotice(null);
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    const seq = ++previewSeqRef.current;
    setReadingFile(true);
    setLoadingImportPreview(false);
    setImportPreview(null);
    setImportedRes(null);
    setImportErr(null);
    setImportStaleNotice(null);
    try {
      const text = await file.text();
      if (previewSeqRef.current !== seq) return;
      setImportText(text);
    } catch (err) {
      if (previewSeqRef.current !== seq) return;
      setImportErr(`读取文件失败: ${(err as Error).message}`);
    } finally {
      if (previewSeqRef.current === seq) setReadingFile(false);
    }
  };

  const buildImportPayload = (dryRun: boolean) => ({
    profile: importText.trim(),
    installMode,
    dryRun,
    ...(scopeMode === "project"
      ? { projectDir: projectDirInput.trim() }
      : { agentIds: selectedAgents }),
  });

  const handleRunImportPreview = async (keepStaleNotice = false) => {
    if (!importText.trim()) {
      setImportErr("请先上传或粘贴 skills-profile.json / skills-lock.json 内容");
      return;
    }
    if (scopeMode === "project" && !projectDirInput.trim()) {
      setImportErr("选择项目作用域时，请填写目标项目根目录路径");
      return;
    }
    if (scopeMode === "global" && selectedAgents.length === 0) {
      setImportErr("全局作用域下请先勾选至少 1 个目标 Agent");
      return;
    }
    const seq = ++previewSeqRef.current;
    setLoadingImportPreview(true);
    setImportErr(null);
    if (!keepStaleNotice) setImportStaleNotice(null);
    setImportedRes(null);
    try {
      const res = await api.importProfile(buildImportPayload(true));
      if (previewSeqRef.current !== seq) return;
      setImportPreview(res);
    } catch (err) {
      if (previewSeqRef.current !== seq) return;
      setImportPreview(null);
      setImportErr(`预检失败：${(err as Error).message}`);
    } finally {
      if (previewSeqRef.current === seq) setLoadingImportPreview(false);
    }
  };

  const importResponse = importedRes ?? importPreview;
  const importSummary = importResponse ? summarizeInstallation(importResponse) : null;

  const handleConfirmImport = async () => {
    if (!importPreview?.preview || !importSummary?.canSubmit) return;
    setImporting(true);
    setImportErr(null);
    setImportStaleNotice(null);
    try {
      const res = await api.importProfile({
        ...buildImportPayload(false),
        preview: importPreview.preview,
      });
      setImportPreview(null);
      setImportedRes(res);
      try {
        await onApplied();
      } catch {
      }
    } catch (err) {
      if (isStalePreviewApiError(err)) {
        setImportPreview(null);
        setImportStaleNotice(STALE_PREVIEW_NOTICE);
        await handleRunImportPreview(true);
        return;
      }
      setImportErr(confirmationError(err));
      if (!isDeterministicPreWriteError(err)) {
        setImportPreview(null);
        try {
          await onApplied();
        } catch {
        }
      }
    } finally {
      setImporting(false);
    }
  };

  const busy = loadingExport || readingFile || loadingImportPreview || importing;

  return (
    <Sheet
      open={true}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <SheetPopup
        side="right"
        className="sm:max-w-[650px] w-[650px] gap-0 bg-white"
        initialFocus={titleRef}
      >
        <SheetHeader className="border-b border-[#eae8e2]">
          <SheetTitle ref={titleRef} tabIndex={-1} className="outline-none">
            导出 / 导入可分享配置清单（skills-profile.json）
          </SheetTitle>
          <SheetDescription>
            跨 Windows / macOS 多设备或朋友间一键复现同一套技能组合；自动剔除个人主目录路径与纯本地目录，支持兼容导入社区{" "}
            <code className="path">skills-lock.json</code>。
          </SheetDescription>
          <div className="pt-1.5">
            <Tabs
              value={tab}
              onValueChange={(v) => {
                if (!busy) setTab(v as "export" | "import");
              }}
            >
              <TabsList className="bg-[#e8e6df]">
                <TabsTrigger value="export" disabled={busy}>
                  导出清单 (Export)
                </TabsTrigger>
                <TabsTrigger value="import" disabled={busy}>
                  导入清单 (Import)
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-auto p-4 flex flex-col gap-3.5 text-xs">
          {tab === "export" ? (
            <>
              {selectedSkills.length > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#e5e3dc] bg-[#faf9f6] p-2.5 flex-wrap">
                  <span className="font-medium text-[#1a1918]">导出范围</span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant={exportScope === "selected" ? "default" : "outline"}
                      onClick={() => setExportScope("selected")}
                    >
                      当前勾选技能 ({selectedSkills.length})
                    </Button>
                    <Button
                      size="xs"
                      variant={exportScope === "installed" ? "default" : "outline"}
                      onClick={() => setExportScope("installed")}
                    >
                      本机全部已装受管技能
                    </Button>
                  </div>
                </div>
              )}

              {loadingExport && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
                  <Spinner className="size-4" /> 正在扫描锁定版本并执行隐私脱敏校验…
                </div>
              )}

              {exportErr && (
                <Alert variant="error">
                  <AlertTriangleIcon className="size-4" />
                  <AlertTitle>导出失败</AlertTitle>
                  <AlertDescription>{exportErr}</AlertDescription>
                </Alert>
              )}

              {exportRes && (
                <>
                  <div className="flex items-center gap-2 flex-wrap">
                    <ToneBadge tone="ok">
                      内置技能 {exportRes.profile.builtinSkills.length} 项
                    </ToneBadge>
                    <ToneBadge tone="info">
                      外部锁定 Git 源 {exportRes.profile.externalSources.length} 个
                    </ToneBadge>
                    <ToneBadge tone="muted">
                      自定义预设 {exportRes.profile.presets.length} 个
                    </ToneBadge>
                    <ToneBadge tone="ok">隐私路径零泄露已校验</ToneBadge>
                  </div>

                  {exportRes.excludedLocalItems.length > 0 && (
                    <Alert variant="warning">
                      <AlertTriangleIcon className="size-4" />
                      <AlertTitle>
                        已自动剔除 {exportRes.excludedLocalItems.length} 项不可跨机或含本地路径的条目
                      </AlertTitle>
                      <AlertDescription>
                        {exportRes.excludedLocalItems.map((item) => (
                          <div key={`${item.kind}:${item.name}`}>
                            <code className="path">
                              {item.name}
                              {item.count ? ` ×${item.count}` : ""}
                            </code>{" "}
                            ({item.kind})：{item.reason}
                          </div>
                        ))}
                      </AlertDescription>
                    </Alert>
                  )}

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="sec-title">skills-profile.json 预览</span>
                      <div className="flex items-center gap-1.5">
                        <Button size="xs" variant="outline" onClick={() => copy(exportRes.json)}>
                          <CopyIcon className="size-3" />
                          {copied ? "已复制" : "复制 JSON"}
                        </Button>
                        <Button size="xs" onClick={handleDownloadJson}>
                          <DownloadIcon className="size-3" />
                          下载 skills-profile.json
                        </Button>
                      </div>
                    </div>
                    <pre className="rounded-xl border border-[#eae8e2] bg-[#faf9f6] p-3 font-mono text-[11px] leading-relaxed overflow-auto max-h-[340px] text-[#1a1918]">
                      {exportRes.json}
                    </pre>
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <div className="rounded-xl border border-[#e5e3dc] bg-[#faf9f6] p-3.5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-medium text-[#1a1918]">
                    上传或粘贴配置清单（支持 skills-profile.json 与 skills-lock.json）
                  </span>
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#dad7ce] bg-white px-2.5 py-1 text-xs font-medium text-[#1a1918] hover:bg-[#efede7] cursor-pointer">
                    <UploadIcon className="size-3.5" />
                    选择 JSON 文件
                    <input
                      type="file"
                      accept=".json,application/json"
                      aria-label="上传清单文件"
                      className="sr-only"
                      disabled={busy || Boolean(importedRes)}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        void handleFileUpload(file);
                      }}
                    />
                  </label>
                </div>

                <textarea
                  aria-label="配置清单 JSON"
                  value={importText}
                  disabled={busy || Boolean(importedRes)}
                  onChange={(e) => {
                    setImportText(e.target.value);
                    resetImportPreview();
                  }}
                  rows={7}
                  placeholder='粘贴 skills-profile.json 或 skills-lock.json 内容…'
                  className="w-full rounded-lg border border-[#dedbd3] bg-white p-2.5 font-mono text-[11.5px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1a1918]/15"
                />

                <div className="flex flex-col gap-1.5">
                  <label className="font-medium text-[#1a1918]">导入目标作用域</label>
                  <Tabs
                    value={scopeMode}
                    onValueChange={(v) => {
                      if (!busy && !importedRes) {
                        setScopeMode(v as "global" | "project");
                        resetImportPreview();
                      }
                    }}
                  >
                    <TabsList className="bg-[#e8e6df]">
                      <TabsTrigger value="global" disabled={busy || Boolean(importedRes)}>
                        全局已选 Agent（{selectedAgents.length} 个 · {model.targets.length} 处）
                      </TabsTrigger>
                      <TabsTrigger value="project" disabled={busy || Boolean(importedRes)}>
                        指定项目 .agents/skills
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                  {scopeMode === "project" ? (
                    <Input
                      value={projectDirInput}
                      disabled={busy || Boolean(importedRes)}
                      onChange={(e) => {
                        setProjectDirInput(e.target.value);
                        resetImportPreview();
                      }}
                      placeholder="输入目标项目根目录绝对路径"
                      className="h-8 bg-white mt-1"
                    />
                  ) : (
                    <div className="text-[11px] text-muted-foreground">
                      覆盖宿主：{formatAgentNames(selectedAgents, model.agentById) || "未选择"}
                    </div>
                  )}
                </div>

                {!importedRes && (
                  <InstallModeField
                    value={installMode}
                    disabled={busy}
                    onChange={(next) => {
                      setInstallMode(next);
                      resetImportPreview();
                    }}
                  />
                )}

                {!importedRes && (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      className="bg-white"
                      disabled={busy}
                      onClick={() => void handleRunImportPreview()}
                    >
                      {loadingImportPreview ? <Spinner className="size-3.5" /> : null}
                      1. 预检与预览
                    </Button>
                  </div>
                )}
              </div>

              <StalePreviewAlert notice={importStaleNotice} />

              {importErr && (
                <Alert variant="error">
                  <AlertTriangleIcon className="size-4" />
                  <AlertTitle>清单导入异常</AlertTitle>
                  <AlertDescription>{importErr}</AlertDescription>
                </Alert>
              )}

              {importSummary && <InstallationResult summary={importSummary} successTitle="配置清单导入完成" />}

              {importPreview && (
                <div className="rounded-xl border border-[#e5e3dc] bg-white p-3.5 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[13px] text-[#1a1918]">导入预检报告</span>
                      <ToneBadge tone="muted">{importPreview.format}</ToneBadge>
                      {importSummary?.failed ? (
                        <ToneBadge tone="bad">{importPreview.blocked ? "静态体检阻断" : "预检失败"}</ToneBadge>
                      ) : (
                        <ToneBadge tone="ok">哈希与预检通过</ToneBadge>
                      )}
                    </div>
                  </div>

                  {importPreview.builtinSkills.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <div className="sec-title">内置技能 ({importPreview.builtinSkills.length})</div>
                      <div className="flex flex-wrap gap-1">
                        {importPreview.builtinSkills.map((name) => (
                          <span key={name} className="preview-chip">
                            {name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {importPreview.externalSources.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="sec-title">外部锁定 Git 技能源 ({importPreview.externalSources.length})</div>
                      {importPreview.externalSources.map((src) => (
                        <div
                          key={src.id}
                          className="rounded-lg bg-[#faf9f6] border border-[#eae8e2] px-2.5 py-2 flex items-center justify-between gap-2 flex-wrap"
                        >
                          <div>
                            <span className="font-semibold text-[#1a1918]">{src.source}</span>
                            <span className="text-[11px] text-muted-foreground font-mono ml-2">
                              @ {src.commit.slice(0, 12)}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {src.skills.map((s) => (
                              <span key={s.name} className="preview-chip">
                                {s.name}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {importPreview.doctor.collisions.length > 0 && (
                    <Alert variant="error">
                      <AlertTriangleIcon className="size-4" />
                      <AlertTitle>重名冲突阻断</AlertTitle>
                      <AlertDescription>
                        {importPreview.doctor.collisions.map((c) => (
                          <div key={`${c.kind}:${c.name}:${c.target ?? ""}`}>{formatCollisionReason(c)}</div>
                        ))}
                      </AlertDescription>
                    </Alert>
                  )}

                  {!importPreview.blocked && importPreview.targets.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="sec-title">目标目录明细</div>
                      {importPreview.targets.map((t) => (
                        <div key={t.key} className="flex items-center justify-between gap-2 flex-wrap">
                          <code className="path font-medium text-[#1a1918]">{t.display}</code>
                          <FileChanges changes={t.changes} />
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <TopologyNotes target={t} />
                            {t.created.length > 0 && <ToneBadge tone="ok">+{t.created.length} 新建</ToneBadge>}
                            {t.repaired.length > 0 && <ToneBadge tone="info">↻{t.repaired.length} 更新</ToneBadge>}
                            {t.kept.length > 0 && <ToneBadge tone="muted">{t.kept.length} 已同步</ToneBadge>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <SheetFooter className="border-t border-[#eae8e2] flex-row items-center justify-end gap-2">
          {importedRes ? (
            <Button onClick={onClose}>完成</Button>
          ) : tab === "export" ? (
            <Button variant="outline" onClick={onClose}>
              收起抽屉
            </Button>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={onClose}>
                取消
              </Button>
              <Button
                disabled={busy || !importSummary?.canSubmit}
                onClick={() => void handleConfirmImport()}
              >
                {importing ? <Spinner className="size-3.5" /> : <DownloadIcon className="size-3.5" />}
                2. 确认导入安装
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}
