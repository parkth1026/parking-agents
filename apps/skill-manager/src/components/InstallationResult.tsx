import {
  ApiError,
  STALE_PREVIEW_NOTICE,
  formatInstallerConflictMessage,
  isDeterministicPreWriteError,
  isInstallerConflictApiError,
  isStalePreviewApiError,
} from "~/api";
import type { summarizeInstallation } from "~/catalog.mjs";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { copyLabels } from "~/model";

export type InstallationSummary = ReturnType<typeof summarizeInstallation>;

export function confirmationError(error: unknown) {
  if (isStalePreviewApiError(error)) {
    return STALE_PREVIEW_NOTICE;
  }
  const doctor = error instanceof ApiError ? error.doctor : undefined;
  const baseMessage = isInstallerConflictApiError(error)
    ? formatInstallerConflictMessage(error)
    : (error as Error).message;
  const details = [
    baseMessage,
    ...(doctor?.collisions.map(c => `${c.targetDisplay ?? c.target ?? ""} ${c.name} 重名冲突`) ?? []),
    ...(doctor?.skills.filter(s => s.blocked).map(s => `${s.name} ${s.frontmatter.errors.join("、")}`) ?? []),
  ];
  if (isDeterministicPreWriteError(error)) {
    return details.join("。");
  }
  return `无法确认写入结果。请到本机状态核实，再重新预览。\n${details.join("。")}`;
}

export function InstallationResult({ summary, successTitle }: {
  summary: InstallationSummary;
  successTitle: string;
}) {
  const { dryRun, failed, skipped, builtins, presets, status, historyWarning } = summary;
  const warning = skipped > 0 || builtins.length > 0 || Boolean(historyWarning);
  const titles = {
    failed: dryRun ? "预检失败" : summary.completed || presets.length ? "部分完成，仍有失败项" : "安装失败",
    partial: dryRun ? "部分项目将跳过" : "部分完成",
    skipped: dryRun ? "仅有跳过项" : "仅跳过，未变更副本",
    unchanged: "本次无副本变更",
    completed: dryRun ? "变更预览" : successTitle,
  };
  return (
    <Alert variant={failed ? "error" : warning ? "warning" : dryRun || !summary.completed ? "info" : "success"}>
      <AlertTitle>{titles[status]}</AlertTitle>
      <AlertDescription className="break-all">
        {dryRun && !failed && !summary.canSubmit && <p>无可执行变更，无需写入。</p>}
        {summary.completed > 0 && (
          <p>{dryRun ? "预计" : "本次"}变更 {summary.directories} 处目录，新建 {summary.created} 份，更新 {summary.repaired} 份，移除 {summary.removed} 份。</p>
        )}
        {summary.kept > 0 && <p>保持不变 {summary.kept} 份。</p>}
        {!dryRun && summary.sourceCount > 0 && (
          <p>清单包含 {summary.sourceCount} 个外部源。请在“已接入外部技能源”核对登记情况。</p>
        )}
        {presets.length > 0 && <p>{dryRun ? "待导入" : "已导入"} {presets.length} 个自定义预设 · {presets.map(p => p.title).join("、")}</p>}
        {skipped > 0 && <p>跳过 {skipped} 项{summary.heldBack > 0 && `（其中待确认 ${summary.heldBack} 项）`}</p>}
        {summary.blockers.map(skill => <p key={skill.name}>{skill.name} · {skill.frontmatter.errors.join("、")}</p>)}
        {summary.targets.filter(row => !row.ok || row.error || row.skipped.length).map(row => (
          <div key={row.key}>
            {(!row.ok || row.error) && <p>{row.display} · {row.error || "目录操作失败"}</p>}
            {row.skipped.map(item => (
              <p key={item.name}>
                {row.display} · {item.kind === "source" ? "来源错误" : item.kind === "held" ? "待确认" : "受保护"} · {item.name} ·{" "}
                {item.reason === "no receipt" ? "无回执，未接管" : copyLabels[item.reason] ?? item.reason}
              </p>
            ))}
          </div>
        ))}
        {builtins.length > 0 && <p>跳过 {builtins.length} 个未收录的内置技能</p>}
        {builtins.map(item => <p key={item.name}>{item.name} · {item.reason}</p>)}
        {historyWarning && <p>{historyWarning}</p>}
        {(failed || warning) && <p>请到本机状态核对目录和技能，保留本地文件。</p>}
      </AlertDescription>
    </Alert>
  );
}
