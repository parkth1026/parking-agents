import type {
  CopyRef,
  ExternalDoctorReport,
  ExternalSourceAddResponse,
  ExternalSourcePreviewResponse,
  ExternalSourceRecord,
  ExternalSourceRemoveResponse,
  ExternalSourceUpdateResponse,
  FileDiff,
  FixIssueResponse,
  ForeignAdoptResponse,
  ForeignInspectResponse,
  ForeignRemoveResponse,
  HistoryRecord,
  InstallMode,
  IssueFixKind,
  PlanResponse,
  PlanVerb,
  PresetApplyResponse,
  PresetDeleteResponse,
  PresetSaveResponse,
  ProfileExportResponse,
  ProfileImportResponse,
  PromptContent,
  RestoreHistoryResponse,
  RevealResponse,
  RevealTarget,
  SkillDocResponse,
  SkillPreset,
  Snapshot,
} from "./types";
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly currentSha256?: string | null,
    readonly doctor?: ExternalDoctorReport,
    readonly zeroWrite?: boolean,
  ) {
    super(message);
  }
}

export const STALE_PREVIEW_NOTICE = "预览已变化，未写入任何内容，请核对最新预览后再确认。";

const PRE_WRITE_INSTALLER_CODES = new Set([
  "installer_lock",
  "corrupt_link_index",
  "recovery_pending",
  "installer_state_invalid",
]);

const INSTALLER_CONFLICT_CODES = new Set([
  ...PRE_WRITE_INSTALLER_CODES,
  "registry_conflict",
  "restore_conflict",
  "presets_conflict",
]);

export function isStalePreviewApiError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 409 && err.code === "preview_changed";
}

export function isInstallerConflictApiError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 409 && Boolean(err.code && INSTALLER_CONFLICT_CODES.has(err.code));
}

export function isDeterministicPreWriteError(err: unknown): err is ApiError {
  if (!(err instanceof ApiError)) return false;
  if (err.zeroWrite === true) return true;
  if (err.status === 400 || err.status === 404) return true;
  if (err.status === 409 && Boolean(err.code && PRE_WRITE_INSTALLER_CODES.has(err.code))) return true;
  return false;
}

export function formatInstallerConflictMessage(err: ApiError): string {
  switch (err.code) {
    case "installer_lock":
      return `安装器正在被其他操作占用（锁冲突），未写入任何内容：${err.message}`;
    case "corrupt_link_index":
      return `共享目录链接索引损坏，已中止写入：${err.message}`;
    case "recovery_pending":
      return `检测到未完成的安装事务待恢复，已中止写入：${err.message}`;
    case "installer_state_invalid":
      return `安装器状态异常，请先核对目录状态：${err.message}`;
    default:
      return err.zeroWrite
        ? `状态冲突，未写入任何内容：${err.message}`
        : `状态冲突：${err.message}`;
  }
}

