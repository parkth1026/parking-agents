import type { InstallResult, PromptContent, RemoveResult, Snapshot } from "./types";

const token = document.querySelector<HTMLMetaElement>('meta[name="skill-manager-token"]')?.content ?? "";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "x-session-token": token, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new ApiError(data.error ?? `HTTP ${res.status}`, res.status, data.code);
  return data as T;
}

export const api = {
  state: () => call<Snapshot>("GET", "/api/state"),
  install: (body: { locations: string[]; skills?: string[]; set?: string; dryRun?: boolean }) =>
    call<{ results: InstallResult[] }>("POST", "/api/skills/install", body),
  remove: (body: { location: string; names: string[]; dryRun?: boolean }) =>
    call<RemoveResult>("POST", "/api/skills/remove", body),
  uninstallRepo: (body: { locations: string[]; dryRun?: boolean }) =>
    call<{ results: (InstallResult & { remaining: string[]; backups: string[] })[] }>(
      "POST",
      "/api/skills/uninstall-repo",
      body,
    ),
  readPrompt: (agent: string, file: string) =>
    call<PromptContent>("GET", `/api/prompts?agent=${encodeURIComponent(agent)}&file=${encodeURIComponent(file)}`),
  writePrompt: (body: { agentId: string; fileId: string; content: string; baseSha256: string | null }) =>
    call<PromptContent>("PUT", "/api/prompts", body),
};
