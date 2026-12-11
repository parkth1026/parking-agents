import { useState } from "react";
import { AlertTriangleIcon, CheckIcon, CopyIcon, FolderOpenIcon } from "lucide-react";
import { api } from "~/api";
import { cn } from "~/lib/utils";
import type { RevealTarget } from "~/types";

export function joinNativePath(base: string, ...segments: string[]): string {
  if (!base) return segments.join("/");
  const sep = base.includes("\\") ? "\\" : "/";
  const cleanBase = base.replace(/[\\/]+$/, "");
  const cleanSegs = segments
    .filter(Boolean)
    .map((s) => s.replace(/^[\\/]+|[\\/]+$/g, "").replace(/[\\/]+/g, sep));
  return cleanSegs.length > 0 ? [cleanBase, ...cleanSegs].join(sep) : cleanBase;
}

export function LocalPath({
  display,
  copyPath,
  reveal,
  suffix,
  codeClassName,
  className,
}: {
  display: string;
  copyPath: string;
  reveal?: RevealTarget;
  suffix?: string;
  codeClassName?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [openState, setOpenState] = useState<"idle" | "ok" | "err">("idle");
  const [openErr, setOpenErr] = useState<string | null>(null);

  const handleCopy = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    void navigator.clipboard?.writeText(copyPath);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const handleReveal = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!reveal) return;
    try {
      await api.revealPath(reveal);
      setOpenErr(null);
      setOpenState("ok");
      window.setTimeout(() => setOpenState("idle"), 1200);
    } catch (err) {
      setOpenErr((err as Error).message);
      setOpenState("err");
      window.setTimeout(() => setOpenState("idle"), 2400);
    }
  };

  const isSelectTarget =
    reveal?.kind === "prompt" || Boolean(reveal?.kind === "location" && reveal.skillName);

  return (
    <span className={cn("inline-flex items-center gap-0.5 max-w-full align-baseline flex-wrap", className)}>
      <code className={cn("path", codeClassName)} title={copyPath}>
        {display}
      </code>
      {suffix ? <span className="text-[11px] text-muted-foreground mr-0.5">{suffix}</span> : null}
      <span className="inline-flex items-center shrink-0">
        <button
          type="button"
          onClick={handleCopy}
          aria-label="复制路径"
          title={copied ? `已复制：${copyPath}` : `复制绝对路径：${copyPath}`}
          className="inline-flex items-center justify-center size-5 rounded text-[#8a867e] hover:text-[#1a1918] hover:bg-[#eae8e1] transition-colors cursor-pointer"
        >
          {copied ? <CheckIcon className="size-3 text-[#177245]" /> : <CopyIcon className="size-3" />}
        </button>
        {reveal ? (
          <button
            type="button"
            onClick={(e) => void handleReveal(e)}
            aria-label="打开所在文件夹"
            title={
              openState === "err" && openErr
                ? `打开失败：${openErr}`
                : isSelectTarget
                  ? `在文件管理器中定位：${copyPath}`
                  : `打开文件夹：${copyPath}`
            }
            className="inline-flex items-center justify-center size-5 rounded text-[#8a867e] hover:text-[#1a1918] hover:bg-[#eae8e1] transition-colors cursor-pointer"
          >
            {openState === "ok" ? (
              <CheckIcon className="size-3 text-[#177245]" />
            ) : openState === "err" ? (
              <AlertTriangleIcon className="size-3 text-[#c83e37]" />
            ) : (
              <FolderOpenIcon className="size-3" />
            )}
          </button>
        ) : null}
      </span>
    </span>
  );
}
