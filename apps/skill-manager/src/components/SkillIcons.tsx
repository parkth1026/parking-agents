import { useEffect, useState } from "react";
import type * as React from "react";
import {
  ActivityIcon,
  AlertTriangleIcon,
  ArchiveIcon,
  BookOpenIcon,
  BotIcon,
  CheckIcon,
  CompassIcon,
  CpuIcon,
  FileWarningIcon,
  FlameIcon,
  Gamepad2Icon,
  GitBranchIcon,
  GitForkIcon,
  GlobeIcon,
  GraduationCapIcon,
  LayersIcon,
  MonitorIcon,
  NetworkIcon,
  NewspaperIcon,
  PaletteIcon,
  PenToolIcon,
  PresentationIcon,
  RadarIcon,
  ScissorsIcon,
  SearchIcon,
  ShieldAlertIcon,
  ShoppingBagIcon,
  SparklesIcon,
  TerminalIcon,
  TrendingUpIcon,
  UserCheckIcon,
  WrenchIcon,
} from "lucide-react";
import { fetchIconObjectUrl, getCachedIconObjectUrl } from "~/api";
import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";
import type { EvidenceLevel, RepoSkill } from "~/types";
import { getSkillIssueTag, type BadgeTone, type SkillComputedStatus } from "~/model";
export type { BadgeTone };

const TONE_CLASSES: Record<BadgeTone, string> = {
  ok: "bg-[#ecfdf5] text-[#15803d] border-[#bbf7d0]",
  warn: "bg-[#fef3c7] text-[#b45309] border-[#f6d58e]",
  rec: "bg-[#fef3c7] text-[#b45309] border-[#f6d58e] font-semibold",
  info: "bg-[#eff6ff] text-[#1d4ed8] border-[#bfdbfe]",
  bad: "bg-[#fef2f2] text-[#c83e37] border-[#fecaca]",
  muted: "bg-[#f1efe9] text-[#6b6861] border-transparent",
  dashed: "bg-[#faf9f6] text-[#78746c] border-dashed border-[#d4d0c7]",
};

export function ToneBadge({
  tone = "muted",
  className,
  children,
  ...props
}: React.ComponentProps<"span"> & { tone?: BadgeTone }) {
  return (
    <Badge
      variant="outline"
      className={cn("h-5 px-2 text-[11px] rounded-full font-medium", TONE_CLASSES[tone], className)}
      {...props}
    >
      {children}
    </Badge>
  );
}

const EVIDENCE_LABELS: Record<EvidenceLevel, string> = {
  verified: "登记已核实",
  doc: "官方文档 · 未实机",
  local: "本机证据",
  faq: "官方 FAQ + 本机目录",
  upstream: "仅上游登记 · 未实机",
};

export function EvidenceBadge({ level }: { level: EvidenceLevel }) {
  const tone: BadgeTone = level === "verified" ? "ok" : level === "upstream" ? "dashed" : "warn";
  return (
    <ToneBadge tone={tone} className="text-[10.5px]">
      {EVIDENCE_LABELS[level] ?? level}
    </ToneBadge>
  );
}

export function SkillStatusBadges({ status }: { status?: SkillComputedStatus }) {
  if (!status) return null;
  if (status.orphan) {
    return (
      <ToneBadge tone="bad">
        <AlertTriangleIcon className="size-3" />
        仓库已删除
      </ToneBadge>
    );
  }
  const issueTag = getSkillIssueTag(status, false);

  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      {status.state === "installed" && (
        <ToneBadge tone="ok">
          <CheckIcon className="size-3" />
          已安装
        </ToneBadge>
      )}
      {status.state === "partial" && (
        <ToneBadge tone="warn">
          部分 {status.ok}/{status.total}
        </ToneBadge>
      )}
      {status.state === "none" && !status.conflict && <ToneBadge tone="muted">未安装</ToneBadge>}
      {issueTag && (
        <ToneBadge tone={issueTag[1]}>
          <AlertTriangleIcon className="size-3" />
          {issueTag[0]}
        </ToneBadge>
      )}
    </span>
  );
}

