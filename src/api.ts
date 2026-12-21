import type {
  AppState,
  AttachmentInput,
  ConnectionStatus,
  CreateTaskInput,
  DirectoryListing,
  ForkTaskInput,
  GitInitPreview,
  GitPushResult,
  GitStatus,
  GithubStatus,
  InquiryAnswer,
  RetryTaskInput,
  ServerAgent,
  ServerControl,
  ServerControlKind,
  TerminalResizeInput,
  TerminalShellId,
  TerminalShellInfo,
  ServerModel,
  Task,
  TaskDiff,
  TaskFileDiff,
  TelegramTestResult,
  Transcript,
  UpdateSettingsInput,
  UpdateTaskInput,
  WorktreeMode,
} from "../shared/types"

export interface AttachmentCleanupResult {
  filesRemoved: number
  bytesRemoved: number
  dirsRemoved: number
}

export function relayToken(): string {
  if (typeof document === "undefined") return ""
  return (
    document
      .querySelector<HTMLMetaElement>('meta[name="relay-api-token"]')
      ?.content.trim() ?? ""
  )
}

export function relayAuthHeaders(): Record<string, string> {
  const token = relayToken()
  return token ? { "x-relay-token": token } : {}
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...relayAuthHeaders(),
      ...(init?.headers ?? {}),
    },
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? `Request failed (${response.status})`)
  }
  return (await response.json()) as T
}

