import { useState } from "react";
import {
  api,
  formatInstallerConflictMessage,
  isInstallerConflictApiError,
  isStalePreviewApiError,
} from "~/api";
import { LocalPath } from "~/components/LocalPath";
import { Button } from "~/components/ui/button";
import { copyLabels, isHealthyCopy, type SkillComputedStatus } from "~/model";
import type { FileDiff } from "~/types";

const actions: Record<string, string> = {
  update: "更新副本",
  refresh: "只刷新回执",
  repair: "修复缺失文件",
  restore: "恢复安装目录",
  replace: "备份并替换",
  uninstall: "卸载退役副本",
  archive: "备份并移除副本",
};
const changes: Record<string, string> = { added: "新增", modified: "修改", missing: "缺失" };

function Difference({ file }: { file: FileDiff }) {
  const source = file.source?.text?.split("\n") ?? [];
  const local = file.local?.text?.split("\n") ?? [];
  let first = 0;
  while (first < source.length && source[first] === local[first]) first++;
  let end = 0;
  while (end < Math.min(source.length, local.length) - first && source[source.length - 1 - end] === local[local.length - 1 - end]) end++;
  const equal = first === source.length && first === local.length;
  return (
    <div className="mt-2 break-all text-xs rounded-lg border bg-white p-2">
      <strong>{file.path}</strong>
      {([["安装时", file.base], ["仓库", file.source], ["本地", file.local]] as const).map(([label, info]) => (
        <div key={label} className="mt-1 text-muted-foreground">
          {label} · {info ? `${info.size} B · ${info.sha256}` : "无记录"}
        </div>
      ))}
      {(file.source && file.source.text === undefined) || (file.local && file.local.text === undefined) ? (
        <p>二进制或大文件仅显示摘要。</p>
      ) : equal ? <p>当前两端内容一致。</p> : (
        <div className="mt-2 max-h-60 overflow-auto">
          <div>从第 {first + 1} 行起 · 仓库与本地当前内容</div>
          <pre className="bg-red-50 text-red-900 whitespace-pre-wrap">{source.slice(first, source.length - end).map(l => `− ${l}`).join("\n")}</pre>
          <pre className="bg-green-50 text-green-900 whitespace-pre-wrap">{local.slice(first, local.length - end).map(l => `+ ${l}`).join("\n")}</pre>
        </div>
      )}
    </div>
  );
}