const SUITE_SVGS: Record<string, { bg: string; fg: string; svg: React.ReactNode }> = {
  workflow: {
    bg: "#FEF3C7",
    fg: "#B45309",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="18" cy="18" r="2.5" />
        <circle cx="18" cy="6" r="2.5" />
        <path d="M8.5 6h7M6 8.5V15a3 3 0 0 0 3 3h6.5M18 8.5v7" />
      </svg>
    ),
  },
  "ue-ci": {
    bg: "#1E293B",
    fg: "#F8FAFC",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <circle cx="12" cy="12" r="9" />
        <path d="M8.5 8v5.5a3.5 3.5 0 0 0 7 0V8" />
        <path d="M15.5 14l1.5 1.5" />
      </svg>
    ),
  },
  pstack: {
    bg: "#EEF2FF",
    fg: "#4338CA",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
        <path d="m3 12 9 4.5 9-4.5" />
        <path d="m3 16.5 9 4.5 9-4.5" />
      </svg>
    ),
  },
  "mattpocock-skills": {
    bg: "#ECFDF5",
    fg: "#047857",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <polyline points="8 7 3 12 8 17" />
        <polyline points="16 7 21 12 16 17" />
        <line x1="14" y1="5" x2="10" y2="19" />
      </svg>
    ),
  },
  "ui-ux-pro-max-skill": {
    bg: "#FFF1F2",
    fg: "#BE123C",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <rect x="3" y="3" width="8" height="8" rx="2" />
        <rect x="13" y="3" width="8" height="8" rx="2" />
        <rect x="3" y="13" width="8" height="8" rx="2" />
        <circle cx="17" cy="17" r="4" />
      </svg>
    ),
  },
};

const BRAND_SVGS: Record<string, { bg: string; fg: string; svg: React.ReactNode }> = {
  github: {
    bg: "#18181B",
    fg: "#FFFFFF",
    svg: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="size-full">
        <path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.62.07-.62 1 .07 1.53 1.05 1.53 1.05.9 1.57 2.35 1.12 2.92.85.09-.66.35-1.12.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05A9.35 9.35 0 0 1 12 6.84c.85 0 1.7.12 2.5.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z" />
      </svg>
    ),
  },
  gitlab: {
    bg: "#FFF4ED",
    fg: "#E24329",
    svg: (
      <svg viewBox="0 0 24 24" fill="currentColor" className="size-full">
        <path d="M22.65 14.39 12 22.13 1.35 14.39a.84.84 0 0 1-.3-.94l1.22-3.78 2.44-7.51a.42.42 0 0 1 .8 0l2.44 7.51h8.1l2.44-7.51a.42.42 0 0 1 .8 0l2.44 7.51 1.22 3.78a.84.84 0 0 1-.3.94Z" />
      </svg>
    ),
  },
  playwright: {
    bg: "#ECFDF5",
    fg: "#15803D",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <path d="M4 6.5c0-1.4 3-2.5 6.5-2.5S17 5.1 17 6.5V11c0 3.6-2.9 6.5-6.5 6.5S4 14.6 4 11V6.5Z" />
        <path d="M17 8.5c1.8.4 3 1.2 3 2.1v3.2c0 2.9-2.2 5.2-5 5.2-.9 0-1.8-.3-2.5-.7" />
        <circle cx="8.2" cy="9.5" r=".7" fill="currentColor" />
        <circle cx="12.8" cy="9.5" r=".7" fill="currentColor" />
        <path d="M8.5 13c1.1 1 2.9 1 4 0" />
      </svg>
    ),
  },
  react: {
    bg: "#ECFEFF",
    fg: "#0891B2",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="size-full">
        <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
        <ellipse cx="12" cy="12" rx="9" ry="3.6" />
        <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)" />
        <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)" />
      </svg>
    ),
  },
  drawio: {
    bg: "#FFF7ED",
    fg: "#EA580C",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <rect x="8.5" y="3" width="7" height="5" rx="1.2" />
        <rect x="2.5" y="16" width="7" height="5" rx="1.2" />
        <rect x="14.5" y="16" width="7" height="5" rx="1.2" />
        <path d="M12 8v3.5M12 11.5H6v4.5M12 11.5h6v4.5" />
      </svg>
    ),
  },
  openai: {
    bg: "#F4F4F5",
    fg: "#18181B",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <path d="M12 3.2a4.4 4.4 0 0 1 3.8 2.2l1.8 3.1a4.4 4.4 0 0 1 0 4.4l-1.8 3.1a4.4 4.4 0 0 1-3.8 2.2H8.4a4.4 4.4 0 0 1-3.8-2.2l-1.8-3.1a4.4 4.4 0 0 1 0-4.4l1.8-3.1A4.4 4.4 0 0 1 8.4 3.2Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
  },
  deepseek: {
    bg: "#EFF6FF",
    fg: "#2563EB",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <path d="M3 15c2.2-5 6.8-8 12.2-7.5 2.4.2 4.3 1.4 5.8 3.2-1.8.4-3.3 1.2-4.3 2.4 1.2.4 2.3 1.2 3 2.4-2.6 2.1-6.2 3-10 2.5C6.8 17.6 4.5 16.5 3 15Z" />
        <circle cx="14.5" cy="11" r="1" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  lark: {
    bg: "#EFF6FF",
    fg: "#1D4ED8",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <path d="M4 5l9 4 7-4-4 14-7-5-5-9Z" />
        <path d="M13 9l-4 5" />
      </svg>
    ),
  },
  "epic-ue": {
    bg: "#18181B",
    fg: "#FAFAFA",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <circle cx="12" cy="12" r="9" />
        <path d="M9 8v6.2a2.8 2.8 0 0 0 5.6 0V8" />
        <path d="M14.6 13.5l1.4 1.5" />
      </svg>
    ),
  },
  "ue-solver": {
    bg: "#1E293B",
    fg: "#F8FAFC",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <circle cx="12" cy="12" r="9" />
        <path d="M9 8.5v5.5a3 3 0 0 0 6 0V8.5" />
      </svg>
    ),
  },
  "ue-log": {
    bg: "#F1F5F9",
    fg: "#334155",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <path d="M3 12h4l2.5-6 4 12 2.5-6H21" />
      </svg>
    ),
  },
  "jenkins-pair": {
    bg: "#FEF2F2",
    fg: "#DC2626",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <circle cx="6" cy="12" r="3" />
        <circle cx="18" cy="12" r="3" />
        <path d="M9 12h6M13.5 9.5 16 12l-2.5 2.5" />
      </svg>
    ),
  },
  "jenkins-learn": {
    bg: "#FEF2F2",
    fg: "#B91C1C",
    svg: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="size-full">
        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        <path d="m9 10 2 2 4-4" />
      </svg>
    ),
  },
};

