import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangleIcon,
  BookOpenIcon,
  FileTextIcon,
  HistoryIcon,
  LayersIcon,
  MoreHorizontalIcon,
  RefreshCwIcon,
  SparklesIcon,
  TerminalIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { api } from "./api";
import { InstallationResult, type InstallationSummary } from "./components/InstallationResult";
import { FirstRunOnboarding } from "./components/FirstRunOnboarding";
import {
  AgentTargetPicker,
  CliPreviewDialog,
  ExternalSourceSheet,
  PlanSheet,
  PresetApplySheet,
  ProfileSheet,
  SavePresetDialog,
  SkillDetailSheet,
} from "./components/Overlays";
import { Alert, AlertDescription, AlertTitle } from "./components/ui/alert";
import { Button } from "./components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./components/ui/menu";
import { Spinner } from "./components/ui/spinner";
import { cn } from "./lib/utils";
import { computeWorkspaceModel, type DirectoryIssue } from "./model";
import type { PlanRequestState, PlanVerb, SkillPreset, Snapshot } from "./types";
import { HistoryView } from "./views/HistoryView";
import { LocalStatusView } from "./views/LocalStatusView";
import { PromptsView } from "./views/PromptsView";
import { SkillsCatalogView, SuiteDetailView } from "./views/SkillsCatalogView";

type PageId = "skills" | "status" | "prompts" | "history";

const NAV_ITEMS: { id: PageId; label: string; icon: typeof BookOpenIcon }[] = [
  { id: "skills", label: "技能仓库", icon: BookOpenIcon },
  { id: "status", label: "本机状态", icon: WrenchIcon },
  { id: "prompts", label: "Global Instructions", icon: FileTextIcon },
  { id: "history", label: "历史", icon: HistoryIcon },
];

