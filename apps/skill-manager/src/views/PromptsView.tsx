import { useCallback, useEffect, useMemo, useState } from "react";
import { CopyIcon, FilePlusIcon, Link2Icon, RotateCcwIcon, SaveIcon } from "lucide-react";
import { api, ApiError } from "../api";
import type { AgentInfo, InstructionFile, PromptContent, Snapshot } from "../types";
import { formatBytes } from "../model";
import { useFeedback } from "../components/feedback";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Menu, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";

interface Selection {
  agentId: string;
  fileId: string;
}

const ROLE_LABEL: Record<string, string> = {
  primary: "主文件",
  override: "覆盖文件（优先）",
  append: "追加到内置提示",
  replace: "替换内置提示",
};

export function PromptsView({ snapshot, refresh }: { snapshot: Snapshot; refresh: () => Promise<void> }) {
  const { notify, confirm } = useFeedback();
  const agents = useMemo(
    () => [...snapshot.agents].sort((a, b) => Number(b.detected) - Number(a.detected)),
    [snapshot.agents],
  );
  const [selection, setSelection] = useState<Selection | null>(() => {
    const first = agents.find((a) => a.detected && a.instructionFiles.some((f) => f.exists)) ?? agents[0];
    const file = first?.instructionFiles.find((f) => f.exists) ?? first?.instructionFiles[0];
    return first && file ? { agentId: first.id, fileId: file.id } : null;
  });
  const [loaded, setLoaded] = useState<PromptContent | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const dirty = loaded !== null && draft !== loaded.content;
  const current = selection ? findFile(snapshot, selection) : null;

  // 同一真实文件被多个 Agent 读取 / 内容完全相同的文件，分别分组提示。
  const { sameFile, sameContent } = useMemo(() => {
    const byReal = new Map<string, string[]>();
    const bySha = new Map<string, string[]>();
    for (const agent of snapshot.agents) {
      for (const file of agent.instructionFiles) {
        if (!file.exists) continue;
        const key = `${agent.name} · ${file.label}`;
        const real = (file.realpath ?? file.path).toLowerCase();
        byReal.set(real, [...(byReal.get(real) ?? []), key]);
        if (file.sha256) bySha.set(file.sha256, [...(bySha.get(file.sha256) ?? []), key]);
      }
    }
    return { sameFile: byReal, sameContent: bySha };
  }, [snapshot.agents]);

  const load = useCallback(
    async (sel: Selection) => {
      setLoading(true);
      try {
        const data = await api.readPrompt(sel.agentId, sel.fileId);
        setLoaded(data);
        setDraft(data.content);
      } catch (err) {
        notify("error", "读取失败", (err as Error).message);
        setLoaded(null);
        setDraft("");
      } finally {
        setLoading(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    if (selection) void load(selection);
  }, [selection, load]);

  const choose = async (sel: Selection) => {
    if (selection && sel.agentId === selection.agentId && sel.fileId === selection.fileId) return;
    if (dirty && !(await confirm({ title: "放弃未保存的修改？", destructive: true, confirmLabel: "放弃" }))) return;
    setSelection(sel);
  };

  const save = useCallback(async () => {
    if (!selection || !loaded || saving) return;
    setSaving(true);
    try {
      const result = await api.writePrompt({
        agentId: selection.agentId,
        fileId: selection.fileId,
        content: draft,
        baseSha256: loaded.sha256,
      });
      notify("success", loaded.exists ? "已保存" : "已创建", result.backup ? `旧内容备份：${result.backup}` : result.path);
      await load(selection);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === "conflict") {
        notify("error", "保存被拒绝：文件已被外部修改", "请复制你的修改后点击“重新加载”，再合并保存。");
      } else notify("error", "保存失败", (err as Error).message);
    } finally {
      setSaving(false);
    }
  }, [selection, loaded, saving, draft, notify, load, refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  const copySources = snapshot.agents.flatMap((agent) =>
    agent.instructionFiles
      .filter((f) => f.exists && !(agent.id === selection?.agentId && f.id === selection?.fileId))
      .map((f) => ({ agent, file: f })),
  );

  const copyFrom = async (agent: AgentInfo, file: InstructionFile) => {
    try {
      const data = await api.readPrompt(agent.id, file.id);
      setDraft(data.content);
      notify("info", `已载入 ${agent.name} · ${file.label} 的内容`, "尚未保存；确认后按 Ctrl+S 或点击保存。");
    } catch (err) {
      notify("error", "载入失败", (err as Error).message);
    }
  };

  return (
    <div className="grid h-[calc(100vh-7.5rem)] grid-cols-[20rem_1fr] gap-4">
      <aside className="overflow-auto rounded-lg border bg-card">
        {agents.map((agent) => (
          <div key={agent.id} className="border-b p-3 last:border-b-0">
            <div className="mb-1.5 flex items-center gap-2">
              <span className={cn("font-medium text-sm", !agent.detected && "text-muted-foreground")}>{agent.name}</span>
              {!agent.detected ? (
                <Badge variant="outline" size="sm">
                  未检测到
                </Badge>
              ) : null}
              {agent.confidence !== "verified" ? (
                <Badge variant="warning" size="sm" title="路径来自本机观察或未经官方文档核实">
                  {agent.confidence === "local-only" ? "仅本机观察" : "未核实"}
                </Badge>
              ) : null}
            </div>
            {agent.instructionFiles.length === 0 ? (
              <p className="text-muted-foreground text-xs">{agent.promptNote ?? "没有可管理的用户级指令文件。"}</p>
            ) : (
              <ul className="space-y-1">
                {agent.instructionFiles.map((file) => {
                  const active = selection?.agentId === agent.id && selection.fileId === file.id;
                  const shared = file.exists ? (sameFile.get((file.realpath ?? file.path).toLowerCase())?.length ?? 0) : 0;
                  const twins = file.sha256 ? (sameContent.get(file.sha256)?.length ?? 0) : 0;
                  return (
                    <li key={file.id}>
                      <button
                        type="button"
                        onClick={() => void choose({ agentId: agent.id, fileId: file.id })}
                        className={cn(
                          "w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent",
                          active && "bg-accent",
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className={cn("font-mono", !file.exists && "text-muted-foreground")}>{file.label}</span>
                          {file.isLink ? <Link2Icon className="size-3 text-info" aria-label="符号链接" /> : null}
                          <span className="ml-auto text-muted-foreground">
                            {file.exists ? formatBytes(file.size) : "未创建"}
                          </span>
                        </span>
                        <span className="mt-0.5 flex flex-wrap gap-1">
                          {file.role !== "primary" ? (
                            <Badge variant="secondary" size="sm">
                              {ROLE_LABEL[file.role] ?? file.role}
                            </Badge>
                          ) : null}
                          {shared > 1 ? (
                            <Badge variant="info" size="sm">
                              共用文件 ×{shared}
                            </Badge>
                          ) : twins > 1 ? (
                            <Badge variant="success" size="sm">
                              内容相同 ×{twins}
                            </Badge>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
      </aside>

      <section className="flex min-h-0 flex-col rounded-lg border bg-card">
        {!current ? (
          <p className="p-6 text-muted-foreground">选择左侧的一个指令文件。</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
              <div className="min-w-0">
                <p className="font-medium text-sm">
                  {current.agent.name} · {current.file.label}
                  {dirty ? <span className="ms-2 text-warning-foreground text-xs">● 未保存</span> : null}
                </p>
                <p className="truncate font-mono text-muted-foreground text-xs" title={current.file.path}>
                  {current.file.path}
                  {current.file.isLink && current.file.realpath ? `  →  ${current.file.realpath}` : ""}
                </p>
              </div>
              <div className="ml-auto flex items-center gap-2">
                {copySources.length > 0 ? (
                  <Menu>
                    <MenuTrigger render={<Button variant="outline" size="sm" />}>
                      <CopyIcon className="size-3.5" />
                      从其他文件载入
                    </MenuTrigger>
                    <MenuPopup align="end" className="max-h-96 min-w-64 overflow-auto">
                      <MenuGroupLabel>用另一个文件的内容替换编辑区（不自动保存）</MenuGroupLabel>
                      {copySources.map(({ agent, file }) => (
                        <MenuItem key={`${agent.id}/${file.id}`} onClick={() => void copyFrom(agent, file)}>
                          {agent.name} · {file.label}
                          <span className="ml-auto text-muted-foreground text-xs">{formatBytes(file.size)}</span>
                        </MenuItem>
                      ))}
                    </MenuPopup>
                  </Menu>
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={loading}
                  onClick={async () => {
                    if (dirty && !(await confirm({ title: "放弃未保存的修改并重新加载？", destructive: true, confirmLabel: "重新加载" })))
                      return;
                    if (selection) await load(selection);
                  }}
                >
                  <RotateCcwIcon className="size-3.5" />
                  重新加载
                </Button>
                <Button size="sm" disabled={saving || loading || (!dirty && loaded?.exists !== false)} onClick={() => void save()}>
                  {saving ? <Spinner className="size-3.5" /> : loaded?.exists === false ? <FilePlusIcon className="size-3.5" /> : <SaveIcon className="size-3.5" />}
                  {loaded?.exists === false ? "创建文件" : "保存"}
                </Button>
              </div>
            </div>
            {current.file.note || current.agent.promptNote || loaded?.exists === false ? (
              <div className="space-y-0.5 border-b bg-muted/50 px-4 py-2 text-muted-foreground text-xs">
                {loaded?.exists === false ? <p>文件尚不存在：编辑后点击“创建文件”会新建它（含上级目录）。</p> : null}
                {current.file.note ? <p>{current.file.note}</p> : null}
                {current.agent.promptNote ? <p>{current.agent.promptNote}</p> : null}
              </div>
            ) : null}
            <textarea
              className="prompt-editor min-h-0 flex-1 resize-none bg-transparent p-4 outline-none"
              spellCheck={false}
              value={draft}
              disabled={loading}
              onChange={(e) => setDraft(e.currentTarget.value)}
              aria-label="指令文件内容"
              placeholder={loading ? "读取中…" : "（空文件）"}
            />
            <div className="flex items-center gap-3 border-t px-4 py-1.5 text-muted-foreground text-xs">
              <span>{draft.length} 字符</span>
              {loaded?.mtime ? <span>修改于 {new Date(loaded.mtime).toLocaleString()}</span> : null}
              <span className="ml-auto">保存前自动备份到 ~/.parking-agents/backups/prompts/ · Ctrl+S 保存</span>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function findFile(snapshot: Snapshot, sel: Selection) {
  const agent = snapshot.agents.find((a) => a.id === sel.agentId);
  const file = agent?.instructionFiles.find((f) => f.id === sel.fileId);
  return agent && file ? { agent, file } : null;
}
