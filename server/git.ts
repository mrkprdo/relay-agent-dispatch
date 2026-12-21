import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { open, readdir, readFile, realpath, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import type {
  GitChange,
  GitStatus,
  TaskDiff,
  TaskDiffFile,
  TaskDiffFileStatus,
  TaskFileDiff,
  TaskWorktree,
  WorktreeMode,
} from "../shared/types"

interface GitResult {
  stdout: string
  stderr: string
}

interface GitFailure extends Error {
  stdout?: string
  stderr?: string
  code?: number | string
}

function git(
  cwd: string,
  args: string[],
  timeoutMs?: number,
): Promise<GitResult> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        windowsHide: true,
        maxBuffer: 20 * 1024 * 1024,
        timeout: timeoutMs,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GCM_INTERACTIVE: "never",
        },
      },
      (error, stdout, stderr) => {
        if (error) {
          const failure = error as GitFailure
          failure.stdout = stdout
          failure.stderr = stderr
          reject(failure)
          return
        }
        resolvePromise({ stdout, stderr })
      },
    )
  })
}

async function tryGit(cwd: string, args: string[]): Promise<GitResult | null> {
  try {
    return await git(cwd, args)
  } catch {
    return null
  }
}

export interface RepoInfo {
  root: string
  relative: string
  branch: string
}

export interface RepoIdentity {
  root: string
  relative: string
  remoteUrl: string | null
  rootCommit: string | null
}

async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    return resolve(path)
  }
}

export async function repoIdentity(path: string): Promise<RepoIdentity | null> {
  try {
    const projectPath = await canonicalPath(path)
    const rootResult = await tryGit(projectPath, ["rev-parse", "--show-toplevel"])
    const toplevel = rootResult?.stdout.trim()
    if (!toplevel) return null
    const root = await canonicalPath(toplevel)
    if (!root) return null
    const rel = relative(root, projectPath)
    const branchResult = await tryGit(projectPath, [
      "rev-parse",
      "--abbrev-ref",
      "HEAD",
    ])
    const branch = branchResult?.stdout.trim() || "HEAD"
    const [remote, roots] = await Promise.all([
      remoteForBranch(root, branch),
      tryGit(projectPath, ["rev-list", "--max-parents=0", "HEAD"]),
    ])
    const rootCommit =
      roots?.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean) ?? null
    return {
      root,
      relative: rel === "" ? "" : rel,
      remoteUrl: remote ? redactRemoteUrl(remote.url) : null,
      rootCommit,
    }
  } catch {
    return null
  }
}

export async function inspectRepo(path: string): Promise<RepoInfo | null> {
  try {
    const projectPath = await canonicalPath(path)
    const rootResult = await git(projectPath, ["rev-parse", "--show-toplevel"])
    const root = await canonicalPath(rootResult.stdout.trim())
    const branchResult = await git(projectPath, ["rev-parse", "--abbrev-ref", "HEAD"])
    const branch = branchResult.stdout.trim()
    if (!root || !branch || branch === "HEAD") return null
    const rel = relative(root, projectPath)
    return { root, relative: rel === "" ? "" : rel, branch }
  } catch {
    return null
  }
}

export const GIT_NOT_INSTALLED_MESSAGE = "Git is not installed or not on PATH"

export async function isGitAvailable(): Promise<boolean> {
  try {
    await git(resolve("."), ["--version"])
    return true
  } catch (error) {
    return (error as GitFailure).code !== "ENOENT"
  }
}

export interface EnsureRepoResult {
  repo: RepoInfo
  initialized: boolean
}

async function hasStagedChanges(root: string): Promise<boolean> {
  try {
    await git(root, ["diff", "--cached", "--quiet"])
    return false
  } catch (error) {
    return (error as GitFailure).code === 1
  }
}

async function commitInitial(root: string): Promise<void> {
  const [name, email] = await Promise.all([
    tryGit(root, ["config", "--get", "user.name"]),
    tryGit(root, ["config", "--get", "user.email"]),
  ])
  const identity =
    name?.stdout.trim() && email?.stdout.trim()
      ? []
      : ["-c", "user.name=Relay", "-c", "user.email=relay@localhost"]
  const staged = await hasStagedChanges(root)
  await git(root, [
    ...identity,
    "commit",
    "-q",
    ...(staged ? [] : ["--allow-empty"]),
    "-m",
    "Initial commit",
  ])
}

async function bootstrapRepo(
  root: string,
  projectPath: string,
): Promise<EnsureRepoResult> {
  await git(root, ["add", "-A"])
  await commitInitial(root)
  const repo = await inspectRepo(projectPath)
  if (!repo) throw new Error(`Could not open the git repository at ${root}`)
  return { repo, initialized: true }
}

async function ensureRepoForPath(projectPath: string): Promise<EnsureRepoResult> {
  const info = await stat(projectPath).catch(() => null)
  if (!info) {
    throw new Error(
      `Project folder not found: ${projectPath}. It may have been renamed, moved, or deleted.`,
    )
  }
  if (!info.isDirectory()) throw new Error(`Not a directory: ${projectPath}`)
  if (!(await isGitAvailable())) throw new Error(GIT_NOT_INSTALLED_MESSAGE)

  const bare = await tryGit(projectPath, ["rev-parse", "--is-bare-repository"])
  if (bare?.stdout.trim() === "true") {
    throw new Error(
      `The project folder is a bare git repository, so Relay cannot run a job worktree there: ${projectPath}`,
    )
  }

  const toplevel = await tryGit(projectPath, ["rev-parse", "--show-toplevel"])
  const rootText = toplevel?.stdout.trim()
  if (rootText) {
    const root = await canonicalPath(rootText)
    const head = await tryGit(projectPath, ["rev-parse", "-q", "--verify", "HEAD"])
    if (head?.stdout.trim()) {
      const repo = await inspectRepo(projectPath)
      if (!repo) {
        throw new Error(
          "The project checkout is in a detached HEAD state. Check out a branch before starting a job.",
        )
      }
      return { repo, initialized: false }
    }
    await git(projectPath, ["symbolic-ref", "HEAD", "refs/heads/main"])
    return bootstrapRepo(root, projectPath)
  }

  await git(projectPath, ["init", "-q", "-b", "main"])
  return bootstrapRepo(projectPath, projectPath)
}

const ensureRepoInFlight = new Map<string, Promise<EnsureRepoResult>>()

export interface GitInitPreview {
  needed: boolean
  files: string[]
  totalFiles: number
  truncated: boolean
  existingRepo: boolean
  branch: string | null
}

const IGNORED_INIT_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".nuxt",
  "dist",
  "build",
  "out",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
])

