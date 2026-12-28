import { useId, useState } from "react";
import { ToneBadge } from "~/components/SkillIcons";
import type { InstallMode, TargetTopology } from "~/types";

const STORAGE_KEY = "skill-manager-install-mode";

const OPTIONS: { value: InstallMode; label: string; description: string }[] = [
  { value: "link", label: "link（直链开发目录）", description: "各宿主目录直接联接到本仓技能目录，仓库改动立即生效。" },
  {
    value: "copy",
    label: "copy（复制至 .agents/skills + 联接至其他宿主）",
    description: "只写 1 份带回执的副本，仓库改动要重新安装才生效。只有 1 处目标目录时直接写副本。",
  },
];

/** Remembered between dialogs, so someone who chose copy is not silently switched back by the next install. */
export function useInstallMode() {
  const [mode, setMode] = useState<InstallMode>(() => (localStorage.getItem(STORAGE_KEY) === "copy" ? "copy" : "link"));
  return [
    mode,
    (next: InstallMode) => {
      localStorage.setItem(STORAGE_KEY, next);
      setMode(next);
    },
  ] as const;
}

export function InstallModeField({ value, onChange, disabled }: {
  value: InstallMode;
  onChange: (mode: InstallMode) => void;
  disabled?: boolean;
}) {
  const group = useId();
  return (
    <fieldset className="rounded-xl border border-[#e5e3dc] bg-[#faf9f6] p-3 grid gap-2 text-xs" disabled={disabled}>
      <legend className="px-1 font-medium">安装模式</legend>
      {OPTIONS.map((option) => (
        <label key={option.value} className="flex items-start gap-2 cursor-pointer">
          <input type="radio" name={group} checked={value === option.value} onChange={() => onChange(option.value)} />
          <span>
            <span className="font-medium">{option.label}</span>
            <span className="block text-muted-foreground mt-0.5">{option.description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const KIND_LABELS = {
  "repo-link": "直链仓库",
  "canonical-copy": "写入副本",
  "independent-copy": "独立副本",
  "fanout-link": "联接共享副本",
  "copy-fallback": "改用独立副本",
} as const;

/** What each planned entry becomes in this directory, and which other hosts change as a consequence. */
export function TopologyNotes({ target }: { target: TargetTopology }) {
  const plans = target.plans ?? [];
  const reasons = [...new Set(plans.map((p) => p.fallbackReason).filter((r) => r !== null))];
  return (
    <>
      {target.implicit && <ToneBadge tone="info">未选中 · 作为共享副本存放目录写入</ToneBadge>}
      {(Object.keys(KIND_LABELS) as (keyof typeof KIND_LABELS)[]).map((kind) => {
        const count = plans.filter((p) => p.kind === kind).length;
        return count > 0 && (
          <ToneBadge key={kind} tone={kind === "copy-fallback" ? "warn" : "muted"}>{KIND_LABELS[kind]} {count}</ToneBadge>
        );
      })}
      {reasons.map((reason) => (
        <p key={reason} className="w-full break-all text-muted-foreground">
          {plans.filter((p) => p.fallbackReason === reason).map((p) => p.name).join("、")} · {reason}
        </p>
      ))}
      {(target.materialized ?? []).map((m) => (
        <p key={m.path} className="w-full break-all text-amber-800">{m.display}/{m.name} 原联接到此副本，转为独立安装</p>
      ))}
    </>
  );
}