type LucideComp = typeof CompassIcon;

const ICON_KEY_PRESETS: Record<string, [LucideComp, string, string]> = {
  compass: [CompassIcon, "#FEF3C7", "#B45309"],
  "shield-alert": [ShieldAlertIcon, "#FFF7ED", "#C2410C"],
  search: [SearchIcon, "#FEF3C7", "#A16207"],
  radar: [RadarIcon, "#FEF3C7", "#B45309"],
  flame: [FlameIcon, "#FFF1F2", "#BE123C"],
  sparkles: [SparklesIcon, "#FEF3C7", "#D97706"],
  globe: [GlobeIcon, "#EEF2FF", "#4338CA"],
  network: [NetworkIcon, "#F5F3FF", "#7C3AED"],
  presentation: [PresentationIcon, "#FFF1F2", "#E11D48"],
  "git-fork": [GitForkIcon, "#F5F3FF", "#6D28D9"],
  scissors: [ScissorsIcon, "#F0F9FF", "#0369A1"],
  "git-branch": [GitBranchIcon, "#F0F9FF", "#0284C7"],
  layers: [LayersIcon, "#F0F9FF", "#0369A1"],
  wrench: [WrenchIcon, "#F0F9FF", "#0369A1"],
  activity: [ActivityIcon, "#F0F9FF", "#0369A1"],
  monitor: [MonitorIcon, "#F1F5F9", "#334155"],
  terminal: [TerminalIcon, "#F4F4F5", "#27272A"],
  "file-warning": [FileWarningIcon, "#FEF2F2", "#B91C1C"],
  "pen-tool": [PenToolIcon, "#ECFDF5", "#047857"],
  "book-open": [BookOpenIcon, "#ECFDF5", "#047857"],
  newspaper: [NewspaperIcon, "#ECFDF5", "#0F766E"],
  "trending-up": [TrendingUpIcon, "#ECFDF5", "#059669"],
  "user-sparkles": [UserCheckIcon, "#F5F3FF", "#7C3AED"],
  "graduation-cap": [GraduationCapIcon, "#EFF6FF", "#2563EB"],
  gamepad: [Gamepad2Icon, "#EFF6FF", "#1D4ED8"],
  "shopping-bag": [ShoppingBagIcon, "#FFF7ED", "#C2410C"],
};