async function listProjectFiles(root: string, cap = 500): Promise<{
  files: string[]
  totalFiles: number
  truncated: boolean
}> {
  const files: string[] = []
  let totalFiles = 0
  const walk = async (dir: string, prefix: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_INIT_DIRS.has(entry.name)) continue
        await walk(join(dir, entry.name), prefix ? `${prefix}/${entry.name}` : entry.name)
        continue
      }
      if (!entry.isFile()) continue
      totalFiles += 1
      if (files.length < cap) {
        files.push(prefix ? `${prefix}/${entry.name}` : entry.name)
      }
    }
  }
  await walk(root, "")
  return { files, totalFiles, truncated: totalFiles > files.length }
}

export async function previewRepoInit(path: string): Promise<GitInitPreview> {
  const info = await stat(path).catch(() => null)
  if (!info) {
    throw new Error(
      `Project folder not found: ${path}. It may have been renamed, moved, or deleted.`,
    )
  }
  if (!info.isDirectory()) throw new Error(`Not a directory: ${path}`)
  if (!(await isGitAvailable())) throw new Error(GIT_NOT_INSTALLED_MESSAGE)
  const projectPath = await canonicalPath(path)
  const bare = await tryGit(projectPath, ["rev-parse", "--is-bare-repository"])
  if (bare?.stdout.trim() === "true") {
    throw new Error(
      `The project folder is a bare git repository, so Relay cannot run a job worktree there: ${path}`,
    )
  }
  const toplevel = await tryGit(projectPath, ["rev-parse", "--show-toplevel"])
  const rootText = toplevel?.stdout.trim()
  if (rootText) {
    const root = await canonicalPath(rootText)
    const head = await tryGit(projectPath, ["rev-parse", "-q", "--verify", "HEAD"])
    const repo = await inspectRepo(projectPath)
    if (head?.stdout.trim() && repo) {
      return {
        needed: false,
        files: [],
        totalFiles: 0,
        truncated: false,
        existingRepo: true,
        branch: repo.branch,
      }
    }
    const listed = await listProjectFiles(root)
    return {
      needed: true,
      files: listed.files,
      totalFiles: listed.totalFiles,
      truncated: listed.truncated,
      existingRepo: true,
      branch: null,
    }
  }
  const listed = await listProjectFiles(projectPath)
  return {
    needed: true,
    files: listed.files,
    totalFiles: listed.totalFiles,
    truncated: listed.truncated,
    existingRepo: false,
    branch: null,
  }
}

export async function ensureRepo(path: string): Promise<EnsureRepoResult> {
  const projectPath = await canonicalPath(path)
  const key = process.platform === "win32" ? projectPath.toLowerCase() : projectPath
  const existing = ensureRepoInFlight.get(key)
  if (existing) return existing
  const pending = ensureRepoForPath(projectPath).finally(() => {
    ensureRepoInFlight.delete(key)
  })
  ensureRepoInFlight.set(key, pending)
  return pending
}

const WORKTREE_BASE = join(tmpdir(), "relay-worktrees")

export class WorktreeBusyError extends Error {
  constructor(
    readonly path: string,
    options?: { cause?: unknown },
  ) {
    super(`Worktree is still in use by another process: ${path}`, options)
    this.name = "WorktreeBusyError"
  }
}

export class DiffUnavailableError extends Error {
  constructor(
    message = "Diff unavailable for this job",
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = "DiffUnavailableError"
  }
}

export class DiffFileNotFoundError extends Error {
  constructor(
    message = "File is not part of this job's diff",
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = "DiffFileNotFoundError"
  }
}

async function headCommitAt(cwd: string): Promise<string | null> {
  const result = await tryGit(cwd, ["rev-parse", "HEAD"])
  return result?.stdout.trim() || null
}

export async function currentHeadCommit(cwd: string): Promise<string | null> {
  return headCommitAt(cwd)
}

async function resolveCommit(cwd: string, ref: string): Promise<string | null> {
  const result = await tryGit(cwd, ["rev-parse", "--verify", `${ref}^{commit}`])
  return result?.stdout.trim() || null
}

export async function worktreeHeadCommit(
  worktree: TaskWorktree,
): Promise<string | null> {
  if (existsSync(worktree.path)) {
    const fromPath = await headCommitAt(worktree.path)
    if (fromPath) return fromPath
  }
  const fromBranch = await resolveCommit(
    worktree.repoRoot,
    `refs/heads/${worktree.branch}`,
  )
  if (fromBranch) return fromBranch
  return worktree.headCommit || null
}

function isManagedWorktree(path: string): boolean {
  const rel = relative(WORKTREE_BASE, resolve(path))
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel)
}

function isLockError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === "EBUSY" || code === "EPERM" || code === "EACCES"
}

function stopProcessesUsing(path: string): Promise<void> {
  if (process.platform !== "win32") return Promise.resolve()
  return canonicalPath(path).then((canonical) => {
    const roots = new Set([resolve(path), canonical])
    const conditions = [...roots].map((root) => {
      const escaped = root.replace(/'/g, "''")
      return `(($_.ExecutablePath -and ($_.ExecutablePath.Equals('${escaped}', [System.StringComparison]::OrdinalIgnoreCase) -or $_.ExecutablePath.StartsWith('${escaped}\\', [System.StringComparison]::OrdinalIgnoreCase))) -or ($_.CommandLine -and $_.CommandLine.IndexOf('${escaped}', [System.StringComparison]::OrdinalIgnoreCase) -ge 0))`
    })
    const script = `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.ProcessId -ne ${process.pid} -and (${conditions.join(" -or ")}) } | ForEach-Object { taskkill.exe /PID $_.ProcessId /T /F | Out-Null }`
    return new Promise<void>((resolvePromise) => {
      execFile(
        "powershell.exe",
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
        { windowsHide: true, timeout: 15_000 },
        () => resolvePromise(),
      )
    })
  })
}

async function removeTree(path: string): Promise<void> {
  try {
    await rm(path, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 })
    return
  } catch (error) {
    if (!isLockError(error)) throw error
  }
  await stopProcessesUsing(path)
  try {
    await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch (error) {
    if (isLockError(error)) {
      throw new WorktreeBusyError(path, { cause: error })
    }
    throw error
  }
}

function worktreeRoot(repoRoot: string, taskID: string): string {
  const digest = createHash("sha1")
    .update(process.platform === "win32" ? repoRoot.toLowerCase() : repoRoot)
    .digest("hex")
    .slice(0, 12)
  return join(WORKTREE_BASE, digest, taskID)
}

interface RegisteredWorktree {
  path: string
  branch: string
}

async function registeredWorktrees(repoRoot: string): Promise<RegisteredWorktree[]> {
  const listing = await tryGit(repoRoot, ["worktree", "list", "--porcelain"])
  if (!listing) return []
  const entries: RegisteredWorktree[] = []
  for (const block of listing.stdout.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/)
    const pathLine = lines.find((line) => line.startsWith("worktree "))
    const branchLine = lines.find((line) => line.startsWith("branch "))
    if (!pathLine || !branchLine) continue
    entries.push({
      path: pathLine.slice(9).trim(),
      branch: branchLine.slice(7).trim(),
    })
  }
  return entries
}