function getSessionToken(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="skill-manager-token"]')?.content ?? "";
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getSessionToken();
  const res = await fetch(path, {
    method,
    headers: {
      "x-session-token": token,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new ApiError(
      err.error ?? `HTTP ${res.status}`,
      res.status,
      err.code,
      err.currentSha256,
      err.doctor,
      err.zeroWrite === true,
    );
  }
  return (await res.json()) as T;
}

const resolvedIconUrls = new Map<string, string>();
const pendingIconUrls = new Map<string, Promise<string>>();

export function getCachedIconObjectUrl(iconUrl: string | null | undefined): string | null {
  if (!iconUrl) return null;
  return resolvedIconUrls.get(iconUrl) ?? null;
}

export function fetchIconObjectUrl(iconUrl: string): Promise<string> {
  const cached = resolvedIconUrls.get(iconUrl);
  if (cached) return Promise.resolve(cached);
  const pending = pendingIconUrls.get(iconUrl);
  if (pending) return pending;
  const req = fetch(iconUrl, {
    method: "GET",
    headers: { "x-session-token": getSessionToken() },
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const mime = res.headers.get("content-type") || "image/png";
      const bytes = new Uint8Array(await res.arrayBuffer());
      let binary = "";
      for (const b of bytes) binary += String.fromCharCode(b);
      const dataUrl = `data:${mime};base64,${btoa(binary)}`;
      resolvedIconUrls.set(iconUrl, dataUrl);
      pendingIconUrls.delete(iconUrl);
      return dataUrl;
    })
    .catch((err) => {
      pendingIconUrls.delete(iconUrl);
      throw err;
    });
  pendingIconUrls.set(iconUrl, req);
  return req;
}

export const api = {
  state: () => call<Snapshot>("GET", "/api/state"),
  planSkills: (body: {
    verb: PlanVerb;
    agents: string[];
    skills?: string[];
    set?: string;
    installMode?: InstallMode;
    onlyKeys?: string[];
  }) => call<PlanResponse>("POST", "/api/skills/plan", body),
  diff: (body: CopyRef & { path: string }) => call<FileDiff>("POST", "/api/copy/diff", body),
  changeCopy: (body: CopyRef & { action: string; confirm?: string }) =>
    call<{
      action: string;
      backup?: string;
      receiptOnly?: boolean;
      historyEntry?: HistoryRecord | null;
      historyWarning?: string;
    }>("POST", "/api/copy/action", body),
  applySkills: async (body: {
    previews?: PlanResponse["previews"];
    verb: PlanVerb;
    agents: string[];
    skills?: string[];
    set?: string;
    installMode?: InstallMode;
    dryRun?: boolean;
    onlyKeys?: string[];
  }) => {
    if (body.previews) return call<PlanResponse>("POST", "/api/skills/apply", body);
    const { targets, previews } = await api.planSkills(body);
    const removals = targets.flatMap(t => (t.changes ?? []).flatMap(c => c.removed.map(p => [t.display, c.name, p].join("/"))));
    if (removals.length && !window.confirm("将删除以下文件，确认继续？\n" + removals.join("\n"))) throw new Error("已取消，未修改文件");
    return call<PlanResponse>("POST", "/api/skills/apply", { ...body, previews });
  },
  fixIssue: (body: { kind: IssueFixKind; preview?: string; locationId: string; skillName: string }) =>
    call<FixIssueResponse>("POST", "/api/issues/fix", body),
  inspectForeign: (locationId: string, name: string) =>
    call<ForeignInspectResponse>(
      "GET",
      `/api/foreign/inspect?locationId=${encodeURIComponent(locationId)}&name=${encodeURIComponent(name)}`,
    ),
  adoptForeign: (body: { locationId: string; name: string; preview: string }) =>
    call<ForeignAdoptResponse>("POST", "/api/foreign/adopt", body),
  removeForeign: (body: { locationId: string; name: string; preview: string }) =>
    call<ForeignRemoveResponse>("POST", "/api/foreign/remove", body),
  restoreHistory: (historyId: string) =>
    call<RestoreHistoryResponse>("POST", "/api/history/restore", { historyId }),
  readSkillDoc: (name: string) =>
    call<SkillDocResponse>("GET", `/api/skill-doc?name=${encodeURIComponent(name)}`),
  readPrompt: (agent: string, file: string) =>
    call<PromptContent>("GET", `/api/prompts?agent=${encodeURIComponent(agent)}&file=${encodeURIComponent(file)}`),
  writePrompt: (body: { agentId: string; fileId: string; content: string; baseSha256: string | null }) =>
    call<PromptContent>("PUT", "/api/prompts", body),
  revealPath: (body: RevealTarget) => call<RevealResponse>("POST", "/api/fs/reveal", body),
  listSources: () => call<{ ok: boolean; sources: ExternalSourceRecord[] }>("GET", "/api/sources"),
  previewExternalSource: (body: {
    source: string;
    ref?: string;
    skills?: string[];
    agentIds?: string[];
    projectDir?: string;
  }) => call<ExternalSourcePreviewResponse>("POST", "/api/sources/preview", body),
  addExternalSource: (body: {
    source: string;
    ref?: string;
    skills?: string[];
    agentIds?: string[];
    projectDir?: string;
    preview: string;
  }) => call<ExternalSourceAddResponse>("POST", "/api/sources/add", body),
  updateExternalSources: (body: {
    preview?: string;
    sourceId?: string;
    skills?: string[];
    agentIds?: string[];
    projectDir?: string;
    dryRun?: boolean;
  }) => call<ExternalSourceUpdateResponse>("POST", "/api/sources/update", body),
  removeExternalSource: (body: {
    sourceId: string;
    uninstall?: boolean;
    agentIds?: string[];
    projectDir?: string;
    dryRun?: boolean;
    preview?: string;
  }) => call<ExternalSourceRemoveResponse>("POST", "/api/sources/remove", body),
  listPresets: () => call<{ ok: boolean; presets: SkillPreset[] }>("GET", "/api/presets"),
  savePreset: (body: { id: string; title: string; blurb?: string; skills: string[] }) =>
    call<PresetSaveResponse>("POST", "/api/presets/save", body),
  deletePreset: (id: string) => call<PresetDeleteResponse>("POST", "/api/presets/delete", { id }),
  applyPreset: (body: {
    id: string;
    agentIds?: string[];
    projectDir?: string;
    sync?: boolean;
    fillMissing?: boolean;
    installMode?: InstallMode;
    dryRun?: boolean;
    preview?: string;
  }) => call<PresetApplyResponse>("POST", "/api/presets/apply", body),
  exportProfile: (body?: {
    skills?: string[];
    presetIds?: string[];
    includeCustomPresets?: boolean;
    includePrivate?: boolean;
  }) => call<ProfileExportResponse>("POST", "/api/profile/export", body ?? {}),
  importProfile: (body: {
    profile: unknown;
    agentIds?: string[];
    projectDir?: string;
    installMode?: InstallMode;
    dryRun?: boolean;
    strict?: boolean;
    preview?: string;
  }) => call<ProfileImportResponse>("POST", "/api/profile/import", body),
};
