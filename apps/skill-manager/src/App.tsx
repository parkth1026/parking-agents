import { useCallback, useEffect, useMemo, useState } from "react";
import { BotIcon, FileTextIcon, MoonIcon, PackageIcon, RefreshCwIcon, SunIcon } from "lucide-react";
import { api } from "./api";
import type { Snapshot } from "./types";
import { FeedbackProvider } from "./components/feedback";
import { SkillsView } from "./views/SkillsView";
import { PromptsView } from "./views/PromptsView";
import { AgentsView } from "./views/AgentsView";
import { Button } from "./components/ui/button";
import { Spinner } from "./components/ui/spinner";
import { cn } from "./lib/utils";

type Tab = "skills" | "prompts" | "agents";

const TABS: { id: Tab; label: string; icon: typeof PackageIcon }[] = [
  { id: "skills", label: "技能", icon: PackageIcon },
  { id: "prompts", label: "System Prompt", icon: FileTextIcon },
  { id: "agents", label: "Agent 与目录", icon: BotIcon },
];

function initialTab(): Tab {
  const hash = location.hash.replace("#", "");
  return TABS.some((t) => t.id === hash) ? (hash as Tab) : "skills";
}

export function App() {
  return (
    <FeedbackProvider>
      <Shell />
    </FeedbackProvider>
  );
}

function Shell() {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setSnapshot(await api.state());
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

  useEffect(() => {
    history.replaceState(null, "", `#${tab}`);
  }, [tab]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const detectedCount = useMemo(() => snapshot?.agents.filter((a) => a.detected).length ?? 0, [snapshot]);

  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      <header className="flex items-center gap-4 border-b bg-card px-5 py-3">
        <div className="min-w-0">
          <h1 className="font-semibold text-base">技能管理器</h1>
          <p className="truncate text-muted-foreground text-xs" title={snapshot?.repo.root}>
            {snapshot
              ? `本仓 ${snapshot.repo.skills.length} 个技能 · 检测到 ${detectedCount}/${snapshot.agents.length} 个 Agent · ${snapshot.repo.root}`
              : "正在读取本机状态…"}
          </p>
        </div>
        <nav className="ml-4 flex gap-1 rounded-lg bg-muted p-1" aria-label="页签">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-current={tab === id ? "page" : undefined}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors",
                tab === id ? "bg-card font-medium shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {snapshot ? (
            <span className="text-muted-foreground text-xs">
              扫描于 {new Date(snapshot.scannedAt).toLocaleTimeString()}
            </span>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
            {loading ? <Spinner className="size-3.5" /> : <RefreshCwIcon className="size-3.5" />}
            刷新
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="切换明暗" onClick={() => setDark((d) => !d)}>
            {dark ? <SunIcon /> : <MoonIcon />}
          </Button>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-auto p-5">
        {error ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/8 p-4 text-sm">
            读取失败：{error}
          </div>
        ) : !snapshot ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Spinner className="size-4" /> 正在扫描各 Agent 的技能目录与指令文件…
          </div>
        ) : tab === "skills" ? (
          <SkillsView snapshot={snapshot} refresh={refresh} />
        ) : tab === "prompts" ? (
          <PromptsView snapshot={snapshot} refresh={refresh} />
        ) : (
          <AgentsView snapshot={snapshot} refresh={refresh} />
        )}
      </main>
    </div>
  );
}