async function removeRegisteredWorktree(repoRoot: string, branch: string): Promise<void> {
  const ref = branch.startsWith("refs/heads/") ? branch : `refs/heads/${branch}`
  for (const entry of await registeredWorktrees(repoRoot)) {
    if (entry.branch !== ref) continue
    await tryGit(repoRoot, ["worktree", "remove", "--force", entry.path])
  }
}

function worktreeRecord(
  repo: RepoInfo,
  path: string,
  branch: string,
  warning: string | null = null,
): TaskWorktree {
  const workspace = repo.relative ? join(path, repo.relative) : path
  return {
    repoRoot: repo.root,
    path,
    workspace,
    branch,
    baseBranch: repo.branch,
    status: "active",
    error: null,
    warning,
    baseCommit: null,
    headCommit: null,
    diffFiles: null,
    diffAdditions: null,
    diffDeletions: null,
  }
}

async function alternateWorktree(
  repoRoot: string,
  taskID: string,
  reuseBranch: boolean,
): Promise<{ path: string; branch: string }> {
  for (let index = 2; index < 100; index += 1) {
    const branch = reuseBranch ? `relay/${taskID}` : `relay/${taskID}-${index}`
    const path = `${worktreeRoot(repoRoot, taskID)}-${index}`
    if (existsSync(path)) continue
    if (!reuseBranch) {
      const existing = await tryGit(repoRoot, [
        "rev-parse",
        "--verify",
        `refs/heads/${branch}`,
      ])
      if (existing) continue
    }
    return { path, branch }
  }
  throw new Error(`Could not find a free worktree path for ${taskID}`)
}

async function createFreshWorktree(
  repo: RepoInfo,
  path: string,
  branch: string,
): Promise<TaskWorktree> {
  await removeRegisteredWorktree(repo.root, branch)
  await removeTree(path)
  await tryGit(repo.root, ["worktree", "prune"])
  await tryGit(repo.root, ["branch", "-D", branch])
  await git(repo.root, ["worktree", "add", "-b", branch, path, "HEAD"])
  return worktreeRecord(repo, path, branch)
}

async function continueWorktree(repo: RepoInfo, taskID: string): Promise<TaskWorktree> {
  const path = worktreeRoot(repo.root, taskID)
  const branch = `relay/${taskID}`
  const registered = (await registeredWorktrees(repo.root)).find(
    (entry) => entry.branch === `refs/heads/${branch}`,
  )
  if (registered) {
    const target = existsSync(path) ? path : registered.path
    if (existsSync(target)) {
      return worktreeRecord(
        repo,
        target,
        branch,
        `Continuing in the existing worktree at ${target}. Another process may still have files open there.`,
      )
    }
  }
  if (existsSync(path)) {
    const inside = await tryGit(path, ["rev-parse", "--is-inside-work-tree"])
    const current = await tryGit(path, ["rev-parse", "--abbrev-ref", "HEAD"])
    if (inside?.stdout.trim() === "true" && current?.stdout.trim() === branch) {
      return worktreeRecord(
        repo,
        path,
        branch,
        `Continuing in the existing worktree at ${path}. Another process may still have files open there.`,
      )
    }
  }
  const existingBranch = await tryGit(repo.root, [
    "rev-parse",
    "--verify",
    `refs/heads/${branch}`,
  ])
  if (existingBranch) {
    const merged = await tryGit(repo.root, [
      "merge-base",
      "--is-ancestor",
      branch,
      repo.branch,
    ])
    if (merged) return createWorktree(repo, taskID, "new")
    await removeRegisteredWorktree(repo.root, branch)
    await tryGit(repo.root, ["worktree", "prune"])
    const alternate = await alternateWorktree(repo.root, taskID, true)
    const target = existsSync(path) ? alternate.path : path
    await git(repo.root, ["worktree", "add", target, branch])
    return worktreeRecord(
      repo,
      target,
      branch,
      `The existing worktree at ${path} could not be reopened, so Relay restored ${branch} at ${target} to continue the previous work.`,
    )
  }
  return createWorktree(repo, taskID, "new")
}

function cleanOldWorktree(path: string): string {
  return `The previous worktree at ${path} is still in use by another process, so Relay started a new worktree instead. Close any process using the old folder to clean it up.`
}

export async function createWorktree(
  repo: RepoInfo,
  taskID: string,
  mode: WorktreeMode = "new",
): Promise<TaskWorktree> {
  if (mode === "continue") {
    const record = await continueWorktree(repo, taskID)
    record.baseCommit = null
    return record
  }
  const path = worktreeRoot(repo.root, taskID)
  const branch = `relay/${taskID}`
  let record: TaskWorktree
  try {
    record = await createFreshWorktree(repo, path, branch)
  } catch (error) {
    if (!(error instanceof WorktreeBusyError)) throw error
    const alternate = await alternateWorktree(repo.root, taskID, false)
    await git(repo.root, [
      "worktree",
      "add",
      "-b",
      alternate.branch,
      alternate.path,
      "HEAD",
    ])
    record = worktreeRecord(
      repo,
      alternate.path,
      alternate.branch,
      cleanOldWorktree(path),
    )
  }
  record.baseCommit = await headCommitAt(record.path)
  return record
}

export async function ensureWorktree(worktree: TaskWorktree): Promise<void> {
  if (!isManagedWorktree(worktree.path)) {
    throw new Error(`Refusing to use unmanaged worktree path: ${worktree.path}`)
  }
  if (existsSync(worktree.path)) return
  const existing = await tryGit(worktree.repoRoot, ["rev-parse", "--verify", worktree.branch])
  if (!existing) throw new Error(`Worktree branch is missing: ${worktree.branch}`)
  await removeRegisteredWorktree(worktree.repoRoot, worktree.branch)
  await tryGit(worktree.repoRoot, ["worktree", "prune"])
  await git(worktree.repoRoot, ["worktree", "add", worktree.path, worktree.branch])
}

export async function commitWorktree(
  worktree: TaskWorktree,
  message: string,
): Promise<boolean> {
  if (!existsSync(worktree.path)) return false
  await git(worktree.path, ["add", "-A"])
  const status = await git(worktree.path, ["status", "--porcelain"])
  if (!status.stdout.trim()) return false
  await git(worktree.path, ["commit", "-m", message])
  return true
}

export async function commitInstructionFile(
  repoRoot: string,
  fileName: string,
  message: string,
): Promise<boolean> {
  await git(repoRoot, ["add", "--", fileName])
  const staged = await git(repoRoot, ["diff", "--cached", "--name-only"])
  if (!staged.stdout.trim()) return false
  await git(repoRoot, ["commit", "-m", message])
  return true
}

export interface BaseMergeConflict {
  worktree: TaskWorktree
  baseBranch: string
  baseAheadBy: number
  baseCommit: string | null
  conflictFiles: string[]
}

export interface MergeOptions {
  resolveBaseConflict?: (conflict: BaseMergeConflict) => Promise<boolean>
}

