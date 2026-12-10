import { ExternalLinkIcon } from "lucide-react";
import { api } from "../api";
import type { EntryKind, Snapshot } from "../types";
import { KIND_LABEL, readersOf } from "../model";
import { useFeedback } from "../components/feedback";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";

const CONFIDENCE = {
  verified: { variant: "success", text: "已核实" },
  "local-only": { variant: "warning", text: "仅本机观察" },
  unverified: { variant: "error", text: "未核实" },
} as const;

const PROBLEM_KINDS: EntryKind[] = ["dead-link", "bad-link", "no-skill-dir", "loose-file"];

export function AgentsView({ snapshot, refresh }: { snapshot: Snapshot; refresh: () => Promise<void> }) {
  const { notify, confirm } = useFeedback();

  const cleanDead = async (locationId: string) => {
    const loc = snapshot.locations.find((l) => l.id === locationId)!;
    const dead = loc.entries.filter((e) => e.kind === "dead-link").map((e) => e.name);
    const ok = await confirm({
      title: `清理 ${loc.label} 里的 ${dead.length} 个坏链接？`,
      description: <p className="break-all">{dead.join("、")}</p>,
      confirmLabel: "清理",
      destructive: true,
    });
    if (!ok) return;
    try {
      const result = await api.remove({ location: locationId, names: dead });
      if (result.failures.length) notify("error", "部分清理失败", result.failures.join("\n"));
      else notify("success", `已清理 ${result.removed.length} 个坏链接`);
    } catch (err) {
      notify("error", "清理失败", (err as Error).message);
    }
    await refresh();
  };

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="font-semibold text-sm">Agent 登记表</h2>
        <p className="text-muted-foreground text-xs">
          路径来自 <code>scripts/agent-registry.mjs</code>，每条带官方文档或本机观察依据。环境变量（如 CODEX_HOME、CLAUDE_CONFIG_DIR）会改写根目录。
        </p>
        <div className="overflow-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left text-xs">
              <tr>
                <th className="px-3 py-2 font-medium">Agent</th>
                <th className="px-3 py-2 font-medium">检测</th>
                <th className="px-3 py-2 font-medium">技能目录（按读取顺序）</th>
                <th className="px-3 py-2 font-medium">指令文件</th>
                <th className="px-3 py-2 font-medium">依据</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.agents.map((agent) => {
                const c = CONFIDENCE[agent.confidence];
                return (
                  <tr key={agent.id} className="border-b align-top last:border-b-0">
                    <td className="px-3 py-2">
                      <p className="font-medium">{agent.name}</p>
                      <Badge variant={c.variant} size="sm">
                        {c.text}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {agent.detected ? (
                        <Badge variant="success" size="sm">
                          已检测到
                        </Badge>
                      ) : (
                        <Badge variant="outline" size="sm">
                          未检测到
                        </Badge>
                      )}
                      <p className="mt-1 text-muted-foreground">{agent.detectReason}</p>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {agent.skillLocations.length === 0 ? (
                        <span className="font-sans text-muted-foreground">{agent.skillNote ?? "无用户级技能目录"}</span>
                      ) : (
                        agent.skillLocations.map((id) => {
                          const loc = snapshot.locations.find((l) => l.id === id);
                          return (
                            <p key={id} className={loc?.exists ? "" : "text-muted-foreground"}>
                              {loc?.path ?? id}
                              {loc?.shared ? <span className="font-sans text-info-foreground"> · 共享</span> : null}
                            </p>
                          );
                        })
                      )}
                      {agent.skillLocations.length > 0 && agent.skillNote ? (
                        <p className="mt-1 font-sans text-muted-foreground">{agent.skillNote}</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {agent.instructionFiles.length === 0 ? (
                        <span className="font-sans text-muted-foreground">{agent.promptNote ?? "—"}</span>
                      ) : (
                        agent.instructionFiles.map((f) => (
                          <p key={f.id} className={f.exists ? "" : "text-muted-foreground"}>
                            {f.path}
                            {f.exists ? "" : <span className="font-sans">（未创建）</span>}
                          </p>
                        ))
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {agent.evidence.map((url) =>
                        /^https?:/.test(url) ? (
                          <a key={url} href={url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-info-foreground hover:underline">
                            <ExternalLinkIcon className="size-3 shrink-0" />
                            <span className="max-w-56 truncate">{url.replace(/^https?:\/\//, "")}</span>
                          </a>
                        ) : (
                          <p key={url} className="max-w-56 text-muted-foreground">
                            {url}
                          </p>
                        ),
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-sm">技能目录体检</h2>
        <div className="overflow-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left text-xs">
              <tr>
                <th className="px-3 py-2 font-medium">目录</th>
                <th className="px-3 py-2 font-medium">读取方</th>
                <th className="px-3 py-2 font-medium">本仓链接</th>
                <th className="px-3 py-2 font-medium">外来</th>
                <th className="px-3 py-2 font-medium">问题条目</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {snapshot.locations.map((loc) => {
                const count = (kinds: EntryKind[]) => loc.entries.filter((e) => kinds.includes(e.kind)).length;
                const problems = loc.entries.filter((e) => PROBLEM_KINDS.includes(e.kind));
                const dead = count(["dead-link"]);
                return (
                  <tr key={loc.id} className="border-b align-top last:border-b-0">
                    <td className="px-3 py-2">
                      <p className="font-mono text-xs">{loc.path}</p>
                      {!loc.exists ? <p className="text-muted-foreground text-xs">不存在</p> : null}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {readersOf(loc.id, snapshot.agents)
                        .map((a) => a.name)
                        .join("、") || "—"}
                    </td>
                    <td className="px-3 py-2">{count(["repo-link"])}</td>
                    <td className="px-3 py-2">{count(["foreign-link", "skill-dir"])}</td>
                    <td className="px-3 py-2 text-xs">
                      {problems.length === 0
                        ? "0"
                        : problems.map((e) => (
                            <p key={e.name} className="text-destructive-foreground">
                              {e.name}：{KIND_LABEL[e.kind]}
                            </p>
                          ))}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {dead > 0 ? (
                        <Button size="xs" variant="destructive-outline" onClick={() => void cleanDead(loc.id)}>
                          清理 {dead} 个坏链接
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
