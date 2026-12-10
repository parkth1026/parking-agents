import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { InstallResult, Snapshot } from "../types";
import { inSet, readersOf } from "../model";
import { useFeedback } from "../components/feedback";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "../components/ui/sheet";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";

const SET_LABEL: Record<string, string> = {
  default: "默认（排除 deprecated + in-progress）",
  progress: "含 in-progress（排除 deprecated）",
  all: "全部",
};

type Preview = { mode: "install" | "uninstall"; results: InstallResult[] };

export function SyncSheet({
  open,
  onOpenChange,
  snapshot,
  refresh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  snapshot: Snapshot;
  refresh: () => Promise<void>;
}) {
  const { notify, confirm } = useFeedback();
  const [set, setSet] = useState("default");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);

  // 默认勾选与 CLI 缺省目标一致：agents + claude，外加已存在的其他 CLI 目标。
  useEffect(() => {
    if (!open) return;
    setSelected(
      new Set(
        snapshot.locations
          .filter((l) => l.cliTarget === "agents" || l.cliTarget === "claude" || (l.cliTarget && l.exists))
          .map((l) => l.id),
      ),
    );
    setPreview(null);
  }, [open, snapshot.locations]);

  const counts = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(snapshot.sets).map(([k, v]) => [k, snapshot.repo.skills.filter((s) => inSet(s, v.excludes)).length]),
      ),
    [snapshot],
  );

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const locations = [...selected];

  const doPreview = async (mode: Preview["mode"]) => {
    setBusy(true);
    try {
      const { results } =
        mode === "install"
          ? await api.install({ locations, set, dryRun: true })
          : await api.uninstallRepo({ locations, dryRun: true });
      setPreview({ mode, results });
    } catch (err) {
      notify("error", "预览失败", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!preview) return;
    if (preview.mode === "uninstall") {
      const ok = await confirm({
        title: "卸载所选目录里全部本仓链接？",
        destructive: true,
        confirmLabel: "卸载",
        description: "只删除指向本仓 skills/ 的链接；外来技能、真实目录与 skills-backup-* 都不动。",
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const { results } =
        preview.mode === "install"
          ? await api.install({ locations, set })
          : await api.uninstallRepo({ locations });
      const failures = results.flatMap((r) => r.failures);
      if (failures.length) notify("error", "部分目录失败", failures.join("\n"));
      else notify("success", preview.mode === "install" ? "同步完成" : "卸载完成", summarize(results, preview.mode));
      onOpenChange(false);
    } catch (err) {
      notify("error", "执行失败", (err as Error).message);
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup side="right" className="max-w-2xl">
        <SheetHeader>
          <SheetTitle>按套档批量同步</SheetTitle>
          <SheetDescription>
            与 CLI <code>install-skills.mjs --set</code> 同义：把套档内的本仓技能链接进所选目录，并收走套档外的本仓旧链接；
            外来技能不受影响。先预览，再执行。
          </SheetDescription>
        </SheetHeader>
        <SheetPanel className="space-y-5">
          <section className="space-y-2">
            <h3 className="font-medium text-sm">套档</h3>
            <div className="grid gap-1.5">
              {Object.keys(snapshot.sets).map((key) => (
                <label key={key} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="set"
                    checked={set === key}
                    onChange={() => {
                      setSet(key);
                      setPreview(null);
                    }}
                  />
                  {SET_LABEL[key] ?? key} · {counts[key]} 个
                </label>
              ))}
            </div>
          </section>
          <section className="space-y-2">
            <h3 className="font-medium text-sm">目标目录</h3>
            <div className="grid gap-1.5">
              {snapshot.locations.map((loc) => {
                const readers = readersOf(loc.id, snapshot.agents);
                return (
                  <label key={loc.id} className="flex items-start gap-2 text-sm">
                    <Checkbox
                      className="mt-0.5"
                      checked={selected.has(loc.id)}
                      onCheckedChange={() => {
                        toggle(loc.id);
                        setPreview(null);
                      }}
                    />
                    <span>
                      <code>{loc.label}</code>
                      {!loc.exists ? <span className="text-muted-foreground">（不存在，执行时创建）</span> : null}
                      <span className="block text-muted-foreground text-xs">
                        {readers.length ? `被 ${readers.map((a) => a.name).join("、")} 读取` : "无已登记的读取方"}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </section>
          {preview ? (
            <section className="space-y-2">
              <h3 className="font-medium text-sm">预览（尚未改动任何东西）</h3>
              {preview.results.map((r) => (
                <details key={r.location} className="rounded-md border p-2 text-xs" open={preview.results.length === 1}>
                  <summary className={cn("cursor-pointer", r.failures.length && "text-destructive")}>
                    {snapshot.locations.find((l) => l.id === r.location)?.label}：{summarize([r], preview.mode)}
                  </summary>
                  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-muted-foreground">{r.log.join("\n")}</pre>
                </details>
              ))}
            </section>
          ) : null}
        </SheetPanel>
        <SheetFooter>
          <Button
            variant="destructive-outline"
            disabled={busy || locations.length === 0}
            onClick={() => void doPreview("uninstall")}
          >
            预览卸载本仓链接
          </Button>
          <div className="flex-1" />
          <Button variant="outline" disabled={busy || locations.length === 0} onClick={() => void doPreview("install")}>
            预览同步
          </Button>
          <Button disabled={busy || !preview} onClick={() => void apply()}>
            {busy ? <Spinner className="size-3.5" /> : null}
            {preview?.mode === "uninstall" ? "执行卸载" : "执行同步"}
          </Button>
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}

function summarize(results: (InstallResult & { remaining?: string[] })[], mode: Preview["mode"]): string {
  const sum = (key: keyof InstallResult) => results.reduce((n, r) => n + ((r[key] as string[] | undefined)?.length ?? 0), 0);
  if (mode === "uninstall") return `移除 ${sum("removed")} 个本仓链接`;
  const parts = [
    `新建 ${sum("created")}`,
    `保持 ${sum("kept")}`,
    `改指 ${sum("repointed")}`,
    `真实目录转链接 ${sum("converted")}`,
    `收走套档外 ${sum("outOfSet")}`,
    `清坏链接 ${sum("removed")}`,
  ];
  const failures = sum("failures");
  return parts.join(" · ") + (failures ? ` · 失败 ${failures}` : "");
}