export interface MergeResult {
  merged: boolean
  conflictFiles: string[]
  stashedLocalChanges: boolean
  localChangeConflicts: string[]
  localChangeError: string | null
  baseAheadBy: number
  baseCommit: string | null
  resolutionError: string | null
}

interface StashRestore {
  conflicts: string[]
  error: string | null
}

async function stashLocalChanges(repoRoot: string, message: string): Promise<boolean> {
  const status = await git(repoRoot, ["status", "--porcelain"])
  if (!status.stdout.trim()) return false
  await git(repoRoot, [
    "stash",
    "push",
    "--include-untracked",
    "-m",
    `relay-autostash: ${message}`,
  ])
  return true
}

async function restoreLocalChanges(repoRoot: string): Promise<StashRestore> {
  try {
    await git(repoRoot, ["stash", "pop"])
    return { conflicts: [], error: null }
  } catch (error) {
    const conflicts = await unmergedFiles(repoRoot)
    const detail = (error as GitFailure).stderr?.trim()
    return {
      conflicts,
      error: conflicts.length > 0 ? null : detail || "Could not restore local changes",
    }
  }
}

const mergeQueues = new Map<string, Promise<unknown>>()

function serializeMerge<T>(repoRoot: string, work: () => Promise<T>): Promise<T> {
  const key = process.platform === "win32" ? repoRoot.toLowerCase() : repoRoot
  const previous = mergeQueues.get(key) ?? Promise.resolve()
  const result = previous.then(work, work)
  mergeQueues.set(
    key,
    result.then(
      () => undefined,
      () => undefined,
    ),
  )
  return result
}