export function CopyDetails({
  copies,
  refresh,
  onGlobalWarning,
}: {
  copies: SkillComputedStatus["copies"];
  refresh: () => Promise<void>;
  onGlobalWarning?: (msg: string) => void;
}) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [diff, setDiff] = useState<{ preview: string; file: FileDiff } | null>(null);
  if (!copies.length) return null;
  return (
    <section className="space-y-2 text-xs">
      <div className="sec-title">安装副本 · {copies.length} 个位置</div>
      {notice && <p role="status" className="break-all rounded-lg bg-amber-50 p-2">{notice}</p>}
      {copies.map(c => {
        const ref = { name: c.name, locationId: c.locationId, preview: c.preview };
        const hasUpstreamSource = c.hasActiveSource ?? (!c.retired && !c.isLocalAdopted);
        // A link has no bytes of its own to update or archive; it is removed with the regular uninstall.
        const choices = c.linkTarget ? [] : c.allowedActions.filter(
          a => actions[a] && (hasUpstreamSource || !["update", "refresh", "repair", "restore"].includes(a)),
        );
        const hasProtectedRetiredContent =
          c.retired &&
          !choices.includes("uninstall") &&
          (c.state === "local-changed" || (c.preservedUserFiles?.length ?? 0) > 0);
        const isDrifted = ["both-changed", "local-changed"].includes(c.state);
        if (hasProtectedRetiredContent) {
          choices.push("archive");
        } else if (!c.retired && isDrifted) {
          if (hasUpstreamSource && !choices.includes("repair")) {
            choices.push("replace");
          }
          if (c.isLocalAdopted || c.isExternalManaged || !hasUpstreamSource) {
            choices.push("archive");
          }
        }
        const actionLabel = (a: string) =>
          a === "archive" && c.retired ? "备份并移除退役副本" : actions[a];
        const change = async (action: string) => {
          if (action === "replace" && !window.confirm(`先备份 ${c.installDir}，再用最新源副本替换此处全部本地改动？`)) return;
          if (action === "archive" && !window.confirm(`先将 ${c.installDir} 备份至 ~/.parking-agents/backups，再从当前目录移除？`)) return;
          const needsConfirm = action === "replace" || action === "archive";
          setBusy(true);
          try {
            const res = await api.changeCopy({ ...ref, action, confirm: needsConfirm ? c.name : undefined });
            const historyRecorded = !res.historyWarning && Boolean(res.historyEntry);
            const baseNotice = res.backup
              ? historyRecorded
                ? `原副本保存在 ${res.backup}（可在「历史」页查看或恢复）`
                : `${actionLabel(action)}完成，原副本已备份至 ${res.backup}（未写入操作历史，请妥善保留该备份路径）`
              : `${actionLabel(action)}完成`;
            const finalNotice = res.historyWarning ? `${baseNotice}；${res.historyWarning}` : baseNotice;
            if (res.historyWarning) {
              onGlobalWarning?.(finalNotice);
            }
            setNotice(finalNotice);
            try {
              await refresh();
            } catch {
            }
          } catch (err) {
            if (isStalePreviewApiError(err)) {
              setDiff(null);
              setNotice("预览已过期（磁盘状态已变化），已自动刷新最新副本状态，请核对后重试。");
              try {
                await refresh();
              } catch {
              }
            } else if (isInstallerConflictApiError(err)) {
              setNotice(formatInstallerConflictMessage(err));
            } else {
              setNotice((err as Error).message);
            }
          } finally {
            setBusy(false);
          }
        };
        return (
          <div key={c.locationId} className="space-y-2 rounded-xl border border-[#e1ded7] bg-[#faf9f6] p-3 break-all">
            <div className="flex justify-between items-center gap-2">
              <b>{c.display}</b><b className={isHealthyCopy(c.state) ? "text-green-800" : "text-amber-800"}>{copyLabels[c.state]}</b>
            </div>
            <div>{c.readers.join("、")}</div>
            {c.linkTarget && <div>联接到 <code className="path">{c.linkTarget}</code></div>}
            {c.sourceDir && !c.linkTarget && <div>仓库 <LocalPath display={c.sourceDir} copyPath={c.sourceDir} reveal={{ kind: "repo-skill", skillName: c.name }} /></div>}
            <div>本地 <LocalPath display={c.installDir} copyPath={c.installDir} reveal={{ kind: "location", locationId: c.locationId, skillName: c.name }} /></div>
            {c.installedAt && <div>安装于 {new Date(c.installedAt).toLocaleString()}</div>}
            {!c.linkTarget && <div title={`${c.installedRef} → ${c.sourceRef}`}>
              安装记录 {c.installedRef?.slice(0, 10) ?? "无"} · 当前 {c.tag ?? c.sourceRef?.slice(0, 10) ?? "未知"}
              {c.dirty?.length ? " · 有未提交变化" : ""}
              {c.versionChanged ? " · 版本记录变化" : ""}
            </div>}
            {c.rules && <div>转换规则 {c.installedRules?.slice(0, 10)} → {c.rules.slice(0, 10)}</div>}
            {c.reason && <p className="text-amber-800">{c.reason}</p>}
            {(c.preservedUserFiles?.length ?? 0) > 0 && (
              <p className="text-muted-foreground">保留定制文件：{c.preservedUserFiles!.join("、")}</p>
            )}
            {c.unknown.map(p => <p key={p}>无法核对 {p}</p>)}
            {c.changes.map(f => (
              <button key={f.path} type="button" className="block underline text-left underline-offset-2"
                onClick={() => api.diff({ ...ref, path: f.path }).then(file => setDiff({ preview: c.preview, file })).catch(err => {
                  if (isStalePreviewApiError(err)) {
                    setDiff(null);
                    setNotice("预览已过期（磁盘状态已变化），已自动刷新最新副本状态，请重试查看差异。");
                    void refresh().catch(() => {});
                  } else if (isInstallerConflictApiError(err)) {
                    setNotice(formatInstallerConflictMessage(err));
                  } else {
                    setNotice((err as Error).message);
                  }
                })}>
                {f.source && `仓库${changes[f.source]}`} {f.local && `本地${changes[f.local]}`} · {f.path}
              </button>
            ))}
            {diff?.preview === c.preview && <Difference file={diff.file} />}
            {choices.map(a => <Button key={a} size="xs" variant="outline" disabled={busy} onClick={() => void change(a)}>{actionLabel(a)}</Button>)}
          </div>
        );
      })}
    </section>
  );
}
