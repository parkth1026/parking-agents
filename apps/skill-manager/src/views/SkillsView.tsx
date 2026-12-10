import { useMemo, useState } from "react";
import { AlertTriangleIcon, ChevronDownIcon, RefreshCcwIcon, SearchIcon } from "lucide-react";
import { api } from "../api";
import type { AgentInfo, Snapshot } from "../types";
import { buildRows, KIND_LABEL, readersOf, type Cell, type Row } from "../model";
import { useFeedback } from "../components/feedback";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { SyncSheet } from "./SyncSheet";
import { cn } from "../lib/utils";

type OriginFilter = "all" | "repo" | "foreign" | "problem";

const ORIGIN_FILTERS: { id: OriginFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "repo", label: "本仓技能" },
  { id: "foreign", label: "外来技能" },
  { id: "problem", label: "有问题" },
];

export function SkillsView({ snapshot, refresh }: { snapshot: Snapshot; refresh: () => Promise<void> }) {
  const { notify, confirm } = useFeedback();
  const [query, setQuery] = useState("");
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [showUndetected, setShowUndetected] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const agents = useMemo(
    () => snapshot.agents.filter((a) => (showUndetected || a.detected) && a.skillLocations.length > 0),
    [snapshot, showUndetected],
  );
  const rows = useMemo(() => buildRows(snapshot, agents), [snapshot, agents]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (origin === "repo" && row.origin !== "repo") return false;
      if (origin === "foreign" && row.origin !== "foreign") return false;
      if (origin === "problem" && !row.hasProblem) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        (row.description ?? "").toLowerCase().includes(q) ||
        (row.repoSkill?.category ?? "").toLowerCase().includes(q)
      );
    });
  }, [rows, query, origin]);
  const problemCount = rows.filter((r) => r.hasProblem).length;

  const run = async (label: string, action: () => Promise<string | undefined>) => {
    setBusy(true);
    try {
      const detail = await action();
      notify("success", label, detail);
    } catch (err) {
      notify("error", `${label}失败`, (err as Error).message);
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const installInto = (row: Row, locationId: string, label: string) =>
    run(`已把 ${row.name} 装到 ${label}`, async () => {
      const { results } = await api.install({ locations: [locationId], skills: [row.name] });
      const failures = results.flatMap((r) => r.failures);
      if (failures.length) throw new Error(failures.join("\n"));
      const converted = results.flatMap((r) => r.converted);
      return converted.length ? `原有真实目录已移到 skills-backup-*：${converted.join("；")}` : undefined;
    });

  const removeFrom = async (row: Row, locationId: string, label: string, kind: string) => {
    const readers = readersOf(locationId, snapshot.agents).map((a) => a.name);
    const realDir = kind === "skill-dir" || kind === "no-skill-dir" || kind === "loose-file";
    const ok = await confirm({
      title: `从 ${label} 移除 ${row.name}？`,
      destructive: true,
      confirmLabel: "移除",
      description: (
        <div className="space-y-2">
          <p>
            受影响的 Agent：<strong>{readers.join("、") || "无"}</strong>
            {readers.length > 1 ? "（这是共享目录，它们都会失去这个技能）" : ""}。
          </p>
          <p>
            {realDir
              ? "这是一个真实目录：不会被删除，会被移到同级的 skills-backup-<时间戳>/ 文件夹，移回即可恢复。"
              : "这是一个链接：只删除链接本身，链接指向的源目录不受影响。"}
          </p>
        </div>
      ),
    });
    if (!ok) return;
    await run(`已从 ${label} 移除 ${row.name}`, async () => {
      const result = await api.remove({ location: locationId, names: [row.name] });
      if (result.failures.length) throw new Error(result.failures.join("\n"));
      const backups = result.removed.filter((r) => r.backup).map((r) => r.backup);
      return backups.length ? `备份位置：${backups.join("；")}` : undefined;
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="[&_input]:ps-8"
            placeholder="搜索技能名、描述或分类"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        </div>
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {ORIGIN_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setOrigin(f.id)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs",
                origin === f.id ? "bg-card font-medium shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
              {f.id === "problem" && problemCount > 0 ? ` (${problemCount})` : ""}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={showUndetected} onCheckedChange={(v) => setShowUndetected(Boolean(v))} />
          显示未检测到的 Agent
        </label>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-muted-foreground text-xs">
            {filtered.length}/{rows.length} 行
          </span>
          <Button onClick={() => setSyncOpen(true)} disabled={busy}>
            <RefreshCcwIcon className="size-4" />
            按套档批量同步…
          </Button>
        </div>
      </div>

      <Legend />

      <div className="matrix-scroll rounded-lg border bg-card">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b">
              <th className="sticky-col min-w-72 px-3 py-2 text-left font-medium">技能</th>
              {agents.map((agent) => (
                <th key={agent.id} className="min-w-28 px-2 py-2 text-center font-medium">
                  <Tooltip>
                    <TooltipTrigger render={<span className="cursor-help" />}>
                      <span className={cn(!agent.detected && "text-muted-foreground")}>{agent.name}</span>
                    </TooltipTrigger>
                    <TooltipPopup className="max-w-sm">
                      <AgentLocationsHint agent={agent} snapshot={snapshot} />
                    </TooltipPopup>
                  </Tooltip>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => (
              <tr key={row.name} className="border-b last:border-b-0 hover:bg-accent/40">
                <td className="sticky-col px-3 py-1.5 align-top">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{row.name}</span>
                    {row.repoSkill ? (
                      <Badge variant="secondary" size="sm">
                        {row.repoSkill.category ?? "本仓"}
                      </Badge>
                    ) : (
                      <Badge variant="info" size="sm">
                        外来
                      </Badge>
                    )}
                  </div>
                  {row.description ? (
                    <p className="line-clamp-1 max-w-md text-muted-foreground text-xs" title={row.description}>
                      {row.description}
                    </p>
                  ) : null}
                </td>
                {agents.map((agent) => (
                  <td key={agent.id} className="px-2 py-1.5 text-center align-middle">
                    <CellMenu
                      row={row}
                      agent={agent}
                      cell={row.cells[agent.id]!}
                      snapshot={snapshot}
                      busy={busy}
                      onInstall={installInto}
                      onRemove={removeFrom}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 ? <p className="p-6 text-center text-muted-foreground">没有匹配的技能。</p> : null}
      </div>

      <SyncSheet open={syncOpen} onOpenChange={setSyncOpen} snapshot={snapshot} refresh={refresh} />
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-3 text-muted-foreground text-xs">
      <span className="flex items-center gap-1">
        <StatusPill status="repo" /> 已装（链接到本仓）
      </span>
      <span className="flex items-center gap-1">
        <StatusPill status="foreign" /> 已装（外来/真实目录）
      </span>
      <span className="flex items-center gap-1">
        <StatusPill status="duplicate" /> 同一 Agent 从多个目录看到（会重复加载）
      </span>
      <span className="flex items-center gap-1">
        <StatusPill status="broken" /> 坏链接或无效条目
      </span>
      <span>“经共享”= 通过 ~/.agents/skills 等共享目录生效。点击格子可安装或移除。</span>
    </div>
  );
}

function StatusPill({ status, count }: { status: Cell["status"]; count?: number }) {
  const map = {
    repo: { cls: "bg-success/12 text-success-foreground", text: "✓" },
    foreign: { cls: "bg-info/12 text-info-foreground", text: "外" },
    duplicate: { cls: "bg-warning/16 text-warning-foreground", text: `重复${count ? `×${count}` : ""}` },
    broken: { cls: "bg-destructive/12 text-destructive-foreground", text: "坏" },
    none: { cls: "text-muted-foreground/60", text: "—" },
  }[status];
  return (
    <span className={cn("inline-flex h-5 min-w-6 items-center justify-center rounded px-1.5 font-medium text-xs", map.cls)}>
      {map.text}
    </span>
  );
}

function AgentLocationsHint({ agent, snapshot }: { agent: AgentInfo; snapshot: Snapshot }) {
  return (
    <div className="space-y-1 text-xs">
      <p className="font-medium">
        {agent.name} {agent.detected ? "（已检测到）" : "（未检测到）"}
      </p>
      <p>读取的技能目录（按顺序）：</p>
      <ul className="list-disc ps-4">
        {agent.skillLocations.map((id) => {
          const loc = snapshot.locations.find((l) => l.id === id);
          return (
            <li key={id}>
              {loc?.label ?? id}
              {loc && !loc.exists ? "（不存在）" : ""}
            </li>
          );
        })}
      </ul>
      {agent.skillNote ? <p className="text-muted-foreground">{agent.skillNote}</p> : null}
    </div>
  );
}

function CellMenu({
  row,
  agent,
  cell,
  snapshot,
  busy,
  onInstall,
  onRemove,
}: {
  row: Row;
  agent: AgentInfo;
  cell: Cell;
  snapshot: Snapshot;
  busy: boolean;
  onInstall: (row: Row, locationId: string, label: string) => void;
  onRemove: (row: Row, locationId: string, label: string, kind: string) => void;
}) {
  const present = new Set(cell.hits.map((h) => h.location.id));
  const installable = row.repoSkill
    ? agent.skillLocations
        .filter((id) => !present.has(id))
        .map((id) => snapshot.locations.find((l) => l.id === id))
        .filter((l) => l !== undefined)
    : [];
  const viaShared = cell.hits.length > 0 && cell.hits.every((h) => h.location.shared);
  const empty = cell.hits.length === 0 && installable.length === 0;

  if (empty) return <StatusPill status="none" />;

  return (
    <Menu>
      <MenuTrigger
        disabled={busy}
        render={
          <button
            type="button"
            className="inline-flex flex-col items-center gap-0.5 rounded px-1 py-0.5 hover:bg-accent"
            aria-label={`${row.name} 在 ${agent.name} 的安装状态`}
          />
        }
      >
        <span className="inline-flex items-center gap-0.5">
          <StatusPill status={cell.status} count={cell.hits.length} />
          <ChevronDownIcon className="size-3 text-muted-foreground" />
        </span>
        {viaShared ? <span className="text-[10px] text-muted-foreground leading-none">经共享</span> : null}
      </MenuTrigger>
      <MenuPopup align="center" className="min-w-72">
        {cell.hits.length > 0 ? (
          <MenuGroup>
            <MenuGroupLabel>
              {agent.name} 当前看到的 {row.name}
            </MenuGroupLabel>
            {cell.hits.map((hit) => (
              <MenuItem
                key={hit.location.id}
                onClick={() => onRemove(row, hit.location.id, hit.location.label, hit.entry.kind)}
                className="flex-col items-start gap-0"
              >
                <span className="flex items-center gap-1">
                  {hit.entry.kind === "dead-link" || hit.entry.kind === "bad-link" ? (
                    <AlertTriangleIcon className="size-3.5 text-destructive" />
                  ) : null}
                  从 {hit.location.label} 移除
                </span>
                <span className="text-muted-foreground text-xs">
                  {KIND_LABEL[hit.entry.kind]}
                  {hit.entry.linkTarget ? ` → ${hit.entry.linkTarget}` : ""}
                </span>
              </MenuItem>
            ))}
          </MenuGroup>
        ) : null}
        {cell.hits.length > 0 && installable.length > 0 ? <MenuSeparator /> : null}
        {installable.length > 0 ? (
          <MenuGroup>
            <MenuGroupLabel>安装本仓 {row.name}</MenuGroupLabel>
            {installable.map((loc) => (
              <MenuItem key={loc.id} onClick={() => onInstall(row, loc.id, loc.label)} className="flex-col items-start gap-0">
                <span>装到 {loc.label}</span>
                <span className="text-muted-foreground text-xs">
                  {loc.shared
                    ? `共享目录：${readersOf(loc.id, snapshot.agents).map((a) => a.name).join("、")} 都会读到`
                    : `${agent.name} 专属目录`}
                </span>
              </MenuItem>
            ))}
          </MenuGroup>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