const GROUP_FALLBACKS: Record<string, [LucideComp, string, string]> = {
  product: [CompassIcon, "#FEF3C7", "#B45309"],
  design: [PaletteIcon, "#F5F3FF", "#6D28D9"],
  dev: [TerminalIcon, "#F0F9FF", "#0369A1"],
  ue: [CpuIcon, "#F1F5F9", "#334155"],
  "ue-ci": [CpuIcon, "#F1F5F9", "#334155"],
  ops: [WrenchIcon, "#F1F5F9", "#334155"],
  writing: [BookOpenIcon, "#ECFDF5", "#047857"],
  ai: [BotIcon, "#EFF6FF", "#2563EB"],
  workflow: [GitForkIcon, "#FEF3C7", "#B45309"],
  pstack: [LayersIcon, "#EEF2FF", "#4338CA"],
  "mattpocock-skills": [ScissorsIcon, "#ECFDF5", "#047857"],
  "ui-ux-pro-max-skill": [PaletteIcon, "#FFF1F2", "#BE123C"],
  maturity: [ArchiveIcon, "#F4F4F5", "#71717A"],
};

const FALLBACK_MATURITY: [LucideComp, string, string] = [ArchiveIcon, "#F4F4F5", "#71717A"];

function IconTile({
  size,
  radius,
  bg,
  fg,
  padding,
  className,
  children,
}: {
  size: number;
  radius: string;
  bg?: string;
  fg?: string;
  padding?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn("inline-flex items-center justify-center shrink-0", radius, className)}
      style={{ width: size, height: size, padding, background: bg, color: fg }}
      aria-hidden="true"
    >
      {children}
    </span>
  );
}

export function SuiteIcon({ suiteId, size = 44 }: { suiteId: string; size?: number }) {
  const brand = SUITE_SVGS[suiteId];
  if (brand) {
    return (
      <IconTile size={size} radius="rounded-[11px]" bg={brand.bg} fg={brand.fg} padding={Math.round(size * 0.24)}>
        {brand.svg}
      </IconTile>
    );
  }
  const [Icon, bg, fg] = GROUP_FALLBACKS[suiteId] ?? FALLBACK_MATURITY;
  return (
    <IconTile size={size} radius="rounded-[11px]" bg={bg} fg={fg}>
      <Icon style={{ width: size * 0.48, height: size * 0.48 }} />
    </IconTile>
  );
}

export function SkillIcon({
  skill,
  groupId,
  size = 36,
}: {
  skill: RepoSkill | undefined;
  groupId: string;
  size?: number;
}) {
  const iconUrl = skill?.iconUrl ?? null;
  const [blobUrl, setBlobUrl] = useState<string | null>(() => getCachedIconObjectUrl(iconUrl));

  useEffect(() => {
    if (!iconUrl) {
      setBlobUrl(null);
      return;
    }
    const cached = getCachedIconObjectUrl(iconUrl);
    if (cached) {
      setBlobUrl(cached);
      return;
    }
    let active = true;
    fetchIconObjectUrl(iconUrl)
      .then((url) => {
        if (active) setBlobUrl(url);
      })
      .catch(() => {
        if (active) setBlobUrl(null);
      });
    return () => {
      active = false;
    };
  }, [iconUrl]);

  if (iconUrl && blobUrl) {
    return (
      <IconTile size={size} radius="rounded-[9px]" className="overflow-hidden border border-[#efede8] bg-white">
        <img src={blobUrl} alt="" className="size-full object-cover" />
      </IconTile>
    );
  }
  const key = skill?.iconKey ?? "";
  const brandSvg = BRAND_SVGS[key];
  if (brandSvg) {
    return (
      <IconTile
        size={size}
        radius="rounded-[9px]"
        bg={brandSvg.bg}
        fg={brandSvg.fg}
        padding={Math.round(size * 0.22)}
      >
        {brandSvg.svg}
      </IconTile>
    );
  }
  const [Icon, bg, fg] =
    ICON_KEY_PRESETS[key] ??
    GROUP_FALLBACKS[groupId] ??
    (skill ? GROUP_FALLBACKS[skill.pack] : undefined) ??
    FALLBACK_MATURITY;
  return (
    <IconTile size={size} radius="rounded-[9px]" bg={bg} fg={fg}>
      <Icon style={{ width: size * 0.47, height: size * 0.47 }} strokeWidth={1.85} />
    </IconTile>
  );
}
