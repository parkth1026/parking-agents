import { useState } from "react";
import { AlertTriangleIcon, CheckIcon, HistoryIcon, RotateCcwIcon } from "lucide-react";
import { api } from "~/api";
import { LocalPath, joinNativePath } from "~/components/LocalPath";
import { ToneBadge, type BadgeTone } from "~/components/SkillIcons";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "~/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/components/ui/table";
import type { Snapshot } from "~/types";

const VERB_LABELS: Record<string, [string, BadgeTone]> = {
  install: ["安装", "ok"],
  uninstall: ["卸载", "warn"],
  fix: ["修复", "info"],
  "copy-replace": ["备份替换", "warn"],
  "copy-sync": ["副本同步", "info"],
  "archive-retired": ["归档退役", "warn"],
  "prompt-save": ["保存指令", "muted"],
};

export function HistoryView({
  snapshot,
  refresh,
  onGoSkills,
}: {
  snapshot: Snapshot;
  refresh: () => Promise<void>;
  onGoSkills: () => void;
}) {
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleRestore = async (historyId: string) => {
    setRestoringId(historyId);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await api.restoreHistory(historyId);
      setNotice(res.historyWarning ? `${res.detail}（${res.historyWarning}）` : res.detail);
      await refresh();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="hero-title">历史与恢复</h1>
          <p className="page-sub mt-1">
            查看安装、卸载和指令保存记录。恢复已卸载的技能前，管理器会核对安装位置和仓库内容。
          </p>
        </div>
      </div>

      {errorMsg && (
        <Alert variant="error" className="mb-4">
          <AlertTriangleIcon />
          <AlertTitle>恢复中止</AlertTitle>
          <AlertDescription>{errorMsg}</AlertDescription>
        </Alert>
      )}

      {notice && (
        <Alert variant="success" className="mb-4">
          <CheckIcon />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      <Card className="shadow-xs border-[#e2dfd7] py-0 gap-0">
        <CardHeader className="px-5 py-4 border-b border-[#eae8e2]">
          <CardTitle className="text-[15px]">操作时间线</CardTitle>
          <CardDescription className="text-xs flex items-center gap-1 flex-wrap">
            <span>备份目录：</span>
            <LocalPath
              display={snapshot.backupDisplay ?? "~/.parking-agents/backups"}
              copyPath={snapshot.backupRoot ?? joinNativePath(snapshot.home, ".parking-agents/backups")}
              reveal={{ kind: "backup-root" }}
            />
          </CardDescription>
          <CardAction>
            <ToneBadge tone="muted">{snapshot.history.length} 条记录</ToneBadge>
          </CardAction>
        </CardHeader>

        {snapshot.history.length === 0 ? (
          <CardContent className="py-14 text-center flex flex-col items-center gap-3">
            <div className="inline-flex size-11 items-center justify-center rounded-xl bg-[#f1efe9] text-[#6b6861]">
              <HistoryIcon className="size-5" />
            </div>
            <div>
              <div className="font-medium text-sm text-[#1a1918]">还没有操作记录</div>
              <p className="text-xs text-muted-foreground mt-1">
                在技能仓库安装或卸载技能，或在「本机状态」修复目录异常后，这里会生成可追溯与恢复记录。
              </p>
            </div>
            <Button size="sm" variant="outline" className="bg-white rounded-lg" onClick={onGoSkills}>
              前往技能仓库
            </Button>
          </CardContent>
        ) : (
          <CardContent className="p-0">
            <Table className="shadcn-tbl table-fixed w-full">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[155px]">时间</TableHead>
                  <TableHead className="w-[105px]">操作</TableHead>
                  <TableHead>内容</TableHead>
                  <TableHead className="w-[125px] text-right">恢复</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {snapshot.history.map((item) => {
                  const [verbLabel, tone] = VERB_LABELS[item.verb] ?? [item.verb, "muted"];
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="text-xs font-mono text-muted-foreground">
                        {new Date(item.at).toLocaleString("zh-CN", { hour12: false })}
                      </TableCell>
                      <TableCell>
                        <ToneBadge tone={tone}>{verbLabel}</ToneBadge>
                      </TableCell>
                      <TableCell className="text-xs text-[#1a1918]">{item.summary}</TableCell>
                      <TableCell className="text-right">
                        {item.restorable && !item.restored && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={restoringId === item.id}
                            onClick={() => void handleRestore(item.id)}
                          >
                            <RotateCcwIcon className="size-3.5" />
                            恢复
                          </Button>
                        )}
                        {item.restored && (
                          <ToneBadge tone="ok">
                            <CheckIcon className="size-3" />
                            已恢复
                          </ToneBadge>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        )}
      </Card>
    </div>
  );
}
