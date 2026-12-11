import { useMemo, useState } from "react";
import { AlertTriangleIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, FolderIcon, FolderOpenIcon, ShieldCheckIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { api } from "~/api";
import { LocalPath, joinNativePath } from "~/components/LocalPath";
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
  formatAgentNames,
  formatAgentWriteDest,
  toggleAgentId,
  type DirectoryIssue,
  type WorkspaceModel,
} from "~/model";
import type { AgentInfo, Snapshot } from "~/types";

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
  snapshot,
  model,
  issues,
  onFixIssue,
}: {
  snapshot: Snapshot;
  model: WorkspaceModel;
  issues: DirectoryIssue[];
  onFixIssue: (issue: DirectoryIssue) => Promise<void>;
}) {
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [batchLabel, setBatchLabel] = useState<string | null>(null);
  const [fixError, setFixError] = useState<string | null>(null);
  const [fixNotice, setFixNotice] = useState<string | null>(null);
  const brokenIssues = issues.filter((i) => i.kind === "broken-link");
  const dupIssues = issues.filter((i) => i.kind === "duplicate-remove");
  const brokenCount = brokenIssues.length;
  const dupCount = dupIssues.length;

  const runBatchFix = (batch: DirectoryIssue[], label: string) => {
    if (batch.length === 0) return;
    setFixError(null);
    setFixNotice(null);
    setBatchLabel(label);
    let doneCount = 0;
    let aborted = false;
    void batch
      .reduce(async (chain, iss) => {
        await chain;
        if (aborted) return;
        setFixingId(iss.id);
        try {
          await onFixIssue(iss);
          doneCount += 1;
        } catch (err) {
          aborted = true;
          setFixError(`已处理 ${doneCount}/${batch.length} 项，后续失败（${iss.locationDisplay}/${iss.skillName}）：${(err as Error).message}`);
        }
      }, Promise.resolve())
      .finally(() => {
        setFixingId(null);
        setBatchLabel(null);
        if (!aborted && doneCount > 0) {
          setFixNotice(`已完成「${label}」：共处理 ${doneCount} 项（涉及备份的条目均可在「历史」页一键恢复）。`);
        }
      });
  };

  return (
    <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0 overflow-hidden">
      <CardHeader className="px-5 py-4 border-b border-[#eae8e2]">
        <CardTitle className="text-[15px]">目录问题与三色风险分级修复</CardTitle>
        <CardDescription className="text-xs">
          坏链接（琥珀）直接重链/清理；重复加载（蓝）先备份再移除私有副本；同名冲突（红）涉及外来真实目录接管，需逐项确认。所有备份均可在「历史」一键恢复。
        </CardDescription>
        {(brokenCount > 0 || dupCount > 0) && (
          <CardAction>
            <div className="flex items-center gap-2 flex-wrap">
              {brokenCount > 0 && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={fixingId !== null}
                  onClick={() => runBatchFix(brokenIssues, "修复全部坏链接")}
                >
                  {batchLabel === "修复全部坏链接" ? <Spinner className="size-3" /> : null}
                  一键修复全部坏链接 ({brokenCount})
                </Button>
              )}
              {dupCount > 0 && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={fixingId !== null}
                  onClick={() => runBatchFix(dupIssues, "备份并去重全部重复加载")}
                >
                  {batchLabel === "备份并去重全部重复加载" ? <Spinner className="size-3" /> : null}
                  一键备份去重 ({dupCount})
                </Button>
              )}
            </div>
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
                  return (
                  <TableRow key={iss.id}>
                    <TableCell className="whitespace-normal align-top">
                      <ToneBadge tone={iss.tone}>{iss.kindLabel}</ToneBadge>
                    </TableCell>
                    <TableCell className="whitespace-normal break-words align-top font-mono text-xs font-medium text-[#1a1918]">
                      {iss.skillName}
                    </TableCell>
                    <TableCell className="whitespace-normal break-all align-top">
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
                    <TableCell className="whitespace-normal align-top text-right">
                      <Button
                        size="xs"
                        variant={iss.kind === "conflict-takeover" ? "outline" : "default"}
                        className={cn(
                          iss.kind === "conflict-takeover" &&
                            "border-[#e5a4a0] text-[#b42318] hover:bg-[#fef2f2]",
                        )}
                        disabled={fixingId !== null}
                        onClick={async () => {
                          setFixingId(iss.id);
                          setFixError(null);
                          setFixNotice(null);
                          try {
                            await onFixIssue(iss);
                            setFixNotice(`已处理 ${iss.locationDisplay}/${iss.skillName}（${iss.fixLabel}）。`);
                          } catch (err) {
                            setFixError(`${iss.locationDisplay}/${iss.skillName}：${(err as Error).message}`);
                          } finally {
                            setFixingId(null);
                          }
                        }}
                      >
                        {fixingId === iss.id ? <Spinner className="size-3" /> : null}
                        {iss.fixLabel}
                      </Button>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
          <CardFooter className="bg-[#faf9f6] border-t border-[#eae8e2] px-5 py-3 text-xs text-muted-foreground flex justify-between flex-wrap gap-2">
            <span className="inline-flex items-center gap-1 flex-wrap">
              <span>所有备份文件统一存放在</span>
              <LocalPath
                display={snapshot.backupDisplay ?? "~/.parking-agents/backups"}
                copyPath={snapshot.backupRoot ?? joinNativePath(snapshot.home, ".parking-agents/backups")}
                reveal={{ kind: "backup-root" }}
              />
              <span>，可在「历史」页一键还原。</span>
            </span>
            <span>
              低风险：{brokenCount} 项坏链接 · 中高风险：{issues.length - brokenCount} 项需备份目录
            </span>
          </CardFooter>
        </>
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
}: {
  model: WorkspaceModel;
  onRefresh: () => Promise<void>;
}) {
  const [showEmptyDirs, setShowEmptyDirs] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmClearKey, setConfirmClearKey] = useState<string | null>(null);
  const [dirError, setDirError] = useState<string | null>(null);
  const [dirNotice, setDirNotice] = useState<string | null>(null);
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
    try {
      await api.applySkills({
        verb: "uninstall",
        agents: [],
        skills: skillNames,
        onlyKeys: [locKey],
      });
      setConfirmClearKey(null);
      setDirNotice(`已从 ${locDisplay} 移除 ${skillNames.length} 条本仓技能链接（外来目录未动，可在「历史」一键恢复）。`);
      await onRefresh();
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
          支持按目录展开查看已安装的本仓技能、单独移除或清空某个停用宿主目录的本仓链接（绝不触碰外来真实目录）。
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
              const repoNames: string[] = [];
              let foreignCount = 0;
              let brokenCount = 0;
              for (const e of loc.entries) {
                if (e.status === "repo-link") repoNames.push(e.name);
                else if (e.status === "foreign-dir" || e.status === "foreign-link") foreignCount += 1;
                else if (e.status === "broken-link") brokenCount += 1;
              }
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
                    {isExpanded && repoNames.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1 pt-2 border-t border-[#eae8e2]">
                        {repoNames.map((name) => (
                          <span
                            key={name}
                            className="inline-flex items-center gap-1 rounded-md border border-[#d6d3cb] bg-[#faf9f6] px-1.5 py-0.5 font-mono text-[11px] text-[#1a1918]"
                          >
                            {name}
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
                    {repoNames.length > 0 ? (
                      <div className="flex items-center justify-end gap-1 flex-wrap">
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => setExpandedKey(isExpanded ? null : loc.normalizedKey)}
                        >
                          {isExpanded ? <ChevronDownIcon className="size-3" /> : <ChevronRightIcon className="size-3" />}
                          明细
                        </Button>
                        {isConfirmingClear ? (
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
                        )}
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
}: {
  snapshot: Snapshot;
  selectedAgents: string[];
  setSelectedAgents: React.Dispatch<React.SetStateAction<string[]>>;
  model: WorkspaceModel;
  onFixIssue: (issue: DirectoryIssue) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [subTab, setSubTab] = useState<string>(() => (model.issues.length > 0 ? "issues" : "agents"));
  const detectedCount = useMemo(
    () => snapshot.agents.filter((a) => a.detected).length,
    [snapshot.agents],
  );
  const existingLocCount = useMemo(
    () => model.uniqueLocations.filter((l) => l.exists).length,
    [model.uniqueLocations],
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="hero-title">本机状态与目录路由</h1>
          <p className="page-sub mt-1">
            核查本机 18 个编程 Agent 的读取路径与实际写入推导决策，安全修复坏链接、重复加载与同名外来冲突。
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 mb-6">
        <Card className="shadow-xs border-[#e2dfd7] py-4 px-5 gap-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>目录健康度</span>
            <ShieldCheckIcon className="size-4 text-[#78746c]" />
          </div>
          <div className="text-xl font-semibold text-[#1a1918]">
            {model.issues.length === 0 ? "全部正常" : `${model.issues.length} 项待处理`}
          </div>
          <div className="text-xs text-muted-foreground">
            {model.issues.length === 0
              ? "无坏链接、重复加载或同名冲突"
              : "支持先备份至 ~/.parking-agents/backups 再安全修复"}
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
            共监控 {model.uniqueLocations.length} 个去重物理路径 · 其他来源 {model.otherSources.length} 项
          </div>
        </Card>
      </div>

      <Tabs value={subTab} onValueChange={setSubTab}>
        <TabsList className="bg-[#e8e6df] p-1 rounded-[10px] mb-4">
          <TabsTrigger value="issues">
            目录问题{model.issues.length > 0 ? ` (${model.issues.length})` : " (0)"}
          </TabsTrigger>
          <TabsTrigger value="agents">Agent 路由 ({snapshot.agents.length})</TabsTrigger>
          <TabsTrigger value="locations">技能目录 ({model.uniqueLocations.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="issues">
          <IssuesOverviewCard snapshot={snapshot} model={model} issues={model.issues} onFixIssue={onFixIssue} />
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
          <LocationsOverviewCard model={model} onRefresh={onRefresh} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