export async function unmergedFiles(repoRoot: string): Promise<string[]> {
  const result = await tryGit(repoRoot, ["diff", "--name-only", "--diff-filter=U"])
  return (result?.stdout ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

export async function mergeWorktree(
  worktree: TaskWorktree,
  message: string,
  options: MergeOptions = {},
): Promise<MergeResult> {
  return serializeMerge(worktree.repoRoot, async () => {
    const current = await tryGit(worktree.repoRoot, [
      "rev-parse",
      "--abbrev-ref",
      "HEAD",
    ])
    const currentBranch = current?.stdout.trim()
    if (currentBranch !== worktree.baseBranch) {
      throw new Error(
        `The project checkout is on ${currentBranch || "an unknown branch"}, not ${worktree.baseBranch}`,
      )
    }
    const baseCommit = await headCommitAt(worktree.repoRoot)
    const aheadResult = await tryGit(worktree.repoRoot, [
      "rev-list",
      "--count",
      `${worktree.branch}..${worktree.baseBranch}`,
    ])
    const parsedAhead = Number(aheadResult?.stdout.trim() ?? "")
    const baseAheadBy = Number.isFinite(parsedAhead) ? parsedAhead : 0
    let worktreeClean = false
    if (existsSync(worktree.path)) {
      const status = await tryGit(worktree.path, ["status", "--porcelain"])
      worktreeClean = Boolean(status && !status.stdout.trim())
    }
    if (baseAheadBy > 0 && worktreeClean) {
      try {
        await git(worktree.path, [
          "merge",
          "--no-ff",
          worktree.baseBranch,
          "-m",
          `Merge ${worktree.baseBranch} into ${worktree.branch}`,
        ])
      } catch (error) {
        const conflictFiles = await unmergedFiles(worktree.path)
        const mergeHead = await tryGit(worktree.path, [
          "rev-parse",
          "-q",
          "--verify",
          "MERGE_HEAD",
        ])
        if (
          conflictFiles.length > 0 &&
          mergeHead?.stdout.trim() &&
          options.resolveBaseConflict
        ) {
          let resolutionError: string | null = null
          let resolved = false
          try {
            resolved = await options.resolveBaseConflict({
              worktree,
              baseBranch: worktree.baseBranch,
              baseAheadBy,
              baseCommit,
              conflictFiles,
            })
          } catch (failure) {
            resolutionError =
              failure instanceof Error && failure.message
                ? failure.message
                : "Conflict resolution failed"
          }
          if (resolved && !resolutionError) {
            const unresolved: string[] = []
            for (const file of conflictFiles) {
              try {
                const content = await readFile(join(worktree.path, file), "utf8")
                if (/^(?:<{7}|={7}|>{7})(?:\s|$)/m.test(content)) unresolved.push(file)
              } catch {
                unresolved.push(file)
              }
            }
            if (unresolved.length > 0) {
              resolutionError = `Conflicts remain in ${unresolved.join(", ")}`
              resolved = false
            }
          }
          if (resolved && !resolutionError) {
            try {
              await git(worktree.path, ["add", "-A"])
              const pendingMerge = await tryGit(worktree.path, [
                "rev-parse",
                "-q",
                "--verify",
                "MERGE_HEAD",
              ])
              if (pendingMerge?.stdout.trim()) {
                await git(worktree.path, ["commit", "--no-edit"])
              }
            } catch (commitError) {
              resolutionError =
                failureDetail(commitError) || "Could not commit the resolved merge"
              resolved = false
            }
          }
          if (!resolved || resolutionError) {
            await tryGit(worktree.path, ["merge", "--abort"])
            return {
              merged: false,
              conflictFiles,
              stashedLocalChanges: false,
              localChangeConflicts: [],
              localChangeError: null,
              baseAheadBy,
              baseCommit,
              resolutionError: resolutionError ?? "Conflict resolution did not finish",
            }
          }
        } else {
          await tryGit(worktree.path, ["merge", "--abort"])
          if (conflictFiles.length === 0 && !mergeHead?.stdout.trim()) {
            const detail = (error as GitFailure).stderr?.trim()
            throw new Error(
              detail ||
                `Git merge of ${worktree.baseBranch} into ${worktree.branch} failed without leaving conflicts`,
            )
          }
          return {
            merged: false,
            conflictFiles,
            stashedLocalChanges: false,
            localChangeConflicts: [],
            localChangeError: null,
            baseAheadBy,
            baseCommit,
            resolutionError: null,
          }
        }
      }
    }
    const stashedLocalChanges = await stashLocalChanges(
      worktree.repoRoot,
      message,
    )
    let restored: StashRestore = { conflicts: [], error: null }
    try {
      await git(worktree.repoRoot, [
        "merge",
        "--no-ff",
        worktree.branch,
        "-m",
        message,
      ])
    } catch (error) {
      const conflictFiles = await unmergedFiles(worktree.repoRoot)
      const mergeHead = await tryGit(worktree.repoRoot, [
        "rev-parse",
        "-q",
        "--verify",
        "MERGE_HEAD",
      ])
      await tryGit(worktree.repoRoot, ["merge", "--abort"])
      if (existsSync(worktree.path)) {
        await tryGit(worktree.path, ["merge", "--abort"])
      }
      if (stashedLocalChanges) restored = await restoreLocalChanges(worktree.repoRoot)
      if (conflictFiles.length === 0 && !mergeHead?.stdout.trim()) {
        const detail = (error as GitFailure).stderr?.trim()
        throw new Error(
          [detail || "Git merge failed without leaving conflicts", restored.error]
            .filter(Boolean)
            .join(". "),
        )
      }
      return {
        merged: false,
        conflictFiles,
        stashedLocalChanges,
        localChangeConflicts: restored.conflicts,
        localChangeError: restored.error,
        baseAheadBy,
        baseCommit,
        resolutionError: null,
      }
    }
    if (stashedLocalChanges) restored = await restoreLocalChanges(worktree.repoRoot)
    return {
      merged: true,
      conflictFiles: [],
      stashedLocalChanges,
      localChangeConflicts: restored.conflicts,
      localChangeError: restored.error,
      baseAheadBy,
      baseCommit,
      resolutionError: null,
    }
  })
}

export interface RevertResult {
  revertedCommit: string
  message: string
}

export async function revertMergeCommit(worktree: TaskWorktree): Promise<RevertResult> {
  return serializeMerge(worktree.repoRoot, async () => {
    const current = await tryGit(worktree.repoRoot, [
      "rev-parse",
      "--abbrev-ref",
      "HEAD",
    ])
    const currentBranch = current?.stdout.trim()
    if (currentBranch !== worktree.baseBranch) {
      throw new Error(
        `The project checkout is on ${currentBranch || "an unknown branch"}, not ${worktree.baseBranch}`,
      )
    }
    const status = await git(worktree.repoRoot, ["status", "--porcelain"])
    if (status.stdout.trim()) {
      throw new Error(
        "The project checkout has uncommitted changes. Commit or stash them before reverting a merged job.",
      )
    }
    const mergeCommit = worktree.mergedCommit
    if (!mergeCommit) {
      throw new Error("This job has no stored merge commit to revert.")
    }
    const resolved = await resolveCommit(worktree.repoRoot, mergeCommit)
    if (!resolved) {
      throw new Error(`The stored merge commit ${mergeCommit} is no longer available.`)
    }
    const check = await tryGit(worktree.repoRoot, ["cat-file", "-p", resolved])
    const parentCount = (check?.stdout.match(/^parent /gm) ?? []).length
    if (parentCount < 2) {
      throw new Error("The stored merge commit is not a merge commit and cannot be reverted with -m 1.")
    }
    try {
      await git(worktree.repoRoot, ["revert", "-m", "1", "--no-edit", resolved])
    } catch (error) {
      const conflicts = await unmergedFiles(worktree.repoRoot)
      await tryGit(worktree.repoRoot, ["revert", "--abort"])
      const detail = (error as GitFailure).stderr?.trim()
      if (conflicts.length > 0) {
        throw new Error(
          `Revert conflicts in ${conflicts.join(", ")}. Resolve them manually or revert after reconciling the branch.`,
        )
      }
      throw new Error(detail || "Git could not revert the merge commit")
    }
    const revertedCommit = await headCommitAt(worktree.repoRoot)
    if (!revertedCommit) throw new Error("Revert finished without a new HEAD commit")
    return {
      revertedCommit,
      message: `Reverted merge commit ${resolved.slice(0, 8)} in ${worktree.baseBranch}`,
    }
  })
}

export async function abortMerge(repoRoot: string): Promise<void> {
  await tryGit(repoRoot, ["merge", "--abort"])
}

export async function isMerged(worktree: TaskWorktree): Promise<boolean> {
  const result = await tryGit(worktree.repoRoot, [
    "merge-base",
    "--is-ancestor",
    worktree.branch,
    worktree.baseBranch,
  ])
  return Boolean(result)
}

const HASH_ALGORITHM_FAILURE = /hash algorithm|mismatched algorithm|object[- ]format/i

function failureDetail(error: unknown): string | null {
  const failure = error as GitFailure
  return failure.stderr?.trim() || failure.stdout?.trim() || null
}

async function hashAlgorithmError(
  repoRoot: string,
  detail: string | null,
): Promise<Error | null> {
  if (!detail || !HASH_ALGORITHM_FAILURE.test(detail)) return null
  const local = await objectFormat(repoRoot)
  const message =
    local === "sha256"
      ? "This repository uses the SHA-256 object format, but the remote does not accept it. Convert the repository to SHA-1 or use a remote that supports SHA-256."
      : "This repository uses the SHA-1 object format, but the remote expects SHA-256. Use a remote that supports SHA-1."
  return new Error(`${message}: ${detail}`)
}

async function objectFormat(repoRoot: string): Promise<string> {
  const shown = await tryGit(repoRoot, ["rev-parse", "--show-object-format"])
  const format = shown?.stdout.trim().toLowerCase()
  if (format) return format
  const configured = await tryGit(repoRoot, [
    "config",
    "--get",
    "extensions.objectformat",
  ])
  return configured?.stdout.trim().toLowerCase() || "sha1"
}

const REMOTE_HASH_TTL_MS = 5 * 60_000
const REMOTE_HASH_PROBE_TIMEOUT_MS = 15_000

interface RemoteHashProbe {
  compatible: boolean | null
  checkedAt: number
}

const remoteHashProbes = new Map<string, RemoteHashProbe>()
const remoteHashProbesInFlight = new Map<string, Promise<boolean | null>>()

async function probeRemoteHash(
  repoRoot: string,
  remote: RemoteRef,
): Promise<boolean | null> {
  const cached = remoteHashProbes.get(remote.url)
  if (cached && Date.now() - cached.checkedAt < REMOTE_HASH_TTL_MS) {
    return cached.compatible
  }
  const pending = remoteHashProbesInFlight.get(remote.url)
  if (pending) return pending
  const probe = (async (): Promise<boolean | null> => {
    try {
      await git(
        repoRoot,
        [
          "fetch",
          "--dry-run",
          "--no-tags",
          remote.name,
          `+refs/heads/*:refs/remotes/relay-probe/${remote.name}/*`,
        ],
        REMOTE_HASH_PROBE_TIMEOUT_MS,
      )
      return true
    } catch (error) {
      const detail = failureDetail(error)
      return detail && HASH_ALGORITHM_FAILURE.test(detail) ? false : null
    }
  })()
  remoteHashProbesInFlight.set(remote.url, probe)
  try {
    const compatible = await probe
    remoteHashProbes.set(remote.url, { compatible, checkedAt: Date.now() })
    return compatible
  } finally {
    remoteHashProbesInFlight.delete(remote.url)
  }
}

async function upstreamName(repoRoot: string): Promise<string | null> {
  const result = await tryGit(repoRoot, [
    "rev-parse",
    "--abbrev-ref",
    "--symbolic-full-name",
    "@{u}",
  ])
  return result?.stdout.trim() || null
}

export interface BaseBranchGap {
  upstream: string
  ahead: number
}

export async function baseBranchGap(
  worktree: TaskWorktree,
): Promise<BaseBranchGap | null> {
  const upstream = await upstreamName(worktree.repoRoot)
  if (!upstream) return null
  const count = await tryGit(worktree.repoRoot, [
    "rev-list",
    "--count",
    "@{u}..HEAD",
  ])
  const ahead = Number(count?.stdout.trim() ?? "")
  return { upstream, ahead: Number.isFinite(ahead) ? ahead : 0 }
}

interface StatusRepo {
  root: string
  branch: string
}

async function statusRepo(path: string): Promise<StatusRepo | null> {
  const projectPath = await canonicalPath(path)
  const rootResult = await tryGit(projectPath, ["rev-parse", "--show-toplevel"])
  const root = rootResult?.stdout.trim()
  if (!root) return null
  const branchResult = await tryGit(projectPath, ["rev-parse", "--abbrev-ref", "HEAD"])
  return {
    root: await canonicalPath(root),
    branch: branchResult?.stdout.trim() || "HEAD",
  }
}

function parseChanges(text: string): { changes: GitChange[]; count: number } {
  const changes: GitChange[] = []
  let count = 0
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    count += 1
    if (changes.length >= 200) continue
    const status = line.slice(0, 2).trim() || "?"
    const raw = line.slice(3)
    const path = raw.includes(" -> ") ? raw.slice(raw.lastIndexOf(" -> ") + 4) : raw
    changes.push({ status, path })
  }
  return { changes, count }
}

interface RemoteRef {
  name: string
  url: string
}

async function remoteForBranch(
  repoRoot: string,
  branch: string,
): Promise<RemoteRef | null> {
  const configured = await tryGit(repoRoot, [
    "config",
    "--get",
    `branch.${branch}.remote`,
  ])
  let name = configured?.stdout.trim()
  if (!name || name === ".") {
    const names = await tryGit(repoRoot, ["remote"])
    name = names?.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean)
  }
  if (!name) return null
  const url = await tryGit(repoRoot, ["remote", "get-url", name])
  const value = url?.stdout.trim()
  if (!value) return null
  return { name, url: value }
}

