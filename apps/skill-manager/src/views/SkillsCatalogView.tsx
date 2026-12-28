import { FileChanges } from "~/components/FileChanges";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  CheckIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FilterIcon,
  GitBranchIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  StarIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { ApiError, STALE_PREVIEW_NOTICE, api, isStalePreviewApiError } from "~/api";
import { LocalPath, joinNativePath } from "~/components/LocalPath";
import { SkillIcon, SkillStatusBadges, SuiteIcon, ToneBadge } from "~/components/SkillIcons";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "~/components/ui/card";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Kbd } from "~/components/ui/kbd";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { Spinner } from "~/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";
import {
  selectionVisibility,
  presetProgress,
  getSkillIssueTag,
  isFormalSkill,
  copyLabels,
  isHealthyCopy,
  isSkillInstallable,
  isSkillRemovable,
  resolveSkillScope,
  summarizeSuiteStatus,
  type SkillComputedStatus,
  type WorkspaceModel,
} from "~/model";
import type {
  CatalogDelegatedItem,
  CatalogSuite,
  ExternalSourceRecord,
  ExternalSourceRemoveResponse,
  ExternalSourceUpdateResponse,
  PlanRequestState,
  PlanVerb,
  RepoSkill,
  SkillPreset,
  Snapshot,
} from "~/types";

type OpenPlan = (verb: PlanVerb, names: string[], label?: string, options?: Pick<PlanRequestState, "batch" | "set">) => void;

function toggleSetNames(prev: Set<string>, names: string[], remove: boolean): Set<string> {
  const next = new Set(prev);
  for (const name of names) {
    if (remove) next.delete(name);
    else next.add(name);
  }
  return next;
}