export function App() {
  const [page, setPage] = useState<PageId>("skills");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selectedAgents, setSelectedAgents] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [activeSuite, setActiveSuite] = useState<{ id: string; query: string } | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedSkills, setSelectedSkills] = useState<Set<string>>(() => new Set());
  const [planReq, setPlanReq] = useState<PlanRequestState | null>(null);
  const [planEpoch, setPlanEpoch] = useState(0);
  const [detailSkill, setDetailSkill] = useState<string | null>(null);
  const [cliOpen, setCliOpen] = useState(false);
  const [externalSourceOpen, setExternalSourceOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [savePresetSkills, setSavePresetSkills] = useState<string[] | null>(null);
  const [activePresetApply, setActivePresetApply] = useState<SkillPreset | null>(null);
  const [onboardingMode, setOnboardingMode] = useState<"auto" | "open" | "closed">("auto");
  const [onboardingEpoch, setOnboardingEpoch] = useState(0);
  const [onboardingDoneNotice, setOnboardingDoneNotice] = useState<InstallationSummary | null>(null);
  const [globalWarning, setGlobalWarning] = useState<string | null>(null);

  const agentsInitRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await api.state();
      setSnapshot(snap);
      if (!agentsInitRef.current) {
        agentsInitRef.current = true;
        setSelectedAgents(snap.defaultAgents);
      }
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const model = useMemo(
    () => (snapshot ? computeWorkspaceModel(snapshot, selectedAgents) : null),
    [snapshot, selectedAgents],
  );

  const openPlan = useCallback((verb: PlanVerb, names: string[], label?: string, options?: Pick<PlanRequestState, "batch" | "set">) => {
    if (verb !== "sync-set" && names.length === 0) return;
    setPlanEpoch((n) => n + 1);
    setPlanReq({ verb, names, label, ...options });
  }, []);

  const handleFixIssue = useCallback(
    async (issue: DirectoryIssue) => {
      const res = await api.fixIssue({
        kind: issue.kind,
        preview: issue.preview,
        locationId: issue.locationId,
        skillName: issue.skillName,
      });
      if (res.historyWarning) setGlobalWarning(res.historyWarning);
      await refresh();
      return res.historyWarning ?? null;
    },
    [refresh],
  );

  const overlayOpen = Boolean(
    planReq ||
      detailSkill ||
      cliOpen ||
      externalSourceOpen ||
      profileOpen ||
      savePresetSkills !== null ||
      activePresetApply !== null,
  );
  const hasSelection = selectedSkills.size > 0;
  const keyStateRef = useRef({ overlayOpen, page, activeSuite, hasSelection, batchMode });

  useEffect(() => {
    keyStateRef.current = { overlayOpen, page, activeSuite, hasSelection, batchMode };
  }, [overlayOpen, page, activeSuite, hasSelection, batchMode]);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const cur = keyStateRef.current;
      if (cur.overlayOpen) return;
      const tag = document.activeElement?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      if (e.key === "/" && cur.page === "skills" && !cur.activeSuite) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        if (cur.hasSelection || cur.batchMode) {
          setSelectedSkills(new Set());
          setBatchMode(false);
        } else if (cur.activeSuite) {
          setActiveSuite(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const currentSuite = useMemo(
    () =>
      activeSuite && snapshot
        ? (snapshot.catalog.suites.find((s) => s.id === activeSuite.id) ?? null)
        : null,
    [activeSuite, snapshot],
  );

  const selectedSkillsList = useMemo(() => [...selectedSkills], [selectedSkills]);
  const hasManagedReceipts = !model?.isFreshInstall;
  const showOnboarding =
    onboardingMode === "open" || (onboardingMode === "auto" && !hasManagedReceipts);

  const issueCount = model?.triageCounts.total ?? 0;

  return (
    <div className="shell">
      <header className="topbar">
        <button
          type="button"
          className="flex items-center gap-2 font-semibold text-[#1a1918] shrink-0"
          onClick={() => {
            setPage("skills");
            setActiveSuite(null);
          }}
        >
          <span className="mark">P</span>
          <span>Parking Skills</span>
        </button>

        <nav className="flex gap-1 ml-2 sm:ml-5 flex-wrap" aria-label="主导航">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={page === id ? "page" : undefined}
              className={cn("navbtn", page === id && "navbtn-active")}
              onClick={() => {
                setPage(id);
                if (id === "skills") setActiveSuite(null);
              }}
            >
              <Icon className="size-3.5" />
              {label}
              {id === "status" && issueCount > 0 && <span className="navbadge">{issueCount}</span>}
            </button>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {snapshot && model && (
            <>
              <Button
                variant="outline"
                size="sm"
                aria-expanded={page === "skills" && !activeSuite && showOnboarding}
                className="h-8 rounded-lg border-[#e2dfd7] bg-white hover:bg-[#efede7] text-[#1a1918] text-xs px-2.5 gap-1"
                onClick={() => {
                  if (page === "skills" && !activeSuite && showOnboarding) {
                    setOnboardingMode("closed");
                  } else {
                    setPage("skills");
                    setActiveSuite(null);
                    setOnboardingDoneNotice(null);
                    setOnboardingEpoch((n) => n + 1);
                    setOnboardingMode("open");
                  }
                }}
              >
                <SparklesIcon className="size-3.5 text-[#c26d18]" />
                开箱向导
              </Button>

              <Button
                variant="outline"
                size="sm"
                className="h-8 rounded-lg border-[#e2dfd7] bg-white hover:bg-[#efede7] text-[#1a1918] font-mono text-xs px-2.5"
                onClick={() => setCliOpen(true)}
              >
                CLI
              </Button>

              <AgentTargetPicker
                snapshot={snapshot}
                model={model}
                selectedAgents={selectedAgents}
                setSelectedAgents={setSelectedAgents}
              />

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="ghost" size="icon-sm" aria-label="更多" />}
                >
                  <MoreHorizontalIcon className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>高级维护</DropdownMenuLabel>
                    <DropdownMenuItem
                      onClick={() => {
                        setPage("skills");
                        setActiveSuite(null);
                        setOnboardingDoneNotice(null);
                        setOnboardingEpoch((n) => n + 1);
                        setOnboardingMode("open");
                      }}
                    >
                      <SparklesIcon className="size-3.5" />
                      首次开箱向导…
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => openPlan("sync-set", [], "按套档整档同步", { set: "default" })}
                    >
                      <LayersIcon className="size-3.5" />
                      按套档整档同步…
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setCliOpen(true)}>
                      <TerminalIcon className="size-3.5" />
                      查看命令行安装器 (CLI)
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem onClick={() => void refresh()}>
                      <RefreshCwIcon className="size-3.5" />
                      重新扫描本机磁盘
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      </header>

      {error && (
        <div className="max-w-[1160px] mx-auto px-6 pt-4">
          <Alert variant="error">
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>无法读取本地服务状态</AlertTitle>
            <AlertDescription className="flex items-center justify-between gap-2">
              <span>{error}</span>
              <Button size="xs" variant="outline" onClick={() => void refresh()}>
                重试
              </Button>
            </AlertDescription>
          </Alert>
        </div>
      )}

      {globalWarning && (
        <div className="max-w-[1160px] mx-auto px-6 pt-4">
          <Alert variant="warning">
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>操作历史记录提示</AlertTitle>
            <AlertDescription className="flex items-center justify-between gap-2">
              <span className="min-w-0 break-all">{globalWarning}</span>
              <Button size="xs" variant="ghost" onClick={() => setGlobalWarning(null)}>
                <XIcon className="size-3" />
                关闭
              </Button>
            </AlertDescription>
          </Alert>
        </div>
      )}

      {!snapshot || !model ? (
        <div className="canvas flex items-center justify-center py-24 text-sm text-muted-foreground gap-2">
          <Spinner className="size-4" />
          {loading ? "正在扫描本机技能目录与 Agent 状态…" : "等待连接本地服务…"}
        </div>
      ) : (
        <>
          {page === "skills" &&
            (currentSuite && activeSuite ? (
              <SuiteDetailView
                suite={currentSuite}
                isRecSuite={snapshot.catalog.recommended.suiteIds.includes(currentSuite.id)}
                initialQuery={activeSuite.query}
                snapshot={snapshot}
                model={model}
                batchMode={batchMode}
                setBatchMode={setBatchMode}
                selected={selectedSkills}
                setSelected={setSelectedSkills}
                onBack={() => setActiveSuite(null)}
                openSkill={setDetailSkill}
                openPlan={openPlan}
                overlayOpen={overlayOpen}
              />
            ) : (
              <SkillsCatalogView
                snapshot={snapshot}
                selectedAgents={selectedAgents}
                model={model}
                selected={selectedSkills}
                setSelected={setSelectedSkills}
                batchMode={batchMode}
                setBatchMode={setBatchMode}
                openSkill={setDetailSkill}
                openSuite={(id, q) => setActiveSuite({ id, query: q })}
                openPlan={openPlan}
                openExternalSource={() => setExternalSourceOpen(true)}
                openProfile={() => setProfileOpen(true)}
                openSavePreset={(skills) => setSavePresetSkills(skills)}
                openPresetApply={(preset) => setActivePresetApply(preset)}
                onRefresh={refresh}
                searchInputRef={searchInputRef}
                onNavigateStatus={() => setPage("status")}
                overlayOpen={overlayOpen}
                onboardingActive={showOnboarding}
                onboardingSlot={
                  <>
                    {onboardingDoneNotice && !showOnboarding && (
                      <div className="mb-5">
                        <InstallationResult summary={onboardingDoneNotice} successTitle="首次开箱配置完成" />
                        {onboardingDoneNotice.skipped > 0 && (
                          <Button size="xs" variant="outline" onClick={() => {
                            setOnboardingDoneNotice(null);
                            setPage("status");
                          }}>查看本机状态</Button>
                        )}
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => setOnboardingDoneNotice(null)}
                        >
                          <XIcon className="size-3" />
                          进入主工作台
                        </Button>
                      </div>
                    )}
                    {showOnboarding && (
                      <FirstRunOnboarding
                        key={`onboarding-${onboardingEpoch}`}
                        snapshot={snapshot}
                        model={model}
                        selectedAgents={selectedAgents}
                        setSelectedAgents={setSelectedAgents}
                        hasManagedReceipts={hasManagedReceipts}
                        onDismiss={() => setOnboardingMode("closed")}
                        onNavigateStatus={() => setPage("status")}
                        onStart={() => setOnboardingMode("open")}
                        onRefresh={refresh}
                        onCompleted={(summary) => {
                          setOnboardingMode("closed");
                          setOnboardingDoneNotice(summary);
                        }}
                      />
                    )}
                  </>
                }
              />
            ))}

          {page === "status" && (
            <LocalStatusView
              snapshot={snapshot}
              selectedAgents={selectedAgents}
              setSelectedAgents={setSelectedAgents}
              model={model}
              onFixIssue={handleFixIssue}
              onRefresh={refresh}
              onGlobalWarning={setGlobalWarning}
            />
          )}

          {page === "prompts" && <PromptsView snapshot={snapshot} refresh={refresh} />}

          {page === "history" && (
            <HistoryView snapshot={snapshot} refresh={refresh} onGoSkills={() => setPage("skills")} />
          )}

          {planReq && (
            <PlanSheet
              key={`plan-${planEpoch}`}
              planReq={planReq}
              selectedAgents={selectedAgents}
              model={model}
              onClose={(succeeded) => {
                setPlanReq(null);
                if (succeeded) {
                  setSelectedSkills(new Set());
                  setBatchMode(false);
                }
              }}
              onApplied={refresh}
            />
          )}

          {detailSkill && (
            <SkillDetailSheet
              key={detailSkill}
              skillName={detailSkill}
              snapshot={snapshot}
              model={model}
              selectedAgents={selectedAgents}
              onClose={() => setDetailSkill(null)}
              onOpenPlan={openPlan}
              onFixIssue={handleFixIssue}
              onRefresh={refresh}
              onGlobalWarning={setGlobalWarning}
            />
          )}
          {externalSourceOpen && (
            <ExternalSourceSheet
              selectedAgents={selectedAgents}
              model={model}
              onClose={() => setExternalSourceOpen(false)}
              onApplied={refresh}
            />
          )}
          {profileOpen && (
            <ProfileSheet
              selectedSkills={selectedSkillsList}
              selectedAgents={selectedAgents}
              model={model}
              onClose={() => setProfileOpen(false)}
              onApplied={refresh}
            />
          )}
          <SavePresetDialog
            open={savePresetSkills !== null}
            initialSkills={savePresetSkills ?? []}
            onClose={() => setSavePresetSkills(null)}
            onSaved={async (historyWarning) => {
              setGlobalWarning(historyWarning ?? null);
              await refresh();
            }}
          />
          {activePresetApply && (
            <PresetApplySheet
              preset={activePresetApply}
              selectedAgents={selectedAgents}
              model={model}
              onClose={() => setActivePresetApply(null)}
              onApplied={refresh}
            />
          )}
          <CliPreviewDialog
            open={cliOpen}
            setOpen={setCliOpen}
            snapshot={snapshot}
            selectedAgents={selectedAgents}
            targets={model.targets}
            model={model}
          />
        </>
      )}
    </div>
  );
}
