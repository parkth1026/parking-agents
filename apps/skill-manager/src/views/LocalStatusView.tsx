import { useMemo, useState } from "react";
import { AlertTriangleIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, FolderIcon, FolderOpenIcon, ShieldCheckIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { api } from "~/api";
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
  formatAgentNames,
  formatAgentWriteDest,
  toggleAgentId,
  type DirectoryIssue,
  type WorkspaceModel,
} from "~/model";
import type { AgentInfo, SkillEntry, Snapshot } from "~/types";

type ForeignTargetRef = { locationId: string; locationDisplay: string; name: string };

interface ForeignEntryRow {
  key: string;
  locationId: string;
  locationDisplay: string;
  locationPath: string;
  entry: SkillEntry;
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
  onFixIssue,
  onOpenForeign,
}: {
  model: WorkspaceModel;
  issues: DirectoryIssue[];
  onFixIssue: (issue: DirectoryIssue) => Promise<void>;
  onOpenForeign: (target: ForeignTargetRef) => void;
}) {
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [removingDuplicates, setRemovingDuplicates] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const [fixNotice, setFixNotice] = useState<string | null>(null);
  const dupIssues = issues.filter((i) => i.kind === "duplicate-remove" && i.preview);
  const dupCount = dupIssues.length;

  const removeDuplicates = async () => {
    setFixError(null);
    setFixNotice(null);
    setRemovingDuplicates(true);
    let doneCount = 0;
    try {
      for (const iss of dupIssues) {
        setFixingId(iss.id);
        try {
          await onFixIssue(iss);
        } catch (err) {
          setFixError(`已移除 ${doneCount}/${dupCount} 项。在 ${iss.locationDisplay}/${iss.skillName} 停止。${(err as Error).message}`);
          return;
        }
        doneCount++;
      }
      setFixNotice(`已移除 ${doneCount} 个重复副本。可在「历史」页查看卸载记录。`);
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
          保留坏链接与外来目录。仅可移除与共享副本一致的受管重复安装。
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
  onOpenForeign,
}: {
  rows: ForeignEntryRow[];
  notice: string | null;
  onOpenForeign: (target: ForeignTargetRef) => void;
}) {
  if (rows.length === 0 && !notice) return null;

  const badgeForStatus = (status: SkillEntry["status"]): { label: string; tone: "info" | "muted" | "warn" | "bad" } => {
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
                const badge = badgeForStatus(row.entry.status);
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
      const res = await api.applySkills({
        verb: "uninstall",
        agents: [],
        skills: skillNames,
        onlyKeys: [locKey],
      });
      setConfirmClearKey(null);
      setDirNotice(locDisplay + " · 移除 " + (res.targets[0]?.removed.length ?? 0) + " 项。"
        + res.targets.flatMap(t => t.skipped.map(item => `${item.name} · ${item.reason}`)).join("，"));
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
}: {
  snapshot: Snapshot;
  selectedAgents: string[];
  setSelectedAgents: React.Dispatch<React.SetStateAction<string[]>>;
  model: WorkspaceModel;
  onFixIssue: (issue: DirectoryIssue) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const foreignRows = useMemo<ForeignEntryRow[]>(() => {
    const out: ForeignEntryRow[] = [];
    for (const loc of model.uniqueLocations) {
      if (!loc.exists) continue;
      for (const e of loc.entries) {
        if (
          e.status === "foreign-link" ||
          e.status === "foreign-dir" ||
          e.status === "broken-link" ||
          e.status === "repo-link" ||
          e.status === "anomaly"
        ) {
          out.push({
            key: `${loc.id}:${e.name}`,
            locationId: loc.id,
            locationDisplay: loc.display,
            locationPath: loc.path,
            entry: e,
          });
        }
      }
    }
    return out;
  }, [model.uniqueLocations]);

  const [subTab, setSubTab] = useState<string>(() =>
    model.issues.length > 0 || foreignRows.length > 0 ? "issues" : "agents",
  );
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

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="hero-title">本机状态与目录路由</h1>
          <p className="page-sub mt-1">
            查看 {snapshot.agents.length} 个编程 Agent 的读取路径和安装位置，核对坏链接、重复加载与同名冲突。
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
              : "仅可移除两处均已同步的受管重复副本"}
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
          <IssuesOverviewCard
            model={model}
            issues={model.issues}
            onFixIssue={onFixIssue}
            onOpenForeign={setSelectedForeign}
          />
          <ForeignEntriesCard
            rows={foreignRows}
            notice={foreignNotice}
            onOpenForeign={setSelectedForeign}
          />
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
          onClose={() => setSelectedForeign(null)}
          onCompleted={async (notice) => {
            setForeignNotice(notice);
            await onRefresh();
          }}
        />
      )}
    </div>
  );
}
