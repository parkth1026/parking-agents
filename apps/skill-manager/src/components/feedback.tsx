import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { CheckCircle2Icon, InfoIcon, XCircleIcon, XIcon } from "lucide-react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { cn } from "~/lib/utils";

// ---- 轻量通知：右下角堆叠，6 秒自动消失 --------------------------------------

type NoticeTone = "success" | "error" | "info";
interface Notice {
  id: number;
  tone: NoticeTone;
  title: string;
  detail?: string;
}

interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
}

interface FeedbackApi {
  notify: (tone: NoticeTone, title: string, detail?: string) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const FeedbackContext = createContext<FeedbackApi | null>(null);

export function useFeedback(): FeedbackApi {
  const ctx = useContext(FeedbackContext);
  if (!ctx) throw new Error("useFeedback 必须在 FeedbackProvider 内使用");
  return ctx;
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => setNotices((list) => list.filter((n) => n.id !== id)), []);

  const notify = useCallback(
    (tone: NoticeTone, title: string, detail?: string) => {
      const id = ++seq.current;
      setNotices((list) => [...list.slice(-4), { id, tone, title, detail }]);
      setTimeout(() => dismiss(id), tone === "error" ? 12000 : 6000);
    },
    [dismiss],
  );

  const confirm = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ ...options, resolve })),
    [],
  );

  const settle = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  return (
    <FeedbackContext.Provider value={{ notify, confirm }}>
      {children}
      <AlertDialog open={pending !== null} onOpenChange={(open) => !open && settle(false)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{pending?.title}</AlertDialogTitle>
            {pending?.description ? (
              <AlertDialogDescription render={<div />}>{pending.description}</AlertDialogDescription>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>取消</AlertDialogClose>
            <Button variant={pending?.destructive ? "destructive" : "default"} onClick={() => settle(true)}>
              {pending?.confirmLabel ?? "确认"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2">
        {notices.map((n) => (
          <div
            key={n.id}
            role="status"
            className={cn(
              "pointer-events-auto flex items-start gap-2 rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg/5",
              n.tone === "error" && "border-destructive/40",
            )}
          >
            {n.tone === "success" ? (
              <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-success" />
            ) : n.tone === "error" ? (
              <XCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            ) : (
              <InfoIcon className="mt-0.5 size-4 shrink-0 text-info" />
            )}
            <div className="min-w-0 flex-1">
              <p className="font-medium text-sm">{n.title}</p>
              {n.detail ? (
                <p className="mt-1 whitespace-pre-wrap break-all text-muted-foreground text-xs">{n.detail}</p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="关闭通知"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => dismiss(n.id)}
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </FeedbackContext.Provider>
  );
}