function redactRemoteUrl(value: string): string {
  try {
    const parsed = new URL(value)
    if (parsed.username || parsed.password) {
      parsed.username = "redacted"
      parsed.password = ""
      return parsed.toString()
    }
  } catch {
    return value
  }
  return value
}

export async function projectGitStatus(path: string): Promise<GitStatus> {
  const checkedAt = Date.now()
  const repo = await statusRepo(path)
  if (!repo) {
    return {
      repoRoot: path,
      branch: null,
      detached: false,
      upstream: null,
      ahead: 0,
      behind: 0,
      changeCount: 0,
      changes: [],
      remoteUrl: null,
      error: (await isGitAvailable())
        ? "Not a git repository"
        : GIT_NOT_INSTALLED_MESSAGE,
      objectFormat: "sha1",
      remoteHashCompatible: null,
      checkedAt,
    }
  }
  const format = await objectFormat(repo.root)
  const remote = await remoteForBranch(repo.root, repo.branch)
  const remoteHash =
    format === "sha256" && remote
      ? probeRemoteHash(repo.root, remote)
      : Promise.resolve(null)
  const statusResult = await tryGit(repo.root, [
    "status",
    "--porcelain=v1",
    "-uall",
  ])
  const parsed = statusResult ? parseChanges(statusResult.stdout) : { changes: [], count: 0 }
  const upstream = await upstreamName(repo.root)
  let ahead = 0
  let behind = 0
  if (upstream) {
    const counts = await tryGit(repo.root, [
      "rev-list",
      "--left-right",
      "--count",
      "@{u}...HEAD",
    ])
    const [left = 0, right = 0] = (counts?.stdout ?? "").trim().split(/\s+/).map(Number)
    behind = Number.isFinite(left) ? left : 0
    ahead = Number.isFinite(right) ? right : 0
  }
  return {
    repoRoot: repo.root,
    branch: repo.branch === "HEAD" ? null : repo.branch,
    detached: repo.branch === "HEAD",
    upstream,
    ahead,
    behind,
    changeCount: parsed.count,
    changes: parsed.changes,
    remoteUrl: remote ? redactRemoteUrl(remote.url) : null,
    error: statusResult ? null : "Could not read git status",
    objectFormat: format,
    remoteHashCompatible: await remoteHash,
    checkedAt,
  }
}

export async function pushCurrentBranch(
  path: string,
): Promise<{ branch: string; upstream: string }> {
  const repo = await statusRepo(path)
  if (!repo) {
    throw new Error(
      (await isGitAvailable())
        ? "Not a git repository"
        : GIT_NOT_INSTALLED_MESSAGE,
    )
  }
  if (repo.branch === "HEAD") {
    throw new Error("The checkout is detached. Check out a branch before pushing.")
  }
  const upstream = await upstreamName(repo.root)
  if (!upstream) {
    throw new Error(`No upstream is configured for ${repo.branch}`)
  }
  const mergeHead = await tryGit(repo.root, [
    "rev-parse",
    "-q",
    "--verify",
    "MERGE_HEAD",
  ])
  if (mergeHead?.stdout.trim()) {
    throw new Error("A merge is in progress. Resolve it before pushing.")
  }
  const unmerged = await tryGit(repo.root, [
    "diff",
    "--name-only",
    "--diff-filter=U",
  ])
  if (unmerged?.stdout.trim()) {
    throw new Error("The checkout has unresolved conflicts. Resolve them before pushing.")
  }
  const remote = (
    await tryGit(repo.root, ["config", "--get", `branch.${repo.branch}.remote`])
  )?.stdout.trim()
  const merge = (
    await tryGit(repo.root, ["config", "--get", `branch.${repo.branch}.merge`])
  )?.stdout.trim()
  const args =
    remote && remote !== "." && merge
      ? ["push", remote, `HEAD:${merge}`]
      : ["push"]
  try {
    await git(repo.root, args)
  } catch (error) {
    const detail = failureDetail(error)
    throw (
      (await hashAlgorithmError(repo.root, detail)) ??
      new Error(
        `Could not push ${repo.branch} to ${upstream}${detail ? `: ${detail}` : ""}`,
        { cause: error },
      )
    )
  }
  return { branch: repo.branch, upstream }
}

export async function fetchProject(path: string): Promise<void> {
  const repo = await statusRepo(path)
  if (!repo) {
    throw new Error(
      (await isGitAvailable())
        ? "Not a git repository"
        : GIT_NOT_INSTALLED_MESSAGE,
    )
  }
  const configured = await tryGit(repo.root, [
    "config",
    "--get",
    `branch.${repo.branch}.remote`,
  ])
  const remote = configured?.stdout.trim()
  const args =
    remote && remote !== "." ? ["fetch", "--prune", remote] : ["fetch", "--prune"]
  try {
    await git(repo.root, args)
  } catch (error) {
    const detail = failureDetail(error)
    throw (
      (await hashAlgorithmError(repo.root, detail)) ??
      new Error(`Could not fetch from the remote${detail ? `: ${detail}` : ""}`, {
        cause: error,
      })
    )
  }
}