const SkillRow = memo(function SkillRow({
  skill,
  groupId,
  scopeLabel,
  status,
  batchMode,
  selected,
  showScope = false,
  inSuiteDetail = false,
  onToggleName,
  onStartBatchName,
  onOpenName,
  onQuickInstallName,
}: {
  skill: RepoSkill;
  groupId: string;
  scopeLabel: string;
  status: SkillComputedStatus | undefined;
  batchMode: boolean;
  selected: boolean;
  showScope?: boolean;
  inSuiteDetail?: boolean;
  onToggleName: (name: string) => void;
  onStartBatchName: (name: string) => void;
  onOpenName: (name: string) => void;
  onQuickInstallName: (name: string, label: string) => void;
}) {
  const issueTag = getSkillIssueTag(status, true);
  const showRecHighlight = skill.recommended && !inSuiteDetail;
  const showIssueBorder = Boolean(inSuiteDetail && status?.issue);

  const handleActivate = () => {
    if (batchMode) onToggleName(skill.name);
    else onOpenName(skill.name);
  };

  return (
    <article
      data-skill={skill.name}
      className={cn(
        "claude-row group relative",
        showRecHighlight && "claude-row-rec",
        showIssueBorder && "claude-row-issue",
        selected && "claude-row-sel",
      )}
    >
      {batchMode ? (
        <div className="pt-1 relative z-10">
          <Checkbox
            checked={selected}
            onCheckedChange={() => onToggleName(skill.name)}
            aria-label={`选择 ${skill.displayName}`}
          />
        </div>
      ) : (
        <div
          className={cn(
            "row-check-hover pt-1 relative z-10",
            selected ? "opacity-100" : "opacity-0 group-hover:opacity-100 transition-opacity",
          )}
          title="勾选进入批量选择"
        >
          <Checkbox
            checked={selected}
            onCheckedChange={() => onStartBatchName(skill.name)}
            aria-label={`勾选 ${skill.displayName} 进入批量模式`}
          />
        </div>
      )}

      <button
        type="button"
        className="flex items-start gap-3 min-w-0 flex-1 text-left after:absolute after:inset-0 after:content-['']"
        onClick={handleActivate}
      >
        <SkillIcon skill={skill} groupId={groupId} size={36} />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[14px] font-semibold text-[#1a1918] leading-snug">
              {skill.displayName}
            </span>
            {showRecHighlight && (
              <ToneBadge tone="rec" className="gap-0.5">
                <StarIcon className="size-2.5 fill-current" />
                推荐
              </ToneBadge>
            )}
            {skill.isOwn && (
              <ToneBadge tone="muted" className="text-[10.5px] rounded-md px-1.5">
                自研
              </ToneBadge>
            )}
            {showScope && (
              <ToneBadge tone="muted" className="text-[10.5px]">
                {scopeLabel}
              </ToneBadge>
            )}
            {issueTag && <ToneBadge tone={issueTag[1]}>{issueTag[0]}</ToneBadge>}
          </div>
          <p className="text-[12.5px] text-[#6a675f] leading-relaxed line-clamp-2 mt-0.5">
            {skill.summary}
          </p>
        </div>
      </button>

      <div className="shrink-0 self-center relative z-10">
        {status?.state === "installed" && !status.broken ? (
          <ToneBadge tone="ok" className="gap-1">
            <CheckIcon className="size-3 stroke-[2.5]" />
            已安装
          </ToneBadge>
        ) : status?.state === "partial" ? (
          <button
            type="button"
            className="row-quick-btn"
            onClick={() => onQuickInstallName(skill.name, skill.displayName)}
            title={`仅 ${status.ok}/${status.total} 个目标已装，点击补齐`}
          >
            部分 {status.ok}/{status.total}
          </button>
        ) : status?.conflict ? (
          <button
            type="button"
            className="row-quick-btn border-[#fecaca] text-[#c83e37]"
            onClick={() => onOpenName(skill.name)}
            title="目标目录已有同名外来技能，点击查看路径"
          >
            同名冲突
          </button>
        ) : (
          <button
            type="button"
            className="row-quick-btn"
            aria-label={`安装 ${skill.displayName}`}
            title={`安装 ${skill.displayName}`}
            onClick={() => onQuickInstallName(skill.name, skill.displayName)}
          >
            <PlusIcon className="size-3.5" />
            安装
          </button>
        )}
      </div>
    </article>
  );
});

function SkillRowGrid({
  names,
  groupId,
  snapshot,
  model,
  batchMode,
  selected,
  setSelected,
  setBatchMode,
  showScope,
  inSuiteDetail = false,
  fixedScopeLabel,
  openSkill,
  openPlan,
}: {
  names: string[];
  groupId: string;
  snapshot: Snapshot;
  model: WorkspaceModel;
  batchMode: boolean;
  selected: Set<string>;
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>;
  setBatchMode: React.Dispatch<React.SetStateAction<boolean>>;
  showScope: boolean;
  inSuiteDetail?: boolean;
  fixedScopeLabel?: string;
  openSkill: (name: string) => void;
  openPlan: OpenPlan;
}) {
  const handleToggle = useCallback(
    (name: string) => {
      setSelected((prev) => toggleSetNames(prev, [name], prev.has(name)));
    },
    [setSelected],
  );

  const handleStartBatch = useCallback(
    (name: string) => {
      setBatchMode(true);
      setSelected((prev) => new Set([...prev, name]));
    },
    [setBatchMode, setSelected],
  );

  const handleQuickInstall = useCallback(
    (name: string, label: string) => {
      openPlan("install", [name], label);
    },
    [openPlan],
  );

  return (
    <div className="claude-grid">
      {names.map((name) => {
        const sk = model.skillByName.get(name);
        if (!sk) return null;
        return (
          <SkillRow
            key={name}
            skill={sk}
            groupId={groupId}
            scopeLabel={fixedScopeLabel ?? resolveSkillScope(snapshot.catalog, sk)}
            status={model.statusByName[name]}
            batchMode={batchMode}
            selected={selected.has(name)}
            showScope={showScope}
            inSuiteDetail={inSuiteDetail}
            onToggleName={handleToggle}
            onStartBatchName={handleStartBatch}
            onOpenName={openSkill}
            onQuickInstallName={handleQuickInstall}
          />
        );
      })}
    </div>
  );
}

function SuiteCard({
  suite,
  isRecSuite,
  model,
  batchMode,
  selected,
  setSelected,
  onOpenSuite,
  openPlan,
}: {
  suite: CatalogSuite;
  isRecSuite: boolean;
  model: WorkspaceModel;
  batchMode: boolean;
  selected: Set<string>;
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>;
  onOpenSuite: () => void;
  openPlan: OpenPlan;
}) {
  const { total, installedCount, partialCount, issueCount, uninstalled, pct } = useMemo(
    () => summarizeSuiteStatus(suite, model.statusByName),
    [suite, model.statusByName],
  );
  const allInstalled = total > 0 && installedCount === total;
  const allSelected = suite.skills.length > 0 && suite.skills.every((n) => selected.has(n));
  const someSelected = !allSelected && suite.skills.some((n) => selected.has(n));

  const toggleAll = () => {
    setSelected((prev) => toggleSetNames(prev, suite.skills, allSelected));
  };

  return (
    <article
      data-suite={suite.id}
      className={cn(
        "suite-card group relative",
        isRecSuite && "suite-card-rec",
        (allSelected || someSelected) && "suite-card-sel",
      )}
    >
      <div className="flex items-start gap-3.5">
        {batchMode && (
          <div className="pt-1 relative z-10">
            <Checkbox
              checked={allSelected}
              indeterminate={someSelected}
              onCheckedChange={toggleAll}
              aria-label={`选择套装 ${suite.title}`}
            />
          </div>
        )}
        <button
          type="button"
          className="flex items-start gap-3.5 min-w-0 flex-1 text-left after:absolute after:inset-0 after:content-['']"
          onClick={() => (batchMode ? toggleAll() : onOpenSuite())}
        >
          <SuiteIcon suiteId={suite.id} size={46} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-[16px] font-semibold text-[#1a1918] tracking-tight">{suite.title}</h3>
              {isRecSuite && (
                <ToneBadge tone="rec" className="gap-1">
                  <StarIcon className="size-2.5 fill-current" />
                  推荐套装
                </ToneBadge>
              )}
              {issueCount > 0 && <ToneBadge tone="warn">{issueCount} 项需留意</ToneBadge>}
            </div>
            <div className="text-[11.5px] text-[#8a867e] mt-0.5">
              {suite.origin} · {total} 个技能
            </div>
            <p className="text-[13px] text-[#57544f] leading-relaxed mt-1.5 line-clamp-2">{suite.blurb}</p>
          </div>
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {suite.skills.slice(0, 6).map((name) => {
          const sk = model.skillByName.get(name);
          const ok = model.statusByName[name]?.state === "installed";
          return (
            <span key={name} className={cn("preview-chip", ok && "preview-chip-ok")}>
              {sk?.displayName ?? name}
            </span>
          );
        })}
        {total > 6 && <span className="preview-chip text-muted-foreground">+{total - 6}</span>}
      </div>

      <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#f0efe9]">
        <div className="min-w-0 flex-1">
          {installedCount === 0 && partialCount === 0 ? (
            <span className="text-xs text-[#8a867e]">尚未安装 · 共 {total} 个技能</span>
          ) : (
            <div className="flex items-center gap-2.5">
              <div className="prog-bar max-w-[130px]">
                <div className="prog-fill" style={{ width: `${pct}%` }} />
              </div>
              <span className="text-xs text-[#5c5a55] whitespace-nowrap">
                已装 <b className="text-[#1a1918]">{installedCount}</b>/{total}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 relative z-10">
          <Button
            size="xs"
            variant="ghost"
            className="text-xs text-[#5c5a55]"
            onClick={onOpenSuite}
          >
            查看 {total} 个
            <ChevronRightIcon className="size-3.5" />
          </Button>
          {allInstalled ? (
            <span className="pill-installed">
              <CheckIcon className="size-3 stroke-[2.5]" />
              已全装
            </span>
          ) : (
            <Button
              size="xs"
              variant={installedCount > 0 ? "outline" : "default"}
              className="rounded-lg h-7 px-2.5 text-xs"
              onClick={() => openPlan("install", uninstalled, suite.title)}
            >
              {installedCount > 0 ? `补齐 ${uninstalled.length}` : "安装整套"}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

export function BatchFloatingBar({
  batchMode,
  selected,
  setSelected,
  setBatchMode,
  scopeNames,
  recSkills,
  model,
  openPlan,
  onSavePreset,
  overlayOpen,
}: {
  batchMode: boolean;
  selected: Set<string>;
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>;
  setBatchMode: React.Dispatch<React.SetStateAction<boolean>>;
  scopeNames: string[];
  recSkills: string[];
  model: WorkspaceModel;
  openPlan: OpenPlan;
  onSavePreset?: (skills: string[]) => void;
  overlayOpen: boolean;
}) {
  const scopeRef = useRef(scopeNames);
  useEffect(() => {
    scopeRef.current = scopeNames;
  }, [scopeNames]);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (overlayOpen) return;
      const tag = document.activeElement?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        if (e.shiftKey) {
          setSelected(new Set());
          return;
        }
        setBatchMode(true);
        const visible = scopeRef.current;
        setSelected(prev => toggleSetNames(prev, visible, false));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlayOpen, setBatchMode, setSelected]);

  if (!batchMode && selected.size === 0) return null;

  const list = [...selected];
  const { hidden, visible } = selectionVisibility(selected, scopeNames);
  const batch = { selected: list, hidden };
  const installable = list.filter((n) => isSkillInstallable(model.statusByName[n]));
  const removable = list.filter((n) => isSkillRemovable(model.statusByName[n]));
  const allInScope = scopeNames.length > 0 && scopeNames.every((n) => selected.has(n));

  return (
    <section className="selbar" aria-label="批量操作">
      <div className="flex items-center gap-2 text-[13px] mr-auto">
        <span className="font-semibold text-white">
          已选 {list.length} · 隐藏 {hidden.length}
        </span>
        {hidden.length > 0 && (
          <Popover>
            <PopoverTrigger className="text-amber-300 text-xs underline underline-offset-4">
              查看隐藏项
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-3">
              <strong className="text-sm">当前列表未显示的选择 ({hidden.length})</strong>
              <ul className="my-2 max-h-48 overflow-auto text-xs break-all">
                {hidden.map(name => <li key={name} className="py-1">{name}</li>)}
              </ul>
              <Button size="sm" onClick={() => setSelected(new Set(visible))}>只保留可见选择 ({visible.length})</Button>
            </PopoverContent>
          </Popover>
        )}
      </div>

      <div className="flex items-center gap-1 text-xs">
        <button
          type="button"
          className="px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-[#f5f4f0]"
          onClick={() => setSelected(new Set(recSkills))}
        >
          恢复推荐 ({recSkills.length})
        </button>
        <button
          type="button"
          className="px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-[#f5f4f0]"
          onClick={() => setSelected(prev => toggleSetNames(prev, scopeNames, allInScope))}
        >
          {allInScope ? "取消选择可见项" : `全选可见项 (${scopeNames.length})`}
        </button>
        {list.length > 0 && onSavePreset && (
          <button
            type="button"
            className="px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-[#fbbf24] font-medium"
            onClick={() => onSavePreset(list)}
          >
            保存为预设
          </button>
        )}
        {list.length > 0 && (
          <button
            type="button"
            className="px-2 py-1.5 rounded-lg hover:bg-white/10 text-[#bdb9b0]"
            onClick={() => setSelected(new Set())}
          >
            清空
          </button>
        )}
      </div>

      <div className="h-4 w-px bg-white/15" />

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className="px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-xs text-[#d6d3cb]"
          onClick={() => {
            setSelected(new Set());
            setBatchMode(false);
          }}
        >
          退出
        </button>
        {removable.length > 0 && (
          <button
            type="button"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/12 hover:bg-white/20 text-xs font-medium text-white"
            onClick={() => openPlan("uninstall", removable, "批量卸载", { batch })}
          >
            <Trash2Icon className="size-3.5" />
            卸载 {removable.length}
          </button>
        )}
        <button
          type="button"
          disabled={installable.length === 0}
          onClick={() => openPlan("install", installable, "批量安装", { batch })}
          className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#f59e0b] hover:bg-[#fbbf24] text-[#1a1918] text-xs font-semibold disabled:opacity-40"
        >
          <DownloadIcon className="size-3.5" />
          安装{installable.length > 0 ? ` ${installable.length}` : ""}
        </button>
      </div>
    </section>
  );
}

export function SuiteDetailView({
  suite,
  isRecSuite,
  initialQuery,
  snapshot,
  model,
  batchMode,
  setBatchMode,
  selected,
  setSelected,
  onBack,
  openSkill,
  openPlan,
  overlayOpen,
}: {
  suite: CatalogSuite;
  isRecSuite: boolean;
  initialQuery: string;
  snapshot: Snapshot;
  model: WorkspaceModel;
  batchMode: boolean;
  setBatchMode: React.Dispatch<React.SetStateAction<boolean>>;
  selected: Set<string>;
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>;
  onBack: () => void;
  openSkill: (name: string) => void;
  openPlan: OpenPlan;
  overlayOpen: boolean;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [tab, setTab] = useState<string>("all");

  const { total, installedCount, uninstalled, removable, pct } = useMemo(
    () => summarizeSuiteStatus(suite, model.statusByName),
    [suite, model.statusByName],
  );
  const issueMembers = useMemo(
    () => suite.skills.filter((n) => model.statusByName[n]?.issue),
    [suite.skills, model.statusByName],
  );

  const visibleNames = useMemo(() => {
    const q = query.trim().toLowerCase();
    return suite.skills.filter((name) => {
      const sk = model.skillByName.get(name);
      const st = model.statusByName[name];
      if (!sk || !st) return false;
      if (q) {
        const hit =
          name.toLowerCase().includes(q) ||
          sk.displayName.toLowerCase().includes(q) ||
          sk.summary.toLowerCase().includes(q) ||
          (sk.description ?? "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (tab === "installed" && st.state !== "installed") return false;
      if (tab === "uninstalled" && st.state === "installed") return false;
      if (tab === "issue" && !st.issue) return false;
      return true;
    });
  }, [suite.skills, query, tab, model.skillByName, model.statusByName]);

  const allCurrentSelected = visibleNames.length > 0 && visibleNames.every((n) => selected.has(n));

  return (
    <>
      <main className="canvas">
        <div className="mb-3.5">
          <button type="button" className="breadcrumb-btn" onClick={onBack}>
            <ArrowLeftIcon className="size-3.5" />
            返回技能仓库
          </button>
        </div>

        <Card className="shadow-xs border-[#e2dfd7] py-5 px-6 mb-5">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="flex items-start gap-4 min-w-0 flex-1">
              <SuiteIcon suiteId={suite.id} size={52} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-semibold text-[#1a1918] tracking-tight">{suite.title}</h1>
                  {isRecSuite && (
                    <ToneBadge tone="rec" className="gap-1">
                      <StarIcon className="size-2.5 fill-current" />
                      默认推荐套装
                    </ToneBadge>
                  )}
                  <ToneBadge tone="muted">{suite.origin}</ToneBadge>
                </div>
                <p className="text-[13.5px] text-[#57544f] mt-1.5 leading-relaxed">{suite.blurb}</p>
                <div className="flex items-center gap-3 mt-3 max-w-sm">
                  <div className="prog-bar">
                    <div className="prog-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-xs text-[#5c5a55] whitespace-nowrap">
                    已装 <b className="text-[#1a1918]">{installedCount}</b> / {total}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <Button
                size="sm"
                variant="outline"
                className="rounded-lg bg-white"
                onClick={() => {
                  if (batchMode) setSelected(new Set());
                  setBatchMode((b) => !b);
                }}
              >
                <CheckSquareIcon className="size-3.5" />
                {batchMode ? "退出批量" : "批量选择"}
              </Button>
              {removable.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-lg bg-white"
                  onClick={() => openPlan("uninstall", removable, `卸载 ${suite.title}`)}
                >
                  <Trash2Icon className="size-3.5" />
                  卸载已装 ({removable.length})
                </Button>
              )}
              {uninstalled.length > 0 ? (
                <Button
                  size="sm"
                  className="rounded-lg"
                  onClick={() => openPlan("install", uninstalled, suite.title)}
                >
                  <DownloadIcon className="size-3.5" />
                  {installedCount > 0 ? `补齐剩余 (${uninstalled.length})` : `安装整套 (${total})`}
                </Button>
              ) : (
                <span className="pill-installed h-8 px-3">
                  <CheckIcon className="size-3.5 stroke-[2.5]" />
                  整套已安装
                </span>
              )}
            </div>
          </div>
        </Card>

        <div className="toolbar">
          <div className="search-wrap">
            <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-[#8b8881] pointer-events-none z-10" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  e.currentTarget.blur();
                }
              }}
              placeholder={`在 ${suite.title} 内搜索成员或用途...`}
              className="h-9 bg-white rounded-[10px] [&_input]:pl-9 [&_input]:pr-8"
            />
            {query && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8b8881] hover:text-[#1a1918]"
              >
                <XIcon className="size-3.5" />
              </button>
            )}
          </div>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="bg-[#e8e6df] p-1 rounded-[10px]">
              <TabsTrigger value="all">全部 ({total})</TabsTrigger>
              <TabsTrigger value="uninstalled">未装 ({uninstalled.length})</TabsTrigger>
              <TabsTrigger value="installed">已装 ({installedCount})</TabsTrigger>
              {issueMembers.length > 0 && (
                <TabsTrigger value="issue">有问题 ({issueMembers.length})</TabsTrigger>
              )}
            </TabsList>
          </Tabs>

          {batchMode && (
            <Button
              size="sm"
              variant="outline"
              className="rounded-lg h-9 bg-white"
              onClick={() =>
                setSelected((prev) => toggleSetNames(prev, visibleNames, allCurrentSelected))
              }
            >
              {allCurrentSelected ? "取消全选" : `全选当前 (${visibleNames.length})`}
            </Button>
          )}
        </div>

        {visibleNames.length === 0 ? (
          <Card className="shadow-xs border-[#e2dfd7] py-10 text-center text-sm text-muted-foreground">
            没有符合条件的技能。
          </Card>
        ) : (
          <SkillRowGrid
            names={visibleNames}
            groupId={suite.id}
            snapshot={snapshot}
            model={model}
            batchMode={batchMode}
            selected={selected}
            setSelected={setSelected}
            setBatchMode={setBatchMode}
            showScope={false}
            inSuiteDetail={true}
            fixedScopeLabel={suite.title}
            openSkill={openSkill}
            openPlan={openPlan}
          />
        )}
      </main>

      <BatchFloatingBar
        batchMode={batchMode}
        selected={selected}
        setSelected={setSelected}
        setBatchMode={setBatchMode}
        scopeNames={visibleNames}
        recSkills={snapshot.catalog.recommended.skills}
        model={model}
        openPlan={openPlan}
        overlayOpen={overlayOpen}
      />
    </>
  );
}

export function SkillsCatalogView({
  snapshot,
  selectedAgents,
  model,
  selected,
  setSelected,
  batchMode,
  setBatchMode,
  openSkill,
  openSuite,
  openPlan,
  openExternalSource,
  openProfile,
  openSavePreset,
  openPresetApply,
  onRefresh,
  searchInputRef,
  onNavigateStatus,
  overlayOpen,
  onboardingSlot,
  onboardingActive = false,
}: {
  snapshot: Snapshot;
  selectedAgents: string[];
  model: WorkspaceModel;
  selected: Set<string>;
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>;
  batchMode: boolean;
  setBatchMode: React.Dispatch<React.SetStateAction<boolean>>;
  openSkill: (name: string) => void;
  openSuite: (suiteId: string, query: string) => void;
  openPlan: OpenPlan;
  openExternalSource: () => void;
  openProfile: () => void;
  openSavePreset: (skills: string[]) => void;
  openPresetApply: (preset: SkillPreset) => void;
  onRefresh: () => Promise<void>;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onNavigateStatus: () => void;
  overlayOpen: boolean;
  onboardingSlot?: React.ReactNode;
  onboardingActive?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [viewTab, setViewTab] = useState<string>("all");
  const [drift, setDrift] = useState("");
  const [originFilter, setOriginFilter] = useState<"all" | "own" | "third">("all");
  const [onlyIssue, setOnlyIssue] = useState(false);
  const [showNonFormal, setShowNonFormal] = useState(false);
  const [showOtherSources, setShowOtherSources] = useState(false);
  const [expandedCatIds, setExpandedCatIds] = useState<Set<string>>(() => new Set());
  const [busySourceKey, setBusySourceKey] = useState<string | null>(null);
  const [updatePlan, setUpdatePlan] = useState<ExternalSourceUpdateResponse | null>(null);
  const [removePlan, setRemovePlan] = useState<ExternalSourceRemoveResponse | null>(null);
  const [sourceNotice, setSourceNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [deletingPresetId, setDeletingPresetId] = useState<string | null>(null);
  const [presetNotice, setPresetNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  useEffect(() => {
    const existingIds = new Set((snapshot.externalSources ?? []).map((s) => s.id));
    if (updatePlan && updatePlan.sources.length > 0 && updatePlan.sources.some((s) => !existingIds.has(s.id))) {
      setUpdatePlan(null);
    }
    if (removePlan && !existingIds.has(removePlan.removedSource.id)) {
      setRemovePlan(null);
    }
  }, [snapshot.externalSources, updatePlan, removePlan]);

  const recSkills = snapshot.catalog.recommended.skills;
  const recSuiteIdSet = useMemo(
    () => new Set(snapshot.catalog.recommended.suiteIds),
    [snapshot.catalog.recommended.suiteIds],
  );
  const uninstalledRec = useMemo(
    () => recSkills.filter((name) => isSkillInstallable(model.statusByName[name])),
    [recSkills, model.statusByName],
  );

  const formalSkills = useMemo(() => snapshot.repo.skills.filter(isFormalSkill), [snapshot.repo.skills]);
  const formalInstalledCount = useMemo(
    () => formalSkills.filter((s) => model.statusByName[s.name]?.state === "installed").length,
    [formalSkills, model.statusByName],
  );

  const maturityGroups = useMemo(
    () => [
      {
        id: "in-progress",
        title: "开发中",
        blurb: "尚未晋级，默认不安装，需单独勾选确认。",
        skills: snapshot.repo.skills.filter((s) => s.category === "in-progress").map((s) => s.name),
      },
      {
        id: "deprecated",
        title: "已废弃",
        blurb: "保留供历史兼容，默认不安装。",
        skills: snapshot.repo.skills.filter((s) => s.category === "deprecated").map((s) => s.name),
      },
    ],
    [snapshot.repo.skills],
  );

  const activeFilterCount =
    (drift ? 1 : 0) +
    (originFilter === "all" ? 0 : 1) +
    (onlyIssue ? 1 : 0) +
    (showNonFormal ? 1 : 0) +
    (showOtherSources ? 1 : 0);

  const normalizedQuery = query.trim().toLowerCase();

  const matchedSkillSet = useMemo(() => {
    const matched = new Set<string>();
    for (const sk of snapshot.repo.skills) {
      const st = model.statusByName[sk.name];
      if (!st) continue;
      if (normalizedQuery) {
        const hit =
          sk.name.toLowerCase().includes(normalizedQuery) ||
          sk.displayName.toLowerCase().includes(normalizedQuery) ||
          sk.summary.toLowerCase().includes(normalizedQuery) ||
          (sk.description ?? "").toLowerCase().includes(normalizedQuery);
        if (!hit) continue;
      }
      if (viewTab === "recommended" && !sk.recommended) continue;
      if (viewTab === "installed" && st.state === "none") continue;
      if (originFilter === "own" && !sk.isOwn) continue;
      if (originFilter === "third" && sk.isOwn) continue;
      if (drift && !st.copies.some(c => c.state === drift)) continue;
      if (onlyIssue && !st.issue) continue;
      matched.add(sk.name);
    }
    return matched;
  }, [snapshot.repo.skills, model.statusByName, normalizedQuery, viewTab, originFilter, onlyIssue, drift]);

  const sortByQueryRelevance = useCallback(
    (names: string[]) => {
      if (!normalizedQuery) return names;
      return names
        .map((name) => {
          const sk = model.skillByName.get(name);
          const dn = (sk?.displayName ?? name).toLowerCase();
          const nm = name.toLowerCase();
          const rank =
            nm === normalizedQuery || dn === normalizedQuery
              ? 0
              : nm.includes(normalizedQuery) || dn.includes(normalizedQuery)
                ? 1
                : 2;
          return { name, rank };
        })
        .sort((a, b) => a.rank - b.rank)
        .map((item) => item.name);
    },
    [normalizedQuery, model.skillByName],
  );

  const visibleSuites = useMemo(
    () =>
      snapshot.catalog.suites.filter((suite) => {
        if (viewTab === "singles") return false;
        if (viewTab === "recommended" && !recSuiteIdSet.has(suite.id)) return false;
        if (originFilter === "own" && !suite.origin.startsWith("Parking")) return false;
        if (originFilter === "third" && suite.origin.startsWith("Parking")) return false;
        if (viewTab === "installed" && !suite.skills.some((n) => model.statusByName[n]?.state !== "none")) {
          return false;
        }
        if (onlyIssue && !suite.skills.some((n) => model.statusByName[n]?.issue)) return false;
        if (drift) return false;
        if (!normalizedQuery) return true;
        return (
          (suite.title + suite.blurb + suite.origin).toLowerCase().includes(normalizedQuery) ||
          suite.skills.some((n) => matchedSkillSet.has(n))
        );
      }),
    [
      snapshot.catalog.suites,
      viewTab,
      recSuiteIdSet,
      drift,
      originFilter,
      onlyIssue,
      normalizedQuery,
      model.statusByName,
      matchedSkillSet,
    ],
  );

  const visibleCategories = useMemo(
    () =>
      viewTab === "suites"
        ? []
        : snapshot.catalog.categories
            .map((cat) => ({
              ...cat,
              visible: sortByQueryRelevance(cat.skills.filter((n) => matchedSkillSet.has(n))),
            }))
            .filter((cat) => cat.visible.length > 0)
            .map(cat => {
              const expanded = expandedCatIds.has(cat.id) || Boolean(normalizedQuery) || viewTab !== "all" || onlyIssue;
              return { ...cat, expanded, shown: expanded ? cat.visible : cat.visible.slice(0, 6) };
            }),
    [viewTab, snapshot.catalog.categories, matchedSkillSet, sortByQueryRelevance, expandedCatIds, normalizedQuery, onlyIssue],
  );

  const suiteSearchHits = useMemo(
    () =>
      normalizedQuery || drift
        ? snapshot.catalog.suites
            .map((suite) => ({
              suite,
              names: sortByQueryRelevance(suite.skills.filter((n) => matchedSkillSet.has(n))),
            }))
            .filter((x) => x.names.length > 0)
            .map(hit => ({ ...hit, shown: hit.names.slice(0, 12) }))
        : [],
    [normalizedQuery, drift, snapshot.catalog.suites, matchedSkillSet, sortByQueryRelevance],
  );

  const visibleDelegated = useMemo(
    () =>
      (snapshot.catalog.delegated ?? []).filter((item: CatalogDelegatedItem) => {
        if (viewTab === "recommended" || viewTab === "singles") return false;
        if (originFilter === "own") return false;
        if (viewTab === "installed" && !item.detected) return false;
        if (onlyIssue || drift) return false;
        if (!normalizedQuery) return true;
        return `${item.name} ${item.title} ${item.origin} ${item.blurb} ${item.installHint}`
          .toLowerCase()
          .includes(normalizedQuery);
      }),
    [snapshot.catalog.delegated, viewTab, originFilter, onlyIssue, drift, normalizedQuery],
  );

  const visibleRetiredSkills = useMemo(
    () =>
      model.retiredSkills.filter((item) => {
        if (viewTab === "recommended" || viewTab === "suites") return false;
        if (originFilter === "own" && !item.isOwn) return false;
        if (originFilter === "third" && item.isOwn) return false;
        if (drift && !item.copies.some((c) => (drift === "retired" ? Boolean(c.retired) : c.state === drift))) {
          return false;
        }
        if (onlyIssue && !item.copies.some((c) => !isHealthyCopy(c.state))) return false;
        if (normalizedQuery) {
          const hit =
            item.name.toLowerCase().includes(normalizedQuery) ||
            (item.renamedTo ?? "").toLowerCase().includes(normalizedQuery) ||
            (item.description ?? "").toLowerCase().includes(normalizedQuery);
          if (!hit) return false;
        }
        return true;
      }),
    [model.retiredSkills, viewTab, originFilter, drift, onlyIssue, normalizedQuery],
  );

  const fullScopeNames = useMemo(() => {
    const names = new Set<string>();
    for (const hit of suiteSearchHits) for (const name of hit.shown) names.add(name);
    for (const suite of visibleSuites) {
      for (const name of suite.skills.slice(0, 6)) if (matchedSkillSet.has(name)) names.add(name);
    }
    for (const cat of visibleCategories) {
      for (const n of cat.shown) names.add(n);
    }
    if (showNonFormal) {
      for (const mg of maturityGroups) {
        for (const n of mg.skills) {
          if (matchedSkillSet.has(n)) names.add(n);
        }
      }
    }
    return [...names];
  }, [suiteSearchHits, visibleSuites, visibleCategories, showNonFormal, maturityGroups, matchedSkillSet]);

  const visibleExternalSources = useMemo(
    () =>
      (snapshot.externalSources ?? []).filter((src: ExternalSourceRecord) => {
        if (viewTab === "recommended") return false;
        if (originFilter === "own") return false;
        if (!normalizedQuery) return true;
        const skillText = (src.skills ?? []).map((s) => s.name).join(" ");
        return `${src.id} ${src.label} ${src.input} ${skillText}`
          .toLowerCase()
          .includes(normalizedQuery);
      }),
    [snapshot.externalSources, viewTab, originFilter, normalizedQuery],
  );

  const handleUpdateExternalSource = async (sourceId: string, preview?: string) => {
    setBusySourceKey("update:" + sourceId);
    setSourceNotice(null);
    setUpdatePlan(null);
    setRemovePlan(null);
    try {
      const res = await api.updateExternalSources({ sourceId, dryRun: !preview, preview });
      if (res.dryRun) {
        setUpdatePlan(res);
        return;
      }
      const allTargets = res.sources.flatMap((s) => s.targets);
      const protectedCount = allTargets.reduce((n, t) => n + t.skippedConflict.length, 0);
      const warningSuffix = res.historyWarning ? ` ${res.historyWarning}` : "";
      const countsSummary = `已更新 ${res.summary.completed} 处，暂缓 ${res.summary.heldBack} 处，保护跳过 ${protectedCount} 处。${warningSuffix}`;
      if (!res.ok) {
        const failureDetails: string[] = [];
        if (res.registryConflict) failureDetails.push(res.registryConflict);
        else if (res.error) failureDetails.push(res.error);
        for (const t of allTargets) {
          if (!t.ok || t.error) failureDetails.push(`${t.display}: ${t.error || "目录操作失败"}`);
          for (const name of t.skippedSource) {
            failureDetails.push(`${t.display}: ${name}（来源错误跳过）`);
          }
        }
        for (const s of res.sources) {
          for (const c of s.checks) {
            if (c.status === "error" || c.status === "source_missing" || c.status === "source_gone" || c.status === "unknown") {
              failureDetails.push(`${c.name}: ${c.status}`);
            }
          }
        }
        const detailSuffix = failureDetails.length > 0 ? ` ${failureDetails.join("；")}` : "";
        setSourceNotice({
          tone: "error",
          text: `${res.registryConflict ? "" : "更新未完全成功。"}${countsSummary}${detailSuffix}`.trim(),
        });
      } else {
        setSourceNotice({
          tone: "info",
          text: countsSummary,
        });
      }
      try {
        await onRefresh();
      } catch {
      }
    } catch (err) {
      if (isStalePreviewApiError(err)) {
        setUpdatePlan(null);
        setSourceNotice({ tone: "error", text: STALE_PREVIEW_NOTICE });
      } else {
        if (err instanceof ApiError && err.status === 404) setUpdatePlan(null);
        setSourceNotice({ tone: "error", text: (err as Error).message });
      }
    } finally {
      setBusySourceKey(null);
    }
  };

  const handleRemoveExternalSource = async (src: ExternalSourceRecord, uninstall: boolean) => {
    setBusySourceKey(`remove:${src.id}`);
    setSourceNotice(null);
    setUpdatePlan(null);
    setRemovePlan(null);
    try {
      const res = await api.removeExternalSource({ sourceId: src.id, uninstall, dryRun: true });
      setRemovePlan(res);
    } catch (err) {
      setSourceNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBusySourceKey(null);
    }
  };

  const handleConfirmRemoveExternalSource = async () => {
    if (!removePlan?.preview) return;
    const plan = removePlan;
    setBusySourceKey(`remove:${plan.removedSource.id}`);
    setSourceNotice(null);
    try {
      const res = await api.removeExternalSource({
        sourceId: plan.removedSource.id,
        uninstall: plan.uninstall,
        dryRun: false,
        preview: plan.preview,
      });
      setRemovePlan(null);
      const removedCount = res.targets.reduce((acc, t) => acc + t.removed.length, 0);
      const protectedCount = res.targets.reduce((acc, t) => acc + t.skippedConflict.length, 0);
      const warningSuffix = res.historyWarning ? ` ${res.historyWarning}` : "";
      if (!res.ok) {
        const errors = res.targets
          .filter((t) => !t.ok || Boolean(t.error))
          .map((t) => `${t.display}: ${t.error || "目录操作失败"}`);
        const topReason = res.registryConflict ?? res.error;
        const removedNote =
          res.uninstall && removedCount > 0 ? `（目标目录已移除 ${removedCount} 处副本）` : "";
        const detailParts = [topReason, ...errors].filter(Boolean);
        setSourceNotice({
          tone: "error",
          text: `外部源 ${res.removedSource.label} 移除未完成，登记已保留${removedNote}${detailParts.length > 0 ? `：${detailParts.join("；")}` : "。"}${warningSuffix}`,
        });
        try {
          await onRefresh();
        } catch {
        }
        return;
      }
      setSourceNotice({
        tone: "info",
        text: `已移除外部源登记 ${res.removedSource.label}${res.uninstall ? `（卸载 ${removedCount} 处未修改副本${protectedCount > 0 ? `，保留 ${protectedCount} 处含本地修改副本` : ""}）` : ""}。${warningSuffix}`,
      });
      try {
        await onRefresh();
      } catch {
      }
    } catch (err) {
      if (isStalePreviewApiError(err)) {
        setRemovePlan(null);
        setSourceNotice({ tone: "error", text: STALE_PREVIEW_NOTICE });
      } else {
        if (err instanceof ApiError && err.status === 404) setRemovePlan(null);
        setSourceNotice({ tone: "error", text: (err as Error).message });
      }
    } finally {
      setBusySourceKey(null);
    }
  };

  const startRecommendedSelection = () => {
    setBatchMode(true);
    setSelected(new Set(recSkills));
  };

  const visiblePresets = useMemo(
    () =>
      (snapshot.presets ?? []).filter((preset) => {
        if (viewTab !== "all" && viewTab !== "recommended") return false;
        if (onlyIssue || drift) return false;
        if (!normalizedQuery) return true;
        return `${preset.id} ${preset.title} ${preset.blurb} ${preset.skills.join(" ")}`
          .toLowerCase()
          .includes(normalizedQuery);
      }),
    [snapshot.presets, viewTab, onlyIssue, drift, normalizedQuery],
  );

  const candidateSkillsForSavePreset = useMemo(() => {
    if (selected.size > 0) return [...selected];
    const installedNames = formalSkills
      .filter((s) => model.statusByName[s.name]?.state === "installed")
      .map((s) => s.name);
    const extNames = (snapshot.externalSources ?? []).flatMap((src) =>
      (src.skills ?? []).map((sk) => sk.name),
    );
    const merged = [...new Set([...installedNames, ...extNames])];
    return merged.length > 0 ? merged : recSkills;
  }, [selected, formalSkills, model.statusByName, snapshot.externalSources, recSkills]);

  const handleDeleteCustomPreset = async (preset: SkillPreset) => {
    setDeletingPresetId(preset.id);
    setPresetNotice(null);
    try {
      const res = await api.deletePreset(preset.id);
      const warningSuffix = res.historyWarning ? ` ${res.historyWarning}` : "";
      setPresetNotice({ tone: "info", text: `已删除自定义预设「${preset.title}」(${preset.id})。${warningSuffix}` });
      await onRefresh();
    } catch (err) {
      setPresetNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setDeletingPresetId(null);
    }
  };

  const singleTotalCount = snapshot.catalog.categories.reduce((acc, c) => acc + c.skills.length, 0);

  return (
    <>
      <main className="canvas">
        {onboardingSlot}

        <div className="page-head">
          <div className="flex items-baseline gap-3 flex-wrap">
            <h1 className="hero-title">技能仓库</h1>
            <span className="page-sub">
              {snapshot.catalog.suites.length} 套体系 · {singleTotalCount} 个独立技能 · 已装{" "}
              {formalInstalledCount}/{formalSkills.length}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              size="sm"
              variant="outline"
              className="h-8 rounded-lg bg-white text-[13px] text-[#1a1918] border-[#dad7ce] hover:bg-[#efede7]"
              onClick={openProfile}
            >
              <DownloadIcon className="size-3.5" />
              导出 / 导入清单
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="h-8 rounded-lg bg-white text-[13px] text-[#1a1918] border-[#dad7ce] hover:bg-[#efede7]"
              onClick={openExternalSource}
            >
              <PlusIcon className="size-3.5" />
              添加外部技能
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="h-8 rounded-lg bg-white text-[13px] text-[#1a1918] border-[#dad7ce] hover:bg-[#efede7]"
              onClick={() => {
                if (batchMode) setSelected(new Set());
                setBatchMode((b) => !b);
              }}
            >
              <CheckSquareIcon className="size-3.5" />
              {batchMode ? "退出批量" : "批量选择"}
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 rounded-lg text-[13px] text-[#5c5a55] hover:bg-[#e9e7e0]"
                  />
                }
              >
                <GitBranchIcon className="size-3.5" />
                仓库来源
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>已挂载仓库</DropdownMenuLabel>
                  <DropdownMenuItem>
                    <CheckIcon className="size-3.5" />
                    parking-agents
                    <span className="ml-auto text-xs text-muted-foreground">
                      主仓 · {snapshot.repo.skills.length}
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel>用户态外部技能源</DropdownMenuLabel>
                  <DropdownMenuItem onClick={openExternalSource}>
                    <PlusIcon className="size-3.5" />
                    添加外部技能（Git / 目录 / .skill）…
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <div className="px-2 py-1.5 text-[11px] text-muted-foreground">
                  外部来源登记于 ~/.parking-agents/sources.json，不改动本仓工作树。
                </div>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div className="toolbar">
          <div className="search-wrap">
            <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-[#8b8881] pointer-events-none z-10" />
            <Input
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  e.currentTarget.blur();
                }
              }}
              placeholder="搜索套装、单技能或用途..."
              className="h-9 bg-white rounded-[10px] [&_input]:pl-9 [&_input]:pr-9"
            />
            {query ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8b8881] hover:text-[#1a1918]"
              >
                <XIcon className="size-3.5" />
              </button>
            ) : (
              <Kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 bg-[#f5f4f0] border border-[#e2dfd7] text-[#8b8881]">
                /
              </Kbd>
            )}
          </div>

          <Tabs value={viewTab} onValueChange={setViewTab}>
            <TabsList className="bg-[#e8e6df] p-1 rounded-[10px]">
              <TabsTrigger value="all">全部</TabsTrigger>
              <TabsTrigger value="recommended" className="gap-1">
                <StarIcon className="size-3 fill-current text-[#c26d18]" />
                推荐 ({recSkills.length})
              </TabsTrigger>
              <TabsTrigger value="suites">套装</TabsTrigger>
              <TabsTrigger value="singles">单技能</TabsTrigger>
              <TabsTrigger value="installed">已安装</TabsTrigger>
            </TabsList>
          </Tabs>

          <select aria-label="副本状态" className="rounded-lg border border-[#dedbd3] px-2 py-1.5 bg-white text-xs"
            value={drift} onChange={event => setDrift(event.target.value)}>
            <option value="">全部副本状态</option>
            {Object.entries(copyLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <Popover>
            <PopoverTrigger
              render={<button type="button" className="filter-icon-btn" aria-label="筛选条件" />}
            >
              <FilterIcon className="size-4" />
              {activeFilterCount > 0 && <span className="filter-dot" />}
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 p-3 flex flex-col gap-3">
              <div>
                <div className="text-xs font-medium text-[#1a1918] mb-1.5">来源筛选</div>
                <div className="flex gap-1">
                  {(
                    [
                      ["all", "全部"],
                      ["own", "仅自研"],
                      ["third", "仅第三方"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setOriginFilter(val)}
                      className={cn(
                        "flex-1 text-xs py-1.5 rounded-md border",
                        originFilter === val
                          ? "bg-[#1a1918] text-white border-[#1a1918]"
                          : "bg-white text-[#5c5a55] border-[#e2dfd7] hover:bg-[#f5f4f0]",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <Separator />
              <div className="flex flex-col gap-2 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={onlyIssue} onCheckedChange={(v) => setOnlyIssue(Boolean(v))} />
                  <span>仅显示有问题{model.issues.length > 0 ? ` (${model.issues.length})` : ""}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={showNonFormal} onCheckedChange={(v) => setShowNonFormal(Boolean(v))} />
                  <span>
                    显示开发中 / 已废弃 ({maturityGroups.reduce((acc, g) => acc + g.skills.length, 0)})
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox
                    checked={showOtherSources}
                    onCheckedChange={(v) => setShowOtherSources(Boolean(v))}
                  />
                  <span>显示本机其他来源 ({model.otherSources.length})</span>
                </label>
              </div>
              {activeFilterCount > 0 && (
                <Button
                  size="xs"
                  variant="ghost"
                  className="w-full"
                  onClick={() => {
                    setDrift("");
                    setOriginFilter("all");
                    setOnlyIssue(false);
                    setShowNonFormal(false);
                    setShowOtherSources(false);
                  }}
                >
                  重置筛选
                </Button>
              )}
            </PopoverContent>
          </Popover>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant={model.isFreshInstall ? "outline" : "default"}
                  className={cn(
                    "h-9 rounded-[10px] px-3.5 text-[13px] gap-1.5",
                    model.isFreshInstall
                      ? "bg-white border-[#dad7ce] text-[#1a1918] hover:bg-[#efede7]"
                      : "bg-[#1a1918] hover:bg-[#312f2d] text-white",
                  )}
                />
              }
            >
              <span>
                {!model.isFreshInstall && uninstalledRec.length > 0
                  ? `安装推荐 (${uninstalledRec.length})`
                  : "安装操作"}
              </span>
              <ChevronDownIcon className="size-3.5 opacity-80" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuGroup>
                <DropdownMenuLabel>快捷安装</DropdownMenuLabel>
                <DropdownMenuItem
                  disabled={uninstalledRec.length === 0}
                  onClick={() => openPlan("install", uninstalledRec, "精选推荐组合")}
                >
                  <DownloadIcon className="size-3.5" />
                  按精选推荐安装{uninstalledRec.length > 0 ? ` (${uninstalledRec.length})` : "（已全装）"}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={startRecommendedSelection}>
                  <SparklesIcon className="size-3.5" />
                  预勾推荐组合再微调
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    openPlan(
                      "install",
                      formalSkills
                        .filter((s) => isSkillInstallable(model.statusByName[s.name]))
                        .map((s) => s.name),
                      "正式全集",
                    )
                  }
                >
                  <DownloadIcon className="size-3.5" />
                  安装全部正式技能（正式全集 {formalSkills.length}）
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {model.isFreshInstall && !onboardingActive && !normalizedQuery && viewTab === "all" && (
          <div className="calm-banner">
            <StarIcon className="size-4 fill-[#d97706] text-[#d97706] shrink-0" />
            <div className="min-w-0 flex-1 text-[#57544f]">
              <span className="font-semibold text-[#1a1918]">首次使用</span> · 下方带{" "}
              <ToneBadge tone="rec" className="align-middle mx-0.5">
                <StarIcon className="size-2.5 fill-current" />
                推荐
              </ToneBadge>{" "}
              暖边高亮的共 <b className="text-[#1a1918]">{recSkills.length}</b> 个技能为精选推荐组合，将自动写入{" "}
              {selectedAgents.length} 个 Agent 对应目录。
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <Button
                size="xs"
                variant="outline"
                className="rounded-lg bg-white h-8"
                onClick={() => openPlan("sync-set", [], "常用正式全集", { set: "default" })}
              >
                常用正式全集 ({formalSkills.length})
              </Button>
              <Button
                size="xs"
                variant="outline"
                className="rounded-lg bg-white h-8"
                onClick={startRecommendedSelection}
              >
                预勾推荐微调
              </Button>
              <Button
                size="xs"
                className="rounded-lg h-8 bg-[#1a1918] text-white hover:bg-[#312f2d]"
                onClick={() => openPlan("install", uninstalledRec, "精选推荐组合")}
              >
                <DownloadIcon className="size-3.5" />
                一键安装推荐 ({uninstalledRec.length})
              </Button>
            </div>
          </div>
        )}

        {!model.isFreshInstall && model.issues.length > 0 && !normalizedQuery && (
          <div className="calm-banner calm-banner-warn">
            <AlertTriangleIcon className="size-4 text-[#c83e37] shrink-0" />
            <div className="min-w-0 flex-1 text-[#57544f]">
              检测到 <b className="text-[#1a1918]">{model.issues.length}</b>{" "}
              项本机目录异常（坏链接、重复加载或同名冲突），可在「本机状态」中查看详情。
            </div>
            <Button
              size="xs"
              variant="outline"
              className="rounded-lg bg-white shrink-0"
              onClick={onNavigateStatus}
            >
              查看目录问题
            </Button>
          </div>
        )}

        {visiblePresets.length > 0 && (
          <section className="sec" aria-label="场景预设组">
            <div className="sec-head">
              <div className="sec-title-wrap">
                <h2 className="sec-heading">场景预设组（Presets）</h2>
                <span className="sec-meta">
                  {visiblePresets.length} 组 · 一键套用勾选或按预设去重预览安装 · 自定义预设存于 ~/.parking-agents/presets.json
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <Button
                  size="xs"
                  variant="outline"
                  className="bg-white rounded-lg"
                  onClick={() => openSavePreset(candidateSkillsForSavePreset)}
                >
                  <PlusIcon className="size-3" />
                  {selected.size > 0
                    ? `保存当前选择为预设 (${selected.size})`
                    : "保存当前选择为预设"}
                </Button>
              </div>
            </div>

            {presetNotice && (
              <Alert variant={presetNotice.tone} className="mb-3">
                {presetNotice.tone === "error" ? (
                  <AlertTriangleIcon className="size-4" />
                ) : (
                  <CheckIcon className="size-4" />
                )}
                <AlertTitle>{presetNotice.tone === "error" ? "预设操作异常" : "预设已更新"}</AlertTitle>
                <AlertDescription>{presetNotice.text}</AlertDescription>
              </Alert>
            )}

            <div className="suite-grid">
              {visiblePresets.map((preset) => {
                const progress = presetProgress(preset.skills, model);
                const changed = preset.skills.filter(name => model.statusByName[name]?.copies.some(
                  c => c.state === "local-changed" || c.state === "both-changed",
                ));
                const allPresetSelected =
                  preset.skills.length > 0 && preset.skills.every((n) => selected.has(n));
                const isDeleting = deletingPresetId === preset.id;

                return (
                  <article
                    key={preset.id}
                    data-preset={preset.id}
                    className={cn(
                      "suite-card relative",
                      preset.id === "friends-starter" && "suite-card-rec",
                      allPresetSelected && "suite-card-sel",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-[15px] font-semibold text-[#1a1918] tracking-tight">
                            {preset.title}
                          </h3>
                          <ToneBadge tone={preset.builtin ? "rec" : "info"}>
                            {preset.builtin ? "内置" : "自定义"}
                          </ToneBadge>
                        </div>
                        <p className="mt-1 text-xs text-[#57544f]">{progress}</p>
                        {changed.length > 0 && (
                          <p className="mt-1 text-xs text-amber-800 break-all">本地有改动 · {changed.join("、")}</p>
                        )}
                        {preset.blurb && (
                          <p className="text-[12.5px] text-[#57544f] leading-relaxed mt-1 line-clamp-2">
                            {preset.blurb}
                          </p>
                        )}
                      </div>
                      {!preset.builtin && (
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={`删除预设 ${preset.title}`}
                          className="text-[#b42318] hover:bg-[#fef2f2] shrink-0"
                          disabled={deletingPresetId !== null}
                          onClick={() => void handleDeleteCustomPreset(preset)}
                        >
                          {isDeleting ? <Spinner className="size-3" /> : <Trash2Icon className="size-3.5" />}
                        </Button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {preset.skills.slice(0, 5).map((name) => {
                        const ok = model.statusByName[name]?.state === "installed";
                        return (
                          <span key={name} className={cn("preview-chip", ok && "preview-chip-ok")}>
                            {name}
                          </span>
                        );
                      })}
                      {preset.skillCount > 5 && (
                        <span className="preview-chip text-muted-foreground">
                          +{preset.skillCount - 5}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-[#f0efe9]">
                      <Button
                        size="xs"
                        variant="outline"
                        className="rounded-lg h-7 px-2.5 text-xs bg-white"
                        disabled={!preset.skills.length}
                        onClick={() => {
                          setBatchMode(true);
                          setSelected(new Set(preset.skills));
                        }}
                      >
                        {allPresetSelected ? "已套用勾选" : "套用勾选"}
                      </Button>
                      <Button
                        size="xs"
                        className="rounded-lg h-7 px-2.5 text-xs"
                        disabled={!preset.skills.length || !model.targets.length}
                        onClick={() => openPresetApply(preset)}
                      >
                        按预设预览安装
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {visibleSuites.length > 0 && (
          <section className="sec">
            <div className="sec-head">
              <div className="sec-title-wrap">
                <h2 className="sec-heading">核心套装</h2>
                <span className="sec-meta">
                  {visibleSuites.length} 套体系 · 暖边高亮为默认推荐套装 · 点击查看成员
                </span>
              </div>
              {viewTab === "all" && (
                <button type="button" className="show-all" onClick={() => setViewTab("suites")}>
                  仅看套装 <ChevronRightIcon className="size-3.5" />
                </button>
              )}
            </div>
            <div className="suite-grid">
              {visibleSuites.map((suite) => (
                <SuiteCard
                  key={suite.id}
                  suite={suite}
                  isRecSuite={recSuiteIdSet.has(suite.id)}
                  model={model}
                  batchMode={batchMode}
                  selected={selected}
                  setSelected={setSelected}
                  onOpenSuite={() => openSuite(suite.id, "")}
                  openPlan={openPlan}
                />
              ))}
            </div>
          </section>
        )}

        {visibleSuites.length > 0 && visibleCategories.length > 0 && (
          <div className="zone-divider">独立技能 · 按类型分类</div>
        )}

        {visibleCategories.map((cat) => {
          const { expanded: isExpanded, shown: shownNames } = cat;
          const uninstalledInCat = cat.visible.filter((n) => isSkillInstallable(model.statusByName[n]));

          return (
            <section key={cat.id} className="sec">
              <div className="sec-head">
                <div className="sec-title-wrap">
                  <h2 className="sec-heading">{cat.title}</h2>
                  <span className="sec-meta">
                    {cat.visible.length} · {cat.blurb}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {uninstalledInCat.length > 0 && (
                    <button
                      type="button"
                      className="show-all text-xs"
                      onClick={() => openPlan("install", uninstalledInCat, cat.title)}
                    >
                      安装本类 ({uninstalledInCat.length})
                    </button>
                  )}
                  {cat.visible.length > 6 && !normalizedQuery && viewTab === "all" && (
                    <button
                      type="button"
                      className="show-all"
                      onClick={() =>
                        setExpandedCatIds((prev) => toggleSetNames(prev, [cat.id], prev.has(cat.id)))
                      }
                    >
                      {isExpanded ? "收起" : `显示全部 (${cat.visible.length})`}{" "}
                      <ChevronRightIcon className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <SkillRowGrid
                names={shownNames}
                groupId={cat.id}
                snapshot={snapshot}
                model={model}
                batchMode={batchMode}
                selected={selected}
                setSelected={setSelected}
                setBatchMode={setBatchMode}
                showScope={viewTab === "recommended" || viewTab === "installed" || Boolean(normalizedQuery)}
                openSkill={openSkill}
                openPlan={openPlan}
              />
            </section>
          );
        })}

        {suiteSearchHits.map(({ suite, names, shown }) => (
          <section key={`hit-${suite.id}`} className="sec">
            <div className="sec-head">
              <div className="sec-title-wrap">
                <h2 className="sec-heading">{suite.title} 内匹配结果</h2>
                <span className="sec-meta">{names.length} 项</span>
              </div>
              {names.length > 12 && (
                <button type="button" className="show-all" onClick={() => openSuite(suite.id, query)}>
                  查看全部 {names.length} 项 <ChevronRightIcon className="size-3.5" />
                </button>
              )}
            </div>
            <SkillRowGrid
              names={shown}
              groupId={suite.id}
              snapshot={snapshot}
              model={model}
              batchMode={batchMode}
              selected={selected}
              setSelected={setSelected}
              setBatchMode={setBatchMode}
              showScope={true}
              fixedScopeLabel={suite.title}
              openSkill={openSkill}
              openPlan={openPlan}
            />
          </section>
        ))}

        {showNonFormal &&
          maturityGroups.map((mg) => {
            const visible = mg.skills.filter((n) => matchedSkillSet.has(n));
            if (visible.length === 0) return null;
            return (
              <section key={mg.id} className="sec">
                <div className="sec-head">
                  <div className="sec-title-wrap">
                    <h2 className="sec-heading">{mg.title}</h2>
                    <span className="sec-meta">
                      {visible.length} · {mg.blurb}
                    </span>
                  </div>
                </div>
                <SkillRowGrid
                  names={visible}
                  groupId="maturity"
                  snapshot={snapshot}
                  model={model}
                  batchMode={batchMode}
                  selected={selected}
                  setSelected={setSelected}
                  setBatchMode={setBatchMode}
                  showScope={false}
                  fixedScopeLabel={mg.title}
                  openSkill={openSkill}
                  openPlan={openPlan}
                />
              </section>
            );
          })}

        {visibleDelegated.length > 0 && (
          <section className="sec" aria-label="外部委托分发">
            <div className="sec-head">
              <div className="sec-title-wrap">
                <h2 className="sec-heading">外部委托分发</h2>
                <span className="sec-meta">
                  {visibleDelegated.length} 项 · 独立安装器自管理 · 本仓仅登记展示，不写入目录
                </span>
              </div>
            </div>
            <div className="suite-grid">
              {visibleDelegated.map((item) => (
                <article
                  key={item.id}
                  data-delegated={item.id}
                  className="suite-card relative"
                >
                  <header className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[16px] font-semibold text-[#1a1918] tracking-tight">
                          {item.title}
                        </h3>
                        <ToneBadge tone={item.detected ? "ok" : "muted"}>
                          {item.detected ? "本机已探测" : "外部委托"}
                        </ToneBadge>
                      </div>
                      <div className="text-[11.5px] text-[#8a867e] mt-0.5">{item.origin}</div>
                    </div>
                    {item.url && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#dad7ce] bg-white px-2.5 py-1 text-xs font-medium text-[#1a1918] hover:bg-[#efede7] shrink-0"
                      >
                        上游仓库
                        <ExternalLinkIcon className="size-3" />
                      </a>
                    )}
                  </header>

                  <p className="text-[13px] text-[#57544f] leading-relaxed">{item.blurb}</p>

                  <footer className="flex items-center justify-between gap-3 pt-2 border-t border-[#f0efe9] text-xs text-[#6a675f]">
                    <span>{item.installHint}</span>
                    {item.detectedDisplay && (
                      <code className="path shrink-0">{item.detectedDisplay}</code>
                    )}
                  </footer>
                </article>
              ))}
            </div>
          </section>
        )}

        {(visibleExternalSources.length > 0 || sourceNotice) && (
          <section className="sec" aria-label="已接入外部技能源">
            <div className="sec-head">
              <div className="sec-title-wrap">
                <h2 className="sec-heading">已接入外部技能源</h2>
                <span className="sec-meta">
                  {visibleExternalSources.length} 项 · 独立登记于 ~/.parking-agents/sources.json · 升级自动保护本地改动
                </span>
              </div>
              <Button size="xs" variant="outline" className="bg-white rounded-lg" onClick={openExternalSource}>
                <PlusIcon className="size-3" />
                添加外部技能
              </Button>
            </div>

            {updatePlan?.sources.map(row => (
              <section key={row.id} aria-label="更新预览" className="mb-3 rounded-xl border bg-white p-4 text-sm space-y-2">
                <h3 className="font-semibold">{row.label} · {{
                  empty: "无可检查项", partial_failure: "部分检查失败", held: "部分暂缓", complete: "检查完成",
                }[updatePlan.summary.status]}</h3>
                {row.checks.map(c => (
                  <p key={c.name} className="break-all">
                    {c.name} · {{
                      up_to_date: "已是最新", update_available: "可更新", source_missing: "找不到本地来源",
                      source_gone: "来源已移除该技能，保留副本", error: "检查失败，可重试",
                      unknown: "缺少比较基线", unsupported: "归档不支持更新",
                    }[c.status]}
                    {c.copies.some(x => x.localChanged) && " · 本地有修改"}
                    {c.locked && " · 已锁定 " + c.locked.replace("sha256:", "").slice(0, 10)}
                    {c.remote && " · 来源 " + c.remote.replace("sha256:", "").slice(0, 10)}
                  </p>
                ))}
                {row.targets.map(t => (
                  <div key={t.key}>
                    <code className="text-xs">{t.display}</code>
                    <FileChanges changes={t.changes} />
                    {(!t.ok || t.error) && (
                      <p className="text-xs text-[#c83e37]">失败：{t.error || "目录操作失败"}</p>
                    )}
                    {t.skipped.map(a => <p key={a.name}>{a.name} · 跳过 · {a.reason}</p>)}
                  </div>
                ))}
                <div className="flex gap-2">
                  <Button size="xs" variant="outline" disabled={!!busySourceKey} onClick={() => setUpdatePlan(null)}>取消</Button>
                  {row.targets.some(t => t.repaired.length + t.created.length > 0) && (
                    <Button size="xs" disabled={!!busySourceKey} onClick={() => void handleUpdateExternalSource(row.id, updatePlan.preview)}>确认更新</Button>
                  )}
                </div>
              </section>
            ))}

            {removePlan && (
              <section aria-label="移除预览" className="mb-3 rounded-xl border border-[#e5a4a0] bg-white p-4 text-sm space-y-2">
                <h3 className="font-semibold text-[#1a1918]">
                  {removePlan.removedSource.label} · 确认解绑外部技能源
                </h3>
                <p className="text-xs text-[#57544f] break-all">
                  将解绑来源 <code className="path">{removePlan.removedSource.id}</code>
                  {removePlan.removedSource.skills.length > 0 && (
                    <>（包含技能：{removePlan.removedSource.skills.join("、")}）</>
                  )}
                  {removePlan.uninstall ? "，并清理未修改的受管副本；含本地修改的副本将受保护保留。" : "，不删除已有安装副本。"}
                </p>
                {removePlan.targets.length === 0 ? (
                  <p className="text-xs text-muted-foreground">当前没有需要变更的受管副本，确认后仅解绑来源登记。</p>
                ) : (
                  removePlan.targets.map((t) => (
                    <div key={t.key} className="text-xs space-y-1">
                      <code className="path font-medium">{t.display}</code>
                      {t.removed.length > 0 && <p>将移除：{t.removed.join("、")}</p>}
                      {(t.materialized ?? []).map((m) => (
                        <p key={`${m.path}:${m.name}`} className="text-[#57544f]">
                          {m.display}/{m.name} 原联接到此共享副本，将转为独立安装
                        </p>
                      ))}
                      {t.skipped.map((s) => (
                        <p key={s.name} className="text-amber-800">
                          {s.name} · 保护跳过 · {copyLabels[s.reason] ?? s.reason}
                        </p>
                      ))}
                    </div>
                  ))
                )}
                <div className="flex gap-2">
                  <Button size="xs" variant="outline" disabled={!!busySourceKey} onClick={() => setRemovePlan(null)}>
                    取消
                  </Button>
                  <Button
                    size="xs"
                    className="bg-[#b42318] hover:bg-[#912018] text-white"
                    disabled={!!busySourceKey || !removePlan.preview}
                    onClick={() => void handleConfirmRemoveExternalSource()}
                  >
                    {busySourceKey === `remove:${removePlan.removedSource.id}` ? <Spinner className="size-3" /> : null}
                    确认移除
                  </Button>
                </div>
              </section>
            )}

            {sourceNotice && (
              <Alert variant={sourceNotice.tone} className="mb-3">
                {sourceNotice.tone === "error" ? (
                  <AlertTriangleIcon className="size-4" />
                ) : (
                  <CheckIcon className="size-4" />
                )}
                <AlertTitle>{sourceNotice.tone === "error" ? "外部源操作异常" : "外部源操作已完成"}</AlertTitle>
                <AlertDescription>{sourceNotice.text}</AlertDescription>
              </Alert>
            )}

            {visibleExternalSources.length > 0 && (
              <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0">
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>外部源与锁定版本</TableHead>
                        <TableHead>包含技能</TableHead>
                        <TableHead>已安装副本状态</TableHead>
                        <TableHead className="text-right">操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleExternalSources.map((src) => {
                        const isUpdating = busySourceKey === `update:${src.id}`;
                        const isRemoving = busySourceKey === `remove:${src.id}`;
                        const rowBusy = busySourceKey !== null;
                        return (
                          <TableRow key={src.id} data-external-source={src.id}>
                            <TableCell className="text-xs">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-[#1a1918]">{src.label}</span>
                                <ToneBadge tone="muted">
                                  {src.kind === "git" ? "Git" : src.kind === "archive" ? "归档包" : "本地目录"}
                                </ToneBadge>
                                {src.scope === "project" && <ToneBadge tone="info">项目级</ToneBadge>}
                              </div>
                              <div className="text-[11px] text-muted-foreground font-mono mt-0.5 break-all">
                                {src.commit ? `${src.ref ?? "HEAD"} @ ${src.commit.slice(0, 12)}` : src.input}
                              </div>
                            </TableCell>
                            <TableCell className="text-xs">
                              <div className="flex flex-wrap gap-1">
                                {(src.skills ?? []).map((sk) => (
                                  <span key={sk.name} className="preview-chip">
                                    {sk.name}
                                  </span>
                                ))}
                              </div>
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {(src.installations?.length ?? 0) === 0 ? (
                                <span>当前无受管副本</span>
                              ) : (
                                <div className="flex flex-wrap gap-1.5">
                                  {src.installations!.map((inst) => (
                                    <ToneBadge
                                      key={`${inst.targetKey}:${inst.skillName}`}
                                      tone={inst.localChanged ? "warn" : "ok"}
                                    >
                                      {inst.display}/{inst.skillName}
                                      {inst.localChanged ? " · 本地有改动" : ""}
                                    </ToneBadge>
                                  ))}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex items-center gap-1.5 justify-end flex-wrap">
                                {src.kind === "archive" && <span className="text-xs">归档不支持更新</span>}
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={rowBusy}
                                  onClick={() => void handleUpdateExternalSource(src.id)}
                                >
                                  {isUpdating ? <Spinner className="size-3" /> : <RefreshCwIcon className="size-3" />}
                                  {src.kind === "archive" ? "查看状态" : "检查更新"}
                                </Button>
                                <Button
                                  size="xs"
                                  variant="outline"
                                  className="border-[#e5a4a0] text-[#b42318] hover:bg-[#fef2f2]"
                                  disabled={rowBusy}
                                  onClick={() => void handleRemoveExternalSource(src, true)}
                                >
                                  {isRemoving ? <Spinner className="size-3" /> : <Trash2Icon className="size-3" />}
                                  移除
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}
          </section>
        )}

        {visibleRetiredSkills.length > 0 && (
          <section className="sec">
            <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0">
              <CardHeader className="px-5 py-4 border-b border-[#eae8e2]">
                <CardTitle className="text-[15px]">本机已退役技能副本 ({visibleRetiredSkills.length})</CardTitle>
                <CardDescription className="text-xs">
                  这些受管副本对应的技能已从仓库移除或改名。未修改副本可直接卸载或随整档同步清理；含本地修改的副本受保护，可打开详情查看差异并备份归档。
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>名称</TableHead>
                      <TableHead>安装位置与说明</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleRetiredSkills.map((item) => (
                      <TableRow key={`retired-${item.name}`}>
                        <TableCell className="font-mono text-xs font-medium text-[#1a1918]">
                          {item.name}
                          {item.renamedTo && (
                            <div className="text-[11px] font-sans text-muted-foreground mt-0.5">
                              替代技能：<code className="path">{item.renamedTo}</code>
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          <div className="flex flex-wrap gap-1.5">
                            {item.copies.map((c) => (
                              <LocalPath
                                key={`${c.locationId}:${c.name}`}
                                display={`${c.display}/${c.name}`}
                                copyPath={c.installDir}
                                reveal={{ kind: "location", locationId: c.locationId, skillName: c.name }}
                              />
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          {item.hasLocalChanges && item.hasRemovableCopy ? (
                            <ToneBadge tone="warn">已退役 · 部分副本有改动</ToneBadge>
                          ) : item.hasLocalChanges ? (
                            <ToneBadge tone="warn">已退役 · 本地有改动</ToneBadge>
                          ) : (
                            <ToneBadge tone="muted">已退役</ToneBadge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <Button size="xs" variant="outline" onClick={() => openSkill(item.name)}>
                              {item.hasLocalChanges ? "查看差异与归档" : "详情"}
                            </Button>
                            {item.hasRemovableCopy && (
                              <Button
                                size="xs"
                                variant="outline"
                                className="border-[#e5a4a0] text-[#b42318] hover:bg-[#fef2f2]"
                                onClick={() => openPlan("uninstall", [item.name], `已退役 ${item.name}`)}
                              >
                                <Trash2Icon className="size-3" /> 卸载
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </section>
        )}

        {showOtherSources && model.otherSources.length > 0 && (
          <section className="sec">
            <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0">
              <CardHeader className="px-5 py-4 border-b border-[#eae8e2]">
                <CardTitle className="text-[15px]">本机其他来源</CardTitle>
                <CardDescription className="text-xs">
                  不由本仓管理，安装与批量卸载不会触碰它们。
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>名称</TableHead>
                      <TableHead>来源与路径</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {model.otherSources.map((item) => {
                      const itemLoc = model.locById.get(item.locationId);
                      const itemCopyPath = itemLoc
                        ? joinNativePath(itemLoc.path, item.name)
                        : `${item.locationDisplay}/${item.name}`;
                      return (
                      <TableRow key={item.key}>
                        <TableCell className="font-mono text-xs">{item.name}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1 flex-wrap">
                            <span>{item.kindLabel} ·</span>
                            <LocalPath
                              display={`${item.locationDisplay}/${item.name}`}
                              copyPath={itemCopyPath}
                              reveal={{ kind: "location", locationId: item.locationId, skillName: item.name }}
                            />
                          </span>
                        </TableCell>
                        <TableCell>
                          {item.isOrphanRepoLink ? (
                            <SkillStatusBadges status={model.statusByName[item.name]} />
                          ) : item.isConflict ? (
                            <ToneBadge tone="bad">与本仓同名冲突</ToneBadge>
                          ) : item.isDup ? (
                            <ToneBadge tone="info">与共享目录重复</ToneBadge>
                          ) : (
                            <ToneBadge tone="muted">独立运行</ToneBadge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {item.isOrphanRepoLink || item.isConflict || item.isDup ? (
                            <Button size="xs" variant="outline" onClick={onNavigateStatus}>
                              去处理
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">保持不动</span>
                          )}
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </section>
        )}

        {visibleSuites.length === 0 &&
          visibleCategories.length === 0 &&
          suiteSearchHits.length === 0 &&
          visibleDelegated.length === 0 &&
          visibleExternalSources.length === 0 &&
          visibleRetiredSkills.length === 0 && (
          <Card className="shadow-xs border-[#e2dfd7] py-12 text-center text-sm text-muted-foreground">
            没有符合当前搜索与筛选条件的技能。
          </Card>
        )}
      </main>

      <BatchFloatingBar
        batchMode={batchMode}
        selected={selected}
        setSelected={setSelected}
        setBatchMode={setBatchMode}
        scopeNames={fullScopeNames}
        recSkills={recSkills}
        model={model}
        openPlan={openPlan}
        onSavePreset={openSavePreset}
        overlayOpen={overlayOpen}
      />
    </>
  );
}