export const api = {
  state: () => request<AppState>("/api/state"),
  updateSettings: (input: UpdateSettingsInput) =>
    request<AppState>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  resetSettings: () =>
    request<AppState>("/api/settings/reset", { method: "POST" }),
  relayInstructionStatus: () =>
    request<{ present: boolean; file: string }>("/api/project/relay-instructions"),
  acceptRelayInstructions: () =>
    request<{ file: string; created: boolean; committed: boolean; commitError: string | null }>(
      "/api/project/relay-instructions",
      { method: "POST", body: "{}" },
    ),
  cleanupAttachments: () =>
    request<AttachmentCleanupResult>("/api/attachments/cleanup", { method: "POST" }),
  gitStatus: () => request<GitStatus>("/api/git/status"),
  gitInitPreview: () => request<GitInitPreview>("/api/project/git-init"),
  initGitRepo: () =>
    request<{ state: AppState; initialized: boolean }>("/api/project/git-init", {
      method: "POST",
      body: "{}",
    }),
  gitFetch: () => request<GitStatus>("/api/git/fetch", { method: "POST" }),
  gitPush: () => request<GitPushResult>("/api/git/push", { method: "POST" }),
  terminalInput: (data: string) =>
    request<{ ok: boolean }>("/api/terminal/input", {
      method: "POST",
      body: JSON.stringify({ data }),
    }),
  terminalResize: (size: TerminalResizeInput) =>
    request<{ ok: boolean }>("/api/terminal/resize", {
      method: "POST",
      body: JSON.stringify(size),
    }),
  terminalInterrupt: () =>
    request<{ ok: boolean }>("/api/terminal/interrupt", { method: "POST" }),
  terminalRestart: (shellId?: TerminalShellId) =>
    request<{ ok: boolean }>("/api/terminal/restart", {
      method: "POST",
      ...(shellId ? { body: JSON.stringify({ shell: shellId }) } : {}),
    }),
  terminalShells: () =>
    request<{ shells: TerminalShellInfo[]; current: TerminalShellId }>(
      "/api/terminal/shells",
    ),
  health: () => request<ConnectionStatus>("/api/opencode/health"),
  testConnection: (serverUrl: string | null, serverPassword?: string) =>
    request<ConnectionStatus>("/api/opencode/test", {
      method: "POST",
      body: JSON.stringify({ serverUrl, serverPassword }),
    }),
  testTelegram: (input: {
    token?: string
    chatIDs?: string[]
    send?: boolean
  }) =>
    request<TelegramTestResult>("/api/telegram/test", {
      method: "POST",
      body: JSON.stringify({
        ...input,
        token: input.token?.trim() ? input.token.trim() : undefined,
      }),
    }),
  models: () => request<ServerModel[]>("/api/opencode/models"),
  agents: () => request<ServerAgent[]>("/api/opencode/agents"),
  controls: (kind?: ServerControlKind) =>
    request<ServerControl[]>(
      kind ? `/api/opencode/controls?kind=${encodeURIComponent(kind)}` : "/api/opencode/controls",
    ),
  createTask: (input: CreateTaskInput) =>
    request<{ state: AppState; taskID: string }>("/api/tasks", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateTask: (id: string, input: UpdateTaskInput) =>
    request<AppState>(`/api/tasks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteTask: (id: string) =>
    request<AppState>(`/api/tasks/${id}`, { method: "DELETE" }),
  reorder: (ids: string[]) =>
    request<AppState>("/api/tasks/reorder", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  runTask: (id: string) =>
    request<AppState>(`/api/tasks/${id}/run`, { method: "POST" }),
  retryTask: (
    id: string,
    startNow = false,
    worktree: WorktreeMode = "new",
    continueSessions = false,
  ) =>
    request<AppState>(`/api/tasks/${id}/retry`, {
      method: "POST",
      body: JSON.stringify({ startNow, worktree, continueSessions } satisfies RetryTaskInput),
    }),
  followUpTask: (
    id: string,
    sessionID: string,
    text: string,
    quickShot = false,
    attachments?: AttachmentInput[],
    createWorktree = false,
  ) =>
    request<AppState>(`/api/tasks/${id}/follow-up`, {
      method: "POST",
      body: JSON.stringify({ sessionID, text, quickShot, attachments, createWorktree }),
    }),
  forkTask: (id: string, input: ForkTaskInput) =>
    request<{ state: AppState; taskID: string }>(`/api/tasks/${id}/fork`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  landTask: (id: string, action: "approve" | "reject", removeWorktree = false) =>
    request<AppState>(`/api/tasks/${id}/land`, {
      method: "POST",
      body: JSON.stringify({ action, removeWorktree }),
    }),
  revertTask: (id: string) =>
    request<AppState>(`/api/tasks/${id}/revert`, { method: "POST", body: "{}" }),
  githubStatus: () => request<GithubStatus>("/api/github/status"),
  openPullRequest: (id: string) =>
    request<AppState>(`/api/tasks/${id}/pr`, { method: "POST", body: "{}" }),
  refreshPullRequestChecks: (id: string) =>
    request<AppState>(`/api/tasks/${id}/pr/checks`, { method: "POST", body: "{}" }),
  syncPullRequestFeedback: (id: string) =>
    request<{ state: AppState; sent: boolean; message?: string }>(
      `/api/tasks/${id}/pr/sync`,
      { method: "POST", body: "{}" },
    ),
  cancelTask: (id: string) =>
    request<AppState>(`/api/tasks/${id}/cancel`, { method: "POST" }),
  startQueue: () =>
    request<AppState>("/api/runner/start", { method: "POST" }),
  pauseQueue: () =>
    request<AppState>("/api/runner/pause", { method: "POST" }),
  rescan: () =>
    request<AppState>("/api/project/rescan", { method: "POST" }),
  removeProject: (path: string) =>
    request<AppState>(`/api/projects?path=${encodeURIComponent(path)}`, {
      method: "DELETE",
    }),
  listDirectories: (path: string) =>
    request<DirectoryListing>(`/api/fs?path=${encodeURIComponent(path)}`),
  transcript: (sessionID: string) =>
    request<Transcript>(`/api/sessions/${sessionID}/transcript`),
  taskDiff: (taskID: string) => request<TaskDiff>(`/api/tasks/${taskID}/diff`),
  taskFileDiff: (taskID: string, path: string, oldPath?: string | null) =>
    request<TaskFileDiff>(
      `/api/tasks/${taskID}/diff/file?path=${encodeURIComponent(path)}${
        oldPath !== undefined && oldPath !== null
          ? `&oldPath=${encodeURIComponent(oldPath)}`
          : ""
      }`,
    ),
  taskTranscript: async (taskID: string): Promise<Blob> => {
    const response = await fetch(`/api/tasks/${taskID}/transcript.txt`, {
      headers: relayAuthHeaders(),
    })
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null
      throw new Error(body?.error ?? `Request failed (${response.status})`)
    }
    return response.blob()
  },
  replyPermission: (
    requestID: string,
    sessionID: string,
    decision: "once" | "always" | "reject",
  ) =>
    request<AppState>(`/api/permissions/${requestID}/reply`, {
      method: "POST",
      body: JSON.stringify({ sessionID, decision }),
    }),
  replyInquiry: (inquiryID: string, sessionID: string, answer: InquiryAnswer) =>
    request<AppState>(`/api/inquiries/${inquiryID}/reply`, {
      method: "POST",
      body: JSON.stringify({ sessionID, answer }),
    }),
}

export function findTask(state: AppState | null, id: string | null): Task | null {
  if (!state || !id) return null
  return state.tasks.find((task) => task.id === id) ?? null
}