export async function removeWorktree(worktree: TaskWorktree): Promise<void> {
  if (!isManagedWorktree(worktree.path)) return
  await tryGit(worktree.repoRoot, ["worktree", "remove", "--force", worktree.path])
  await removeTree(worktree.path)
  await tryGit(worktree.repoRoot, ["worktree", "prune"])
}

export async function deleteWorktree(worktree: TaskWorktree): Promise<void> {
  await removeWorktree(worktree)
  await tryGit(worktree.repoRoot, ["branch", "-D", worktree.branch])
}

export async function expireWorktree(worktree: TaskWorktree): Promise<void> {
  if (!isManagedWorktree(worktree.path)) {
    throw new Error(`Refusing to expire unmanaged worktree path: ${worktree.path}`)
  }
  const refreshedHead = await worktreeHeadCommit(worktree)
  if (refreshedHead) worktree.headCommit = refreshedHead
  await removeWorktree(worktree)
  await tryGit(worktree.repoRoot, ["branch", "-D", worktree.branch])
  worktree.status = "expired"
}

function managedWorktreeDepth(path: string): number | null {
  const rel = relative(WORKTREE_BASE, resolve(path))
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null
  const parts = rel.split(sep).filter(Boolean)
  return parts.length
}

export async function listManagedWorktreeDirs(): Promise<string[]> {
  const dirs: string[] = []
  let digestEntries
  try {
    digestEntries = await readdir(WORKTREE_BASE, { withFileTypes: true })
  } catch {
    return dirs
  }
  for (const digestEntry of digestEntries) {
    if (!digestEntry.isDirectory()) continue
    const digestPath = join(WORKTREE_BASE, digestEntry.name)
    const children = await readdir(digestPath, { withFileTypes: true }).catch(() => [])
    for (const child of children) {
      if (!child.isDirectory()) continue
      dirs.push(join(digestPath, child.name))
    }
  }
  return dirs.sort()
}

export async function removeManagedWorktreeDir(path: string): Promise<void> {
  if (managedWorktreeDepth(path) !== 2) {
    throw new Error(`Refusing to remove unmanaged worktree directory: ${path}`)
  }
  await removeTree(resolve(path))
}

export async function cleanupMergedWorktree(worktree: TaskWorktree): Promise<void> {
  if (!(await isMerged(worktree))) {
    const branchRef = await tryGit(worktree.repoRoot, [
      "rev-parse",
      "--verify",
      worktree.branch,
    ])
    if (!branchRef && !existsSync(worktree.path)) return
    throw new Error(
      `Refusing to clean up worktree that is not merged into ${worktree.baseBranch}: ${worktree.branch}`,
    )
  }
  await removeWorktree(worktree)
  await tryGit(worktree.repoRoot, ["branch", "-D", worktree.branch])
}

const DIFF_FILE_CAP = 200
const DIFF_PATCH_CAP_BYTES = 512 * 1024
const UNTRACKED_READ_CAP = 512 * 1024

function mapDiffStatus(letter: string): TaskDiffFileStatus {
  switch (letter) {
    case "A":
      return "added"
    case "D":
      return "deleted"
    case "R":
      return "renamed"
    case "C":
      return "copied"
    case "T":
      return "typechange"
    default:
      return "modified"
  }
}

interface NameStatusEntry {
  letter: string
  path: string
  oldPath: string | null
}

function parseNameStatusZ(text: string): NameStatusEntry[] {
  const tokens = text.split("\0")
  const entries: NameStatusEntry[] = []
  let index = 0
  while (index < tokens.length) {
    const statusToken = tokens[index]
    index += 1
    if (!statusToken) continue
    const letter = statusToken.charAt(0)
    if (letter === "R" || letter === "C") {
      const oldPath = tokens[index] ?? ""
      index += 1
      const path = tokens[index] ?? ""
      index += 1
      entries.push({ letter, path, oldPath })
    } else {
      const path = tokens[index] ?? ""
      index += 1
      entries.push({ letter, path, oldPath: null })
    }
  }
  return entries
}

interface NumstatEntry {
  additions: number | null
  deletions: number | null
  binary: boolean
  path: string
  oldPath: string | null
}

function parseNumstatZ(text: string): NumstatEntry[] {
  const tokens = text.split("\0")
  const entries: NumstatEntry[] = []
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]
    index += 1
    if (!token) continue
    const parts = token.split("\t")
    const addText = parts[0] ?? ""
    const delText = parts[1] ?? ""
    const rest = parts.slice(2).join("\t")
    const binary = addText === "-" && delText === "-"
    const additions = binary ? null : Number(addText) || 0
    const deletions = binary ? null : Number(delText) || 0
    if (rest === "") {
      const oldPath = tokens[index] ?? ""
      index += 1
      const path = tokens[index] ?? ""
      index += 1
      entries.push({ additions, deletions, binary, path, oldPath })
    } else {
      entries.push({ additions, deletions, binary, path: rest, oldPath: null })
    }
  }
  return entries
}

async function untrackedFileInfo(
  worktreePath: string,
  relPath: string,
): Promise<{ binary: boolean; additions: number | null; deletions: number | null }> {
  try {
    const handle = await open(join(worktreePath, relPath), "r")
    try {
      const buffer = Buffer.alloc(UNTRACKED_READ_CAP)
      const { bytesRead } = await handle.read(buffer, 0, UNTRACKED_READ_CAP, 0)
      const data = buffer.subarray(0, bytesRead)
      const binary = data.subarray(0, 8192).includes(0)
      if (binary) return { binary: true, additions: null, deletions: null }
      if (bytesRead === 0) return { binary: false, additions: 0, deletions: 0 }
      let newlines = 0
      for (const byte of data) {
        if (byte === 10) newlines += 1
      }
      const additions = data[bytesRead - 1] === 10 ? newlines : newlines + 1
      return { binary: false, additions, deletions: 0 }
    } finally {
      await handle.close()
    }
  } catch {
    return { binary: false, additions: 0, deletions: 0 }
  }
}

