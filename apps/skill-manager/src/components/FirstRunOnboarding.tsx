import { useMemo, useState } from "react";
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  DownloadIcon,
  FolderIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { ApiError, api } from "~/api";
import { ToneBadge } from "~/components/SkillIcons";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { toggleAgentId, type WorkspaceModel } from "~/model";
import type {
  AgentInfo,
  ExternalDoctorCollision,
  PresetApplyResponse,
  ProfileImportResponse,
  Snapshot,
} from "~/types";

type WizardStep = 1 | 2 | 3;
type OnboardingSourceMode = "preset" | "profile";

function formatOnboardingCollision(col: ExternalDoctorCollision): string {
  if (col.kind === "builtin") {
    return `${col.name} 与本仓内置/委托技能（${col.builtInName ?? col.name}）重名冲突`;
  }
  if (col.kind === "duplicate-in-source") {
    return `${col.name} 在当前外部源内出现重复技能标识`;
  }
  return `${col.name} 在目标目录 ${col.targetDisplay ?? col.target ?? ""} 已被其他来源占用`;
}

export function FirstRunOnboarding({
  snapshot,
  model,
  selectedAgents,
  setSelectedAgents,
  hasManagedReceipts,
  onDismiss,
  onCompleted,
}: {
  snapshot: Snapshot;
  model: WorkspaceModel;
  selectedAgents: string[];
  setSelectedAgents: React.Dispatch<React.SetStateAction<string[]>>;
  hasManagedReceipts: boolean;
  onDismiss: () => void;
  onCompleted: (summary: string) => Promise<void>;
}) {
  const [step, setStep] = useState<WizardStep>(1);
  const [showUndetected, setShowUndetected] = useState(false);
  const [mode, setMode] = useState<OnboardingSourceMode>("preset");
  const presets = useMemo(() => snapshot.presets ?? [], [snapshot.presets]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(() => {
    const starter = presets.find((p) => p.id === "friends-starter");
    return starter?.id ?? presets[0]?.id ?? "friends-starter";
  });

  const [profileText, setProfileText] = useState("");
  const [dragActive, setDragActive] = useState(false);

  const [presetPreview, setPresetPreview] = useState<PresetApplyResponse | null>(null);
  const [profilePreview, setProfilePreview] = useState<ProfileImportResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedAgentSet = useMemo(() => new Set(selectedAgents), [selectedAgents]);
  const detectedAgents = useMemo(
    () => snapshot.agents.filter((a) => a.detected),
    [snapshot.agents],
  );
  const undetectedAgents = useMemo(
    () => snapshot.agents.filter((a) => !a.detected),
    [snapshot.agents],
  );

  const selectedSharedAgents = useMemo(
    () => snapshot.agents.filter((a) => selectedAgentSet.has(a.id) && a.writeMode === "shared"),
    [snapshot.agents, selectedAgentSet],
  );
  const selectedOwnAgents = useMemo(
    () => snapshot.agents.filter((a) => selectedAgentSet.has(a.id) && a.writeMode === "own"),
    [snapshot.agents, selectedAgentSet],
  );

  const sharedLocDisplay = model.locById.get("shared")?.display ?? "~/.agents/skills";
  const selectedPreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) ?? presets[0] ?? null,
    [presets, selectedPresetId],
  );

  const handleFileLoad = async (file: File | undefined) => {
    if (!file) return;
    try {
      const content = await file.text();
      setProfileText(content);
      setProfilePreview(null);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(`读取清单文件失败：${(err as Error).message}`);
    }
  };

  const handleAdvanceToPreview = async () => {
    if (selectedAgents.length === 0) {
      setErrorMsg("请先在第一步勾选至少 1 个目标编程 Agent。");
      return;
    }
    setLoadingPreview(true);
    setErrorMsg(null);
    try {
      if (mode === "preset") {
        if (!selectedPreset) {
          setErrorMsg("未找到可用的预设包。");
          return;
        }
        const res = await api.applyPreset({
          id: selectedPreset.id,
          fillMissing: true,
          agentIds: selectedAgents,
          dryRun: true,
        });
        setPresetPreview(res);
        setProfilePreview(null);
        setStep(3);
      } else {
        if (!profileText.trim()) {
          setErrorMsg("请先拖入、上传或粘贴朋友分享的 skills-profile.json / skills-lock.json。");
          return;
        }
        const res = await api.importProfile({
          profile: profileText.trim(),
          agentIds: selectedAgents,
          dryRun: true,
        });
        setProfilePreview(res);
        setPresetPreview(null);
        setStep(3);
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleInstallNow = async () => {
    setInstalling(true);
    setErrorMsg(null);
    try {
      if (mode === "preset") {
        if (!selectedPreset || !presetPreview?.preview) return;
        const res = await api.applyPreset({
          id: selectedPreset.id,
          fillMissing: true,
          agentIds: selectedAgents,
          dryRun: false,
          preview: presetPreview.preview,
        });
        await onCompleted(
          `已按预设「${selectedPreset.title}」将 ${res.skills.length} 个技能安装至 ${res.targets.length} 处去重目录。`,
        );
      } else {
        if (!profilePreview?.preview) return;
        const res = await api.importProfile({
          profile: profileText.trim(),
          agentIds: selectedAgents,
          dryRun: false,
          preview: profilePreview.preview,
        });
        const count = (res.installedSkills ?? res.builtinSkills).length;
        await onCompleted(
          `已从配置清单成功安装 ${count} 个技能至 ${res.targets.length} 处去重目录。`,
        );
      }
    } catch (err) {
      if (err instanceof ApiError && err.doctor && profilePreview) {
        setProfilePreview({
          ...profilePreview,
          ok: false,
          blocked: err.doctor.blocked,
          doctor: err.doctor,
        });
      }
      setErrorMsg((err as Error).message);
    } finally {
      setInstalling(false);
    }
  };

  const renderAgentToggle = (agent: AgentInfo) => {
    const checked = selectedAgentSet.has(agent.id);
    const writeLoc = model.locById.get(
      agent.writeMode === "shared" ? "shared" : agent.ownLocationId,
    );
    const destLabel =
      agent.writeMode === "shared"
        ? `${writeLoc?.display ?? sharedLocDisplay}（共享）`
        : (writeLoc?.display ?? agent.ownLocationId);

    return (
      <label
        key={agent.id}
        className={cn(
          "flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer text-xs transition-colors min-w-0",
          checked
            ? "border-[#1a1918] bg-white shadow-2xs"
            : "border-[#e5e3dc] bg-[#faf9f6] hover:bg-white",
        )}
      >
        <Checkbox
          checked={checked}
          onCheckedChange={() => {
            setSelectedAgents((prev) => toggleAgentId(prev, agent.id));
            setPresetPreview(null);
            setProfilePreview(null);
          }}
          aria-label={`向导选择 ${agent.name}`}
          className="mt-0.5 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-semibold text-[#1a1918]">{agent.name}</span>
            {agent.detected ? (
              <ToneBadge tone="ok">已检测</ToneBadge>
            ) : (
              <ToneBadge tone="muted">未检测</ToneBadge>
            )}
            {agent.market === "cn" && <ToneBadge tone="muted">国内</ToneBadge>}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5 break-all">
            写入：<code className="path">{destLabel}</code>
          </div>
        </div>
      </label>
    );
  };

  const previewTargets =
    mode === "preset" ? (presetPreview?.targets ?? []) : (profilePreview?.targets ?? []);
  const isBlocked = mode === "profile" && Boolean(profilePreview?.blocked);

  return (
    <section
      aria-label="首次开箱向导"
      data-testid="first-run-onboarding"
      className="w-full max-w-full overflow-hidden rounded-2xl border border-[#dfa056] bg-gradient-to-b from-[#fffdf8] to-white p-5 mb-6 shadow-xs"
    >
      <div className="flex items-start justify-between gap-3 flex-wrap pb-4 border-b border-[#efe9dc]">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center justify-center size-6 rounded-lg bg-[#fef3c7] text-[#b45309] shrink-0">
              <SparklesIcon className="size-3.5" />
            </span>
            <h2 className="text-[17px] font-semibold text-[#1a1918] tracking-tight">
              朋友首次开箱向导
            </h2>
            <ToneBadge tone="rec">3 步零门槛配置</ToneBadge>
          </div>
          <p className="text-xs text-[#6a675f] mt-1">
            自动识别本机编程 Agent 并启用共享目录去重，选择推荐预设或拖入朋友的{" "}
            <code className="path">skills-profile.json</code> 即可一键就绪。
          </p>
        </div>

        <Button
          size="xs"
          variant="ghost"
          className="text-xs text-[#5c5a55] hover:text-[#1a1918] shrink-0"
          disabled={installing}
          onClick={onDismiss}
        >
          <XIcon className="size-3.5" />
          {hasManagedReceipts ? "收起向导" : "跳过引导"}
        </Button>
      </div>

      <div className="flex items-center gap-2 flex-wrap py-3 border-b border-[#f0efe9] text-xs">
        {(
          [
            [1, "1. 识别本机 Agent 与共享去重"],
            [2, "2. 选择预设包或导入朋友清单"],
            [3, "3. 预览清单与一键安装"],
          ] as const
        ).map(([num, label]) => {
          const active = step === num;
          const done = step > num;
          return (
            <button
              key={num}
              type="button"
              disabled={
                installing ||
                loadingPreview ||
                (num === 3 &&
                  ((mode === "preset" && !presetPreview) ||
                    (mode === "profile" && !profilePreview)))
              }
              onClick={() => {
                setErrorMsg(null);
                setStep(num);
              }}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition-colors",
                active
                  ? "bg-[#1a1918] text-white"
                  : done
                    ? "bg-[#e8f6ee] text-[#177245]"
                    : "bg-[#f3f1ec] text-[#6b6861]",
              )}
            >
              {done && <CheckIcon className="size-3 stroke-[2.5]" />}
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="pt-3.5">
          <Alert variant="error">
            <AlertTriangleIcon className="size-4" />
            <AlertTitle>向导提示</AlertTitle>
            <AlertDescription>{errorMsg}</AlertDescription>
          </Alert>
        </div>
      )}

      {step === 1 && (
        <div className="pt-4 flex flex-col gap-4">
          <div className="rounded-xl border border-[#e5e3dc] bg-white p-3.5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-semibold text-[#1a1918]">
                共享去重拓扑：为什么多个工具不会重复占用磁盘？
              </div>
              <ToneBadge tone="info">
                已选 {selectedAgents.length} 个 Agent → 物理去重写 {model.targets.length} 处目录
              </ToneBadge>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-[#cde6d8] bg-[#f6fef9] p-3 flex flex-col gap-1.5 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <FolderIcon className="size-3.5 text-[#177245] shrink-0" />
                  <span className="font-semibold text-[#1a1918]">共享直读目录</span>
                  <code className="path font-semibold text-[#177245]">{sharedLocDisplay}</code>
                  <ToneBadge tone="ok">只写 1 份副本</ToneBadge>
                </div>
                <p className="text-[11.5px] text-[#57544f] leading-relaxed">
                  支持通用 <code className="path">~/.agents/skills</code> 的宿主共用同一物理目录，无需往私有目录双写，彻底避免重复加载与多端漂移。
                </p>
                <div className="flex items-center gap-1 flex-wrap pt-0.5">
                  {selectedSharedAgents.length === 0 ? (
                    <span className="text-[11px] text-muted-foreground">当前未选共享宿主</span>
                  ) : (
                    selectedSharedAgents.map((a) => (
                      <span key={a.id} className="preview-chip bg-white">
                        {a.name}
                      </span>
                    ))
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-[#e5e3dc] bg-[#faf9f6] p-3 flex flex-col gap-1.5 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <FolderIcon className="size-3.5 text-[#5c5a55] shrink-0" />
                  <span className="font-semibold text-[#1a1918]">独立专属目录</span>
                  <ToneBadge tone="muted">
                    {selectedOwnAgents.length > 0 ? `${selectedOwnAgents.length} 处专属` : "按需写入"}
                  </ToneBadge>
                </div>
                <p className="text-[11.5px] text-[#57544f] leading-relaxed">
                  仅读取自身配置目录的宿主（如 Claude Code 的 <code className="path">~/.claude/skills</code>）自动写入专属目录，独立更新互不覆盖。
                </p>
                <div className="flex items-center gap-1 flex-wrap pt-0.5">
                  {selectedOwnAgents.length === 0 ? (
                    <span className="text-[11px] text-muted-foreground">当前未选专属目录宿主</span>
                  ) : (
                    selectedOwnAgents.map((a) => {
                      const loc = model.locById.get(a.ownLocationId);
                      return (
                        <span key={a.id} className="preview-chip bg-white">
                          {a.name} → {loc?.display ?? a.ownLocationId}
                        </span>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-[#1a1918]">
                本机已探测到的编程 Agent ({detectedAgents.length})
              </span>
              {undetectedAgents.length > 0 && (
                <button
                  type="button"
                  className="text-xs text-[#5c5a55] hover:text-[#1a1918] underline underline-offset-2"
                  onClick={() => setShowUndetected((v) => !v)}
                >
                  {showUndetected
                    ? "收起未检测到的 Agent"
                    : `展开其他未检测 Agent (${undetectedAgents.length})`}
                </button>
              )}
            </div>

            {detectedAgents.length === 0 ? (
              <div className="rounded-xl border border-[#e5e3dc] bg-white p-3 text-xs text-muted-foreground">
                未探测到宿主特征目录，已默认预选通用共享目录与 Claude Code。可在下方展开手动勾选。
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {detectedAgents.map(renderAgentToggle)}
              </div>
            )}

            {showUndetected && undetectedAgents.length > 0 && (
              <div className="pt-2 border-t border-[#eae8e2] flex flex-col gap-2">
                <span className="text-xs text-muted-foreground">
                  其他支持但本机尚未探测到目录的 Agent：
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {undetectedAgents.map(renderAgentToggle)}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-[#f0efe9]">
            <span className="text-xs text-[#6a675f]">
              提示：安装不会触碰目录中已有的手写技能或外部软链。
            </span>
            <Button
              size="sm"
              className="rounded-lg"
              disabled={selectedAgents.length === 0}
              onClick={() => {
                setErrorMsg(null);
                setStep(2);
              }}
            >
              下一步：选择技能方案
              <ArrowRightIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="pt-4 flex flex-col gap-4">
          <div className="inline-flex rounded-xl border border-[#e2dfd7] bg-[#f3f1ec] p-1 gap-1 w-fit flex-wrap">
            <button
              type="button"
              onClick={() => {
                setMode("preset");
                setErrorMsg(null);
              }}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                mode === "preset"
                  ? "bg-white text-[#1a1918] shadow-2xs"
                  : "text-[#6b6861] hover:text-[#1a1918]",
              )}
            >
              选择推荐内置预设
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("profile");
                setErrorMsg(null);
              }}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                mode === "profile"
                  ? "bg-white text-[#1a1918] shadow-2xs"
                  : "text-[#6b6861] hover:text-[#1a1918]",
              )}
            >
              导入朋友分享的 skills-profile.json
            </button>
          </div>

          {mode === "preset" ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {presets.map((preset) => {
                const isSelected = selectedPreset?.id === preset.id;
                return (
                  <div
                    key={preset.id}
                    data-onboarding-preset={preset.id}
                    onClick={() => {
                      setSelectedPresetId(preset.id);
                      setPresetPreview(null);
                    }}
                    className={cn(
                      "rounded-xl border p-3.5 cursor-pointer flex flex-col justify-between gap-2.5 transition-colors min-w-0",
                      isSelected
                        ? "border-[#1a1918] bg-white ring-1 ring-[#1a1918]"
                        : "border-[#e2dfd7] bg-white/80 hover:border-[#c9c5ba]",
                    )}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[14.5px] font-semibold text-[#1a1918]">
                            {preset.title}
                          </span>
                          {preset.id === "friends-starter" ? (
                            <ToneBadge tone="rec">首次开箱推荐</ToneBadge>
                          ) : (
                            <ToneBadge tone={preset.builtin ? "muted" : "info"}>
                              {preset.builtin ? "内置预设" : "自定义"}
                            </ToneBadge>
                          )}
                        </div>
                        <span className="text-xs font-medium text-[#5c5a55]">
                          {preset.skillCount} 个技能
                        </span>
                      </div>
                      {preset.blurb && (
                        <p className="text-xs text-[#57544f] leading-relaxed mt-1">
                          {preset.blurb}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {preset.skills.slice(0, 6).map((name) => (
                        <span key={name} className="preview-chip">
                          {name}
                        </span>
                      ))}
                      {preset.skillCount > 6 && (
                        <span className="preview-chip text-muted-foreground">
                          +{preset.skillCount - 6}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                void handleFileLoad(e.dataTransfer.files?.[0]);
              }}
              className={cn(
                "rounded-xl border-2 border-dashed p-4 flex flex-col gap-3 transition-colors bg-white",
                dragActive ? "border-[#1a1918] bg-[#faf9f6]" : "border-[#dad7ce]",
              )}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                <span className="font-medium text-[#1a1918]">
                  拖入 <code className="path">skills-profile.json</code>（或社区{" "}
                  <code className="path">skills-lock.json</code>），或直接粘贴 JSON 内容
                </span>
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#dad7ce] bg-[#faf9f6] px-2.5 py-1.5 text-xs font-medium text-[#1a1918] hover:bg-[#efede7] cursor-pointer">
                  <UploadIcon className="size-3.5" />
                  选择清单文件
                  <input
                    type="file"
                    accept=".json,application/json"
                    aria-label="上传 skills-profile.json 文件"
                    className="sr-only"
                    onChange={(e) => void handleFileLoad(e.target.files?.[0])}
                  />
                </label>
              </div>

              <textarea
                aria-label="粘贴 skills-profile.json 内容"
                value={profileText}
                onChange={(e) => {
                  setProfileText(e.target.value);
                  setProfilePreview(null);
                  setErrorMsg(null);
                }}
                rows={6}
                placeholder='{"kind": "parking-skills-profile", "schemaVersion": 1, "builtinSkills": [...]}'
                className="w-full rounded-lg border border-[#dedbd3] bg-[#faf9f6] p-2.5 font-mono text-[11.5px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1a1918]/15"
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-[#f0efe9]">
            <Button
              size="sm"
              variant="outline"
              className="rounded-lg bg-white"
              disabled={loadingPreview}
              onClick={() => {
                setErrorMsg(null);
                setStep(1);
              }}
            >
              <ArrowLeftIcon className="size-3.5" />
              上一步
            </Button>
            <Button
              size="sm"
              className="rounded-lg"
              disabled={loadingPreview}
              onClick={() => void handleAdvanceToPreview()}
            >
              {loadingPreview ? <Spinner className="size-3.5" /> : null}
              下一步：预览与体检
              <ArrowRightIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="pt-4 flex flex-col gap-4 text-xs">
          {mode === "preset" && presetPreview && (
            <div className="rounded-xl border border-[#e5e3dc] bg-white p-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <ShieldCheckIcon className="size-4 text-[#177245]" />
                  <span className="font-semibold text-[13.5px] text-[#1a1918]">
                    预设方案：{presetPreview.preset.title}（共 {presetPreview.skills.length} 个技能）
                  </span>
                  <ToneBadge tone="ok">内置清单已核验</ToneBadge>
                </div>
                <ToneBadge tone="info">
                  已选 {selectedAgents.length} 个 Agent → 物理去重写 {presetPreview.targets.length} 处目录
                </ToneBadge>
              </div>
              <div className="flex flex-wrap gap-1">
                {presetPreview.skills.map((name) => (
                  <span key={name} className="preview-chip">
                    {name}
                  </span>
                ))}
              </div>
            </div>
          )}

          {mode === "profile" && profilePreview && (
            <div className="rounded-xl border border-[#e5e3dc] bg-white p-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <ShieldCheckIcon className="size-4 text-[#177245]" />
                  <span className="font-semibold text-[13.5px] text-[#1a1918]">
                    清单预检与静态体检摘要
                  </span>
                  <ToneBadge tone="muted">{profilePreview.format}</ToneBadge>
                  {profilePreview.blocked ? (
                    <ToneBadge tone="bad">静态体检阻断</ToneBadge>
                  ) : (
                    <ToneBadge tone="ok">哈希与预检通过</ToneBadge>
                  )}
                </div>
                <ToneBadge tone="info">
                  已选 {selectedAgents.length} 个 Agent → 物理去重写 {profilePreview.targets.length} 处目录
                </ToneBadge>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <ToneBadge tone={profilePreview.doctor.summary.blockers > 0 ? "bad" : "ok"}>
                  元数据阻断 {profilePreview.doctor.summary.blockers}
                </ToneBadge>
                <ToneBadge tone={profilePreview.doctor.summary.collisions > 0 ? "bad" : "muted"}>
                  重名冲突 {profilePreview.doctor.summary.collisions}
                </ToneBadge>
                <ToneBadge tone={profilePreview.doctor.summary.toolNameWarnings > 0 ? "warn" : "muted"}>
                  跨宿主工具提示 {profilePreview.doctor.summary.toolNameWarnings}
                </ToneBadge>
                <ToneBadge tone={profilePreview.doctor.summary.executables > 0 ? "info" : "muted"}>
                  可执行脚本 {profilePreview.doctor.summary.executables}
                </ToneBadge>
              </div>

              {profilePreview.builtinSkills.length > 0 && (
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-[#1a1918]">
                    内置技能 ({profilePreview.builtinSkills.length})
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {profilePreview.builtinSkills.map((name) => (
                      <span key={name} className="preview-chip">
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(profilePreview.skippedBuiltins?.length ?? 0) > 0 && (
                <Alert variant="warning">
                  <AlertTriangleIcon className="size-4" />
                  <AlertTitle>
                    已跳过 {profilePreview.skippedBuiltins!.length} 个当前环境未收录的内置技能
                  </AlertTitle>
                  <AlertDescription>
                    {profilePreview.skippedBuiltins!.map((sk) => (
                      <div key={sk.name}>
                        <code className="path">{sk.name}</code>：{sk.reason}
                      </div>
                    ))}
                  </AlertDescription>
                </Alert>
              )}

              {profilePreview.externalSources.length > 0 && (
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-[#1a1918]">
                    外部锁定 Git 源 ({profilePreview.externalSources.length})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {profilePreview.externalSources.map((src) => (
                      <span key={src.id} className="preview-chip font-mono">
                        {src.source}@{src.commit.slice(0, 8)} ({src.skills.map((s) => s.name).join(", ")})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {profilePreview.doctor.collisions.length > 0 && (
                <Alert variant="error">
                  <AlertTriangleIcon className="size-4" />
                  <AlertTitle>重名冲突阻断</AlertTitle>
                  <AlertDescription>
                    {profilePreview.doctor.collisions.map((c) => (
                      <div key={`${c.kind}:${c.name}:${c.target ?? ""}`}>
                        {formatOnboardingCollision(c)}
                      </div>
                    ))}
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}

          {previewTargets.length > 0 && (
            <div className="rounded-xl border border-[#e5e3dc] bg-white p-3.5 flex flex-col gap-2">
              <div className="font-semibold text-[#1a1918]">
                物理去重目标目录写入预览 ({previewTargets.length} 处)
              </div>
              <div className="flex flex-col gap-1.5">
                {previewTargets.map((t) => (
                  <div
                    key={t.key}
                    className="flex items-center justify-between gap-2 flex-wrap rounded-lg bg-[#faf9f6] border border-[#eae8e2] px-3 py-2"
                  >
                    <code className="path font-semibold text-[#1a1918] break-all">{t.display}</code>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {t.created.length > 0 && <ToneBadge tone="ok">+{t.created.length} 新建副本</ToneBadge>}
                      {t.repaired.length > 0 && <ToneBadge tone="info">↻{t.repaired.length} 更新副本</ToneBadge>}
                      {t.kept.length > 0 && <ToneBadge tone="muted">{t.kept.length} 已同步</ToneBadge>}
                      {t.skippedConflict.length > 0 && (
                        <ToneBadge tone="bad">{t.skippedConflict.length} 受保护跳过</ToneBadge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-[#f0efe9]">
            <Button
              size="sm"
              variant="outline"
              className="rounded-lg bg-white"
              disabled={installing}
              onClick={() => {
                setErrorMsg(null);
                setStep(2);
              }}
            >
              <ArrowLeftIcon className="size-3.5" />
              上一步
            </Button>
            <Button
              size="sm"
              className="rounded-lg"
              disabled={installing || isBlocked}
              onClick={() => void handleInstallNow()}
            >
              {installing ? <Spinner className="size-3.5" /> : <DownloadIcon className="size-3.5" />}
              一键完成安装
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