export async function taskDiffSummary(
  worktree: TaskWorktree,
  taskID: string,
): Promise<TaskDiff> {
  const checkedAt = Date.now()
  const pathExists = existsSync(worktree.path)
  let headCommit: string | null = null
  if (worktree.headCommit) {
    headCommit = await resolveCommit(worktree.repoRoot, worktree.headCommit)
  }
  if (!headCommit) {
    headCommit = await resolveCommit(
      worktree.repoRoot,
      `refs/heads/${worktree.branch}`,
    )
  }
  if (!headCommit && pathExists) {
    headCommit = await headCommitAt(worktree.path)
  }
  let baseCommit: string | null = null
  if (worktree.baseCommit) {
    baseCommit = await resolveCommit(worktree.repoRoot, worktree.baseCommit)
  }
  if (!baseCommit) {
    const headRef = headCommit ?? worktree.branch
    const mergeBase = await tryGit(worktree.repoRoot, [
      "merge-base",
      worktree.baseBranch,
      headRef,
    ])
    baseCommit = mergeBase?.stdout.trim() || null
  }
  if (!baseCommit) {
    throw new DiffUnavailableError(
      `Diff unavailable for ${worktree.branch}: the base or head commit is no longer available in ${worktree.repoRoot}`,
    )
  }
  let mode: TaskDiff["mode"]
  let cwd: string
  let baseArgs: string[]
  let resultHead: string | null
  if (pathExists) {
    mode = "worktree"
    cwd = worktree.path
    baseArgs = [baseCommit]
    resultHead = (await headCommitAt(worktree.path)) ?? headCommit
  } else if (headCommit) {
    mode = "commit"
    cwd = worktree.repoRoot
    baseArgs = [baseCommit, headCommit]
    resultHead = headCommit
  } else {
    throw new DiffUnavailableError(
      `Diff unavailable for ${worktree.branch}: the worktree is gone and no head commit is stored`,
    )
  }
  let nameStatusText: string
  let numstatText: string
  try {
    const [nameStatus, numstat] = await Promise.all([
      git(cwd, ["diff", "--name-status", "-z", "--find-renames", ...baseArgs]),
      git(cwd, ["diff", "--numstat", "-z", "--find-renames", ...baseArgs]),
    ])
    nameStatusText = nameStatus.stdout
    numstatText = numstat.stdout
  } catch (error) {
    throw new DiffUnavailableError(
      `Diff unavailable for ${worktree.branch}: could not read the diff`,
      { cause: error },
    )
  }
  const nameEntries = parseNameStatusZ(nameStatusText)
  const numEntries = parseNumstatZ(numstatText)
  const allFiles: TaskDiffFile[] = nameEntries.map((entry, entryIndex) => {
    const num = numEntries[entryIndex]
    return {
      path: entry.path,
      oldPath: entry.oldPath,
      status: mapDiffStatus(entry.letter),
      additions: num ? num.additions : null,
      deletions: num ? num.deletions : null,
      binary: num ? num.binary : false,
    }
  })
  if (mode === "worktree") {
    const untracked = await tryGit(cwd, [
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z",
    ])
    const untrackedPaths = (untracked?.stdout ?? "")
      .split("\0")
      .filter(Boolean)
      .sort()
    for (const untrackedPath of untrackedPaths) {
      const info = await untrackedFileInfo(worktree.path, untrackedPath)
      allFiles.push({
        path: untrackedPath,
        oldPath: null,
        status: "untracked",
        additions: info.additions,
        deletions: info.deletions,
        binary: info.binary,
      })
    }
  }
  let additions = 0
  let deletions = 0
  for (const file of allFiles) {
    additions += file.additions ?? 0
    deletions += file.deletions ?? 0
  }
  return {
    taskID,
    branch: worktree.branch,
    baseBranch: worktree.baseBranch,
    mode,
    baseCommit,
    headCommit: resultHead,
    files: allFiles.slice(0, DIFF_FILE_CAP),
    fileCount: allFiles.length,
    additions,
    deletions,
    truncated: allFiles.length > DIFF_FILE_CAP,
    checkedAt,
  }
}

function assertSafeDiffPath(path: string): void {
  const unsafe =
    !path ||
    path.includes("\0") ||
    path.startsWith("-") ||
    path.startsWith("/") ||
    path.startsWith("\\") ||
    isAbsolute(path) ||
    /^[a-zA-Z]:[\\/]/.test(path) ||
    path.split(/[\\/]/).includes("..")
  if (unsafe) {
    throw new DiffFileNotFoundError(
      `File is not part of this job's diff: ${path}`,
    )
  }
}

function capPatch(text: string): { patch: string; truncated: boolean } {
  const buffer = Buffer.from(text, "utf8")
  if (buffer.byteLength <= DIFF_PATCH_CAP_BYTES) {
    return { patch: text, truncated: false }
  }
  let sliced = buffer.subarray(0, DIFF_PATCH_CAP_BYTES)
  const lastNewline = sliced.lastIndexOf(10)
  if (lastNewline >= 0) sliced = sliced.subarray(0, lastNewline + 1)
  return { patch: sliced.toString("utf8"), truncated: true }
}

export async function taskFileDiff(
  worktree: TaskWorktree,
  path: string,
  oldPath?: string | null,
): Promise<TaskFileDiff> {
  assertSafeDiffPath(path)
  if (oldPath !== undefined && oldPath !== null) assertSafeDiffPath(oldPath)
  const summary = await taskDiffSummary(worktree, "")
  let entry = summary.files.find(
    (file) => file.path === path && (oldPath == null || file.oldPath === oldPath),
  )
  if (!entry) {
    entry = summary.files.find(
      (file) => file.oldPath !== null && file.oldPath === path,
    )
  }
  if (!entry && oldPath != null) {
    entry = summary.files.find((file) => file.oldPath === oldPath)
  }
  if (!entry) {
    throw new DiffFileNotFoundError(
      `File is not part of this job's diff: ${path}`,
    )
  }
  if (entry.binary) {
    return {
      path: entry.path,
      oldPath: entry.oldPath,
      status: entry.status,
      binary: true,
      truncated: false,
      patch: null,
    }
  }
  let patchText: string
  if (entry.status === "untracked") {
    try {
      patchText = (
        await git(worktree.path, [
          "diff",
          "--no-index",
          "/dev/null",
          "--",
          entry.path,
        ])
      ).stdout
    } catch (error) {
      const failure = error as GitFailure
      const code = failure.code
      if (
        (code === 1 || code === "1") &&
        typeof failure.stdout === "string" &&
        failure.stdout
      ) {
        patchText = failure.stdout
      } else {
        throw error
      }
    }
  } else {
    const baseCommit = summary.baseCommit
    if (!baseCommit) {
      throw new DiffUnavailableError(
        `Diff unavailable for ${worktree.branch}: the base commit is no longer available`,
      )
    }
    let cwd: string
    let baseArgs: string[]
    if (summary.mode === "worktree") {
      cwd = worktree.path
      baseArgs = [baseCommit]
    } else {
      const headCommit = summary.headCommit
      if (!headCommit) {
        throw new DiffUnavailableError(
          `Diff unavailable for ${worktree.branch}: the head commit is no longer available`,
        )
      }
      cwd = worktree.repoRoot
      baseArgs = [baseCommit, headCommit]
    }
    patchText = (
      await git(cwd, ["diff", "--find-renames", ...baseArgs, "--", entry.path])
    ).stdout
  }
  const capped = capPatch(patchText)
  return {
    path: entry.path,
    oldPath: entry.oldPath,
    status: entry.status,
    binary: false,
    truncated: capped.truncated,
    patch: capped.patch,
  }
}
