import test from "node:test"
import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import {
  abortMerge,
  cleanupMergedWorktree,
  commitWorktree,
  createWorktree,
  deleteWorktree,
  DiffFileNotFoundError,
  DiffUnavailableError,
  ensureRepo,
  ensureWorktree,
  expireWorktree,
  fetchProject,
  inspectRepo,
  isGitAvailable,
  isMerged,
  listManagedWorktreeDirs,
  mergeWorktree,
  projectGitStatus,
  pushCurrentBranch,
  removeManagedWorktreeDir,
  removeWorktree,
  repoIdentity,
  taskDiffSummary,
  taskFileDiff,
  worktreeHeadCommit,
} from "./git"

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await run("git", args, { cwd })
  return result.stdout
}

test("keeps job work in worktrees without changing the project checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-test-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")
    const baseHead = (await git(root, "rev-parse", "HEAD")).trim()

    const repo = await inspectRepo(root)
    assert.ok(repo)
    assert.equal(repo.branch, "main")
    assert.equal(repo.relative, "")

    const first = await createWorktree(repo, "tsk_first")
    assert.equal(first.status, "active")
    assert.equal(first.error, null)
    await writeFile(join(first.workspace, "a.txt"), "first\n", "utf8")
    assert.equal(await commitWorktree(first, "first"), true)
    assert.equal(await commitWorktree(first, "first again"), false)

    assert.equal((await git(root, "rev-parse", "HEAD")).trim(), baseHead)
    assert.equal((await git(root, "status", "--porcelain")).trim(), "")
    assert.equal(
      (await git(root, "show", "relay/tsk_first:a.txt")).trim(),
      "first",
    )

    const second = await createWorktree(repo, "tsk_second")
    await writeFile(join(second.workspace, "b.txt"), "second\n", "utf8")
    assert.equal(await commitWorktree(second, "second"), true)
    assert.equal(
      (await git(first.workspace, "show", "HEAD:a.txt")).trim(),
      "first",
    )
    assert.equal(existsSync(join(first.workspace, "b.txt")), false)

    await removeWorktree(first)
    assert.equal(existsSync(first.path), false)
    await ensureWorktree(first)
    assert.equal(
      (await git(first.workspace, "show", "HEAD:a.txt")).trim(),
      "first",
    )

    await deleteWorktree(second)
    await assert.rejects(
      run("git", ["rev-parse", "--verify", "relay/tsk_second"], { cwd: root }),
    )
    assert.equal((await git(root, "rev-parse", "HEAD")).trim(), baseHead)
    assert.equal((await git(root, "status", "--porcelain")).trim(), "")

    await deleteWorktree(first)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("merges a committed job branch into the checked-out base branch", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-merge-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")
    const baseHead = (await git(root, "rev-parse", "HEAD")).trim()

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_merge")
    await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
    assert.equal(await commitWorktree(worktree, "task work"), true)
    assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "base")

    const result = await mergeWorktree(worktree, "merge task")
    assert.equal(result.merged, true)
    assert.equal(result.baseAheadBy, 0)
    assert.equal(result.baseCommit, baseHead)
    assert.deepEqual(result.conflictFiles, [])
    assert.equal(await isMerged(worktree), true)
    assert.notEqual((await git(root, "rev-parse", "HEAD")).trim(), baseHead)
    assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "task")
    assert.equal((await git(root, "status", "--porcelain")).trim(), "")

    await removeWorktree(worktree)
    assert.equal(existsSync(worktree.path), false)
    assert.equal((await git(root, "show", "relay/tsk_merge:a.txt")).trim(), "task")
    await deleteWorktree(worktree)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("cleanupMergedWorktree removes directory and branch after merge and is idempotent", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-cleanup-merged-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_cleanup_merged")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)

      const result = await mergeWorktree(worktree, "merge task")
      assert.equal(result.merged, true)
      assert.equal(await isMerged(worktree), true)
      const mergedHead = (await git(root, "rev-parse", "HEAD")).trim()

      await cleanupMergedWorktree(worktree)
      assert.equal(existsSync(worktree.path), false)
      await assert.rejects(
        run("git", ["rev-parse", "--verify", "relay/tsk_cleanup_merged"], { cwd: root }),
      )
      assert.equal((await git(root, "rev-parse", "HEAD")).trim(), mergedHead)
      assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "task")

      await cleanupMergedWorktree(worktree)
      assert.equal(existsSync(worktree.path), false)
      await assert.rejects(
        run("git", ["rev-parse", "--verify", "relay/tsk_cleanup_merged"], { cwd: root }),
      )
      assert.equal((await git(root, "rev-parse", "HEAD")).trim(), mergedHead)
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("cleanupMergedWorktree refuses an unmerged worktree and leaves it intact", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-cleanup-unmerged-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_cleanup_unmerged")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      assert.equal(await isMerged(worktree), false)

      await assert.rejects(cleanupMergedWorktree(worktree), /not merged/)
      assert.equal(existsSync(worktree.path), true)
      assert.equal(
        (await git(root, "show", "relay/tsk_cleanup_unmerged:a.txt")).trim(),
        "task",
      )
      assert.equal(
        (await git(worktree.workspace, "rev-parse", "--abbrev-ref", "HEAD")).trim(),
        "relay/tsk_cleanup_unmerged",
      )
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("continue after merge without cleanup starts fresh from base HEAD", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-continue-merged-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_continue_merged")
    await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
    assert.equal(await commitWorktree(worktree, "task work"), true)
    const branchTip = (await git(root, "rev-parse", "relay/tsk_continue_merged")).trim()

    const result = await mergeWorktree(worktree, "merge task")
    assert.equal(result.merged, true)
    assert.equal(await isMerged(worktree), true)
    const baseHead = (await git(root, "rev-parse", "HEAD")).trim()
    assert.notEqual(baseHead, branchTip)

    await removeWorktree(worktree)
    assert.equal(existsSync(worktree.path), false)
    assert.equal((await git(root, "rev-parse", "relay/tsk_continue_merged")).trim(), branchTip)

    const continued = await createWorktree(repo, "tsk_continue_merged", "continue")
    try {
      assert.equal(continued.branch, "relay/tsk_continue_merged")
      assert.equal((await git(continued.workspace, "rev-parse", "HEAD")).trim(), baseHead)
      assert.notEqual(
        (await git(continued.workspace, "rev-parse", "HEAD")).trim(),
        branchTip,
      )
      assert.equal((await git(continued.workspace, "show", "HEAD:a.txt")).trim(), "task")
    } finally {
      await deleteWorktree(continued)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("reports project git status and pushes the checked-out branch", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-status-"))
  const remote = join(root, "remote.git")
  const repoDir = join(root, "repo")
  try {
    await git(root, "init", "--bare", remote)
    await mkdir(repoDir)
    await git(repoDir, "init", "-b", "main")
    await git(repoDir, "config", "user.email", "relay@example.test")
    await git(repoDir, "config", "user.name", "Relay Test")
    await writeFile(join(repoDir, "a.txt"), "base\n", "utf8")
    await git(repoDir, "add", "-A")
    await git(repoDir, "commit", "-m", "base")
    await git(repoDir, "remote", "add", "origin", remote)
    await git(repoDir, "push", "-u", "origin", "main")

    const clean = await projectGitStatus(repoDir)
    assert.equal(clean.error, null)
    assert.equal(clean.branch, "main")
    assert.equal(clean.detached, false)
    assert.equal(clean.upstream, "origin/main")
    assert.equal(clean.ahead, 0)
    assert.equal(clean.behind, 0)
    assert.equal(clean.changeCount, 0)
    assert.deepEqual(clean.changes, [])
    assert.equal(clean.remoteUrl, remote)

    await writeFile(join(repoDir, "a.txt"), "next\n", "utf8")
    await git(repoDir, "commit", "-am", "next")
    await writeFile(join(repoDir, "untracked.txt"), "dirty\n", "utf8")

    const ahead = await projectGitStatus(repoDir)
    assert.equal(ahead.ahead, 1)
    assert.equal(ahead.behind, 0)
    assert.equal(ahead.changeCount, 1)
    assert.deepEqual(ahead.changes, [{ status: "??", path: "untracked.txt" }])

    assert.deepEqual(await pushCurrentBranch(repoDir), {
      branch: "main",
      upstream: "origin/main",
    })
    assert.equal(
      (await git(remote, "rev-parse", "main")).trim(),
      (await git(repoDir, "rev-parse", "HEAD")).trim(),
    )
    await fetchProject(repoDir)
    assert.equal((await projectGitStatus(repoDir)).ahead, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("reports no upstream and refuses to push without one", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-status-missing-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const status = await projectGitStatus(root)
    assert.equal(status.error, null)
    assert.equal(status.upstream, null)
    assert.equal(status.remoteUrl, null)
    await assert.rejects(pushCurrentBranch(root), /No upstream is configured/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("reports SHA-256 status without blocking and pushes to a matching remote", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-sha256-"))
  const remote = join(root, "remote.git")
  const repoDir = join(root, "repo")
  try {
    await mkdir(repoDir)
    try {
      await git(repoDir, "init", "-b", "main", "--object-format=sha256")
    } catch {
      t.skip("git init --object-format=sha256 is not supported")
      return
    }
    await git(repoDir, "config", "user.email", "relay@example.test")
    await git(repoDir, "config", "user.name", "Relay Test")
    await writeFile(join(repoDir, "a.txt"), "base\n", "utf8")
    await git(repoDir, "add", "-A")
    await git(repoDir, "commit", "-m", "base")

    const unpushed = await projectGitStatus(repoDir)
    assert.equal(unpushed.error, null)
    assert.equal(unpushed.objectFormat, "sha256")
    assert.equal(unpushed.remoteHashCompatible, null)
    await assert.rejects(pushCurrentBranch(repoDir), /No upstream is configured/)

    await git(root, "init", "--bare", "--object-format=sha256", remote)
    await git(repoDir, "remote", "add", "origin", remote)
    await git(repoDir, "push", "-u", "origin", "main")
    const remoteHead = (await git(remote, "rev-parse", "main")).trim()

    await writeFile(join(repoDir, "a.txt"), "next\n", "utf8")
    await git(repoDir, "commit", "-am", "next")

    const status = await projectGitStatus(repoDir)
    assert.equal(status.error, null)
    assert.equal(status.objectFormat, "sha256")
    assert.equal(status.remoteHashCompatible, true)
    assert.equal(status.branch, "main")
    assert.equal(status.upstream, "origin/main")
    assert.equal(status.ahead, 1)
    assert.equal(status.remoteUrl, remote)

    assert.deepEqual(await pushCurrentBranch(repoDir), {
      branch: "main",
      upstream: "origin/main",
    })
    await fetchProject(repoDir)
    assert.equal((await git(remote, "rev-parse", "main")).trim(), (await git(repoDir, "rev-parse", "HEAD")).trim())
    assert.notEqual((await git(remote, "rev-parse", "main")).trim(), remoteHead)
    assert.equal((await projectGitStatus(repoDir)).ahead, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("reports a friendly hash-algorithm error only when a SHA-256 push or fetch actually fails", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-sha256-mismatch-"))
  const remote = join(root, "remote.git")
  const seedDir = join(root, "seed")
  const repoDir = join(root, "repo")
  try {
    await mkdir(seedDir)
    await mkdir(repoDir)
    try {
      await git(repoDir, "init", "-b", "main", "--object-format=sha256")
    } catch {
      t.skip("git init --object-format=sha256 is not supported")
      return
    }
    await git(seedDir, "init", "-b", "main")
    await git(seedDir, "config", "user.email", "relay@example.test")
    await git(seedDir, "config", "user.name", "Relay Test")
    await writeFile(join(seedDir, "a.txt"), "base\n", "utf8")
    await git(seedDir, "add", "-A")
    await git(seedDir, "commit", "-m", "base")
    await git(root, "init", "--bare", remote)
    assert.equal((await git(seedDir, "rev-parse", "--show-object-format")).trim(), "sha1")
    await git(seedDir, "remote", "add", "origin", remote)
    await git(seedDir, "push", "-u", "origin", "main")

    await git(repoDir, "config", "user.email", "relay@example.test")
    await git(repoDir, "config", "user.name", "Relay Test")
    await writeFile(join(repoDir, "b.txt"), "other\n", "utf8")
    await git(repoDir, "add", "-A")
    await git(repoDir, "commit", "-m", "other")
    await git(repoDir, "remote", "add", "origin", remote)

    await assert.rejects(fetchProject(repoDir), /SHA-256/)
    await assert.rejects(fetchProject(repoDir), /mismatched algorithm/i)

    await git(repoDir, "config", "branch.main.remote", "origin")
    await git(repoDir, "config", "branch.main.merge", "refs/heads/main")
    const head = (await git(repoDir, "rev-parse", "HEAD")).trim()
    await git(repoDir, "update-ref", "refs/remotes/origin/main", head)

    const status = await projectGitStatus(repoDir)
    assert.equal(status.error, null)
    assert.equal(status.objectFormat, "sha256")
    assert.equal(status.remoteHashCompatible, false)
    assert.equal(status.upstream, "origin/main")

    await assert.rejects(pushCurrentBranch(repoDir), /SHA-256/)
    await assert.rejects(pushCurrentBranch(repoDir), /hash algorithm/i)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("repoIdentity returns equal fingerprints for the same repo via aliases", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-identity-alias-"))
  const link = join(tmpdir(), `relay-git-identity-link-${process.pid}`)
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")
    await git(root, "remote", "add", "origin", "https://example.com/acme/widget.git")

    const direct = await repoIdentity(root)
    assert.ok(direct)
    assert.equal(direct.relative, "")
    assert.equal(direct.remoteUrl, "https://example.com/acme/widget.git")
    assert.ok(direct.rootCommit)

    const dotted = await repoIdentity(`${root}/./.`)
    assert.deepEqual(dotted, direct)

    const canonical = await repoIdentity(await realpath(root))
    assert.deepEqual(canonical, direct)

    try {
      await rm(link, { recursive: true, force: true })
      await symlink(root, link, "junction")
      const linked = await repoIdentity(link)
      assert.deepEqual(linked, direct)
    } catch {
      // Symlinks need privileges on some machines; the string spellings above cover the alias case.
    }
  } finally {
    await rm(link, { recursive: true, force: true }).catch(() => "")
    await rm(root, { recursive: true, force: true })
  }
})

test("repoIdentity survives a folder rename but stays distinct for independent repos", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-git-identity-rename-"))
  const alpha = join(parent, "repo-alpha")
  const renamed = join(parent, "repo-renamed")
  const other = join(parent, "other-repo")
  try {
    await mkdir(alpha)
    await git(alpha, "init", "-b", "main")
    await git(alpha, "config", "user.email", "relay@example.test")
    await git(alpha, "config", "user.name", "Relay Test")
    await writeFile(join(alpha, "a.txt"), "alpha\n", "utf8")
    await git(alpha, "add", "-A")
    await git(alpha, "commit", "-m", "base")
    await git(alpha, "remote", "add", "origin", "https://example.com/acme/widget.git")

    const before = await repoIdentity(alpha)
    assert.ok(before?.rootCommit)
    await rename(alpha, renamed)
    const after = await repoIdentity(renamed)
    assert.ok(after)
    assert.equal(after.remoteUrl, before.remoteUrl)
    assert.equal(after.rootCommit, before.rootCommit)
    assert.equal(after.relative, before.relative)

    await mkdir(other)
    await git(other, "init", "-b", "main")
    await git(other, "config", "user.email", "relay@example.test")
    await git(other, "config", "user.name", "Relay Test")
    await writeFile(join(other, "a.txt"), "something else entirely\n", "utf8")
    await git(other, "add", "-A")
    await git(other, "commit", "-m", "base")
    const unrelated = await repoIdentity(other)
    assert.ok(unrelated?.rootCommit)
    assert.notDeepEqual(unrelated, after)
    assert.notEqual(unrelated.rootCommit, after.rootCommit)
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
})

test("repoIdentity returns null for non-git and missing folders", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-identity-null-"))
  try {
    assert.equal(await repoIdentity(root), null)
    assert.equal(await repoIdentity(join(root, "does-not-exist")), null)
    assert.equal(await repoIdentity(join(root, "a.txt")), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
test("reports a path that is not a git repository", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-status-nonrepo-"))
  try {
    const status = await projectGitStatus(root)
    assert.equal(status.error, "Not a git repository")
    assert.equal(status.branch, null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("reports merge conflicts and aborts the base advance merge in the job worktree", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-conflict-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_conflict")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      await writeFile(join(root, "a.txt"), "base branch\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "base change")
      const baseAdvanceHead = (await git(root, "rev-parse", "HEAD")).trim()
      await writeFile(join(root, "local.txt"), "local work\n", "utf8")

      const result = await mergeWorktree(worktree, "merge task")
      assert.equal(result.merged, false)
      assert.deepEqual(result.conflictFiles, ["a.txt"])
      assert.equal(result.baseAheadBy, 1)
      assert.equal(result.baseCommit, baseAdvanceHead)
      assert.equal(result.stashedLocalChanges, false)
      assert.equal(await isMerged(worktree), false)
      assert.equal((await git(worktree.workspace, "status", "--porcelain")).trim(), "")

      await abortMerge(root)
      assert.equal((await readFile(join(root, "local.txt"), "utf8")).trim(), "local work")
      assert.equal((await git(root, "status", "--porcelain")).trim(), "?? local.txt")
      assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "base branch")
      await rm(join(root, "local.txt"), { force: true })
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("resolves a base advance conflict through the resolver callback and merges", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-resolve-conflict-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_resolve_conflict")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      await writeFile(join(root, "a.txt"), "base branch\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "base change")

      let seenFiles: string[] = []
      const result = await mergeWorktree(worktree, "merge task", {
        resolveBaseConflict: async (conflict) => {
          seenFiles = conflict.conflictFiles
          await writeFile(join(worktree.workspace, "a.txt"), "resolved\n", "utf8")
          return true
        },
      })
      assert.deepEqual(seenFiles, ["a.txt"])
      assert.equal(result.merged, true)
      assert.equal(result.baseAheadBy, 1)
      assert.equal(result.resolutionError, null)
      assert.equal(await isMerged(worktree), true)
      assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "resolved")
      assert.equal((await git(root, "status", "--porcelain")).trim(), "")
      assert.equal((await git(worktree.workspace, "status", "--porcelain")).trim(), "")
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("aborts a base advance conflict when the resolver leaves markers", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-resolve-markers-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_resolve_markers")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      await writeFile(join(root, "a.txt"), "base branch\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "base change")

      const result = await mergeWorktree(worktree, "merge task", {
        resolveBaseConflict: async () => true,
      })
      assert.equal(result.merged, false)
      assert.deepEqual(result.conflictFiles, ["a.txt"])
      assert.match(result.resolutionError ?? "", /Conflicts remain in a\.txt/)
      assert.equal(await isMerged(worktree), false)
      assert.equal((await git(worktree.workspace, "show", "HEAD:a.txt")).trim(), "task")
      assert.equal((await git(worktree.workspace, "status", "--porcelain")).trim(), "")
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("merges a clean base advance into the job branch before the final merge", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-ahead-clean-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_ahead_clean")
    try {
      await writeFile(join(worktree.workspace, "b.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)

      await writeFile(join(root, "c.txt"), "advance one\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "advance one")
      await writeFile(join(root, "d.txt"), "advance two\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "advance two")
      const baseAdvanceHead = (await git(root, "rev-parse", "HEAD")).trim()

      const result = await mergeWorktree(worktree, "merge task")
      assert.equal(result.merged, true)
      assert.equal(result.baseAheadBy, 2)
      assert.equal(result.baseCommit, baseAdvanceHead)
      assert.deepEqual(result.conflictFiles, [])
      assert.equal(await isMerged(worktree), true)
      await git(root, "merge-base", "--is-ancestor", baseAdvanceHead, worktree.branch)
      assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "base")
      assert.equal((await git(root, "show", "HEAD:b.txt")).trim(), "task")
      assert.equal((await git(root, "show", "HEAD:c.txt")).trim(), "advance one")
      assert.equal((await git(root, "show", "HEAD:d.txt")).trim(), "advance two")
      assert.equal((await git(worktree.workspace, "show", "HEAD:c.txt")).trim(), "advance one")
      assert.equal((await git(root, "status", "--porcelain")).trim(), "")
      assert.equal((await git(worktree.workspace, "status", "--porcelain")).trim(), "")
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("reports a conflict base advance without a stash or a final merge", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-ahead-conflict-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_ahead_conflict")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      const taskTip = (await git(root, "rev-parse", worktree.branch)).trim()

      await writeFile(join(root, "a.txt"), "base branch\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "advance")
      const baseAdvanceHead = (await git(root, "rev-parse", "HEAD")).trim()
      await writeFile(join(root, "a.txt"), "local\n", "utf8")

      const result = await mergeWorktree(worktree, "merge task")
      assert.equal(result.merged, false)
      assert.equal(result.baseAheadBy, 1)
      assert.equal(result.baseCommit, baseAdvanceHead)
      assert.deepEqual(result.conflictFiles, ["a.txt"])
      assert.equal(result.stashedLocalChanges, false)
      assert.deepEqual(result.localChangeConflicts, [])
      assert.equal(result.localChangeError, null)
      assert.equal(await isMerged(worktree), false)
      assert.equal((await git(root, "rev-parse", "HEAD")).trim(), baseAdvanceHead)
      assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "base branch")
      assert.equal((await git(root, "rev-parse", worktree.branch)).trim(), taskTip)
      assert.equal((await git(worktree.workspace, "show", "HEAD:a.txt")).trim(), "task")
      assert.equal((await git(worktree.workspace, "status", "--porcelain")).trim(), "")
      assert.equal((await readFile(join(root, "a.txt"), "utf8")).trim(), "local")
      assert.equal((await git(root, "stash", "list")).trim(), "")
      await assert.rejects(
        run("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], {
          cwd: worktree.path,
        }),
      )
    } finally {
      await git(root, "checkout", "--", "a.txt").catch(() => "")
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("merges a clean base advance over uncommitted base changes and restores them", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-ahead-dirty-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_ahead_dirty")
    try {
      await writeFile(join(worktree.workspace, "b.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)

      await writeFile(join(root, "c.txt"), "advance\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "advance base")
      await writeFile(join(root, "a.txt"), "local\n", "utf8")
      await writeFile(join(root, "untracked.txt"), "local untracked\n", "utf8")

      const result = await mergeWorktree(worktree, "merge task")
      assert.equal(result.merged, true)
      assert.equal(result.baseAheadBy, 1)
      assert.equal(result.stashedLocalChanges, true)
      assert.deepEqual(result.localChangeConflicts, [])
      assert.equal(await isMerged(worktree), true)
      assert.equal((await git(root, "show", "HEAD:b.txt")).trim(), "task")
      assert.equal((await git(root, "show", "HEAD:c.txt")).trim(), "advance")
      assert.equal((await readFile(join(root, "a.txt"), "utf8")).trim(), "local")
      assert.equal(
        (await readFile(join(root, "untracked.txt"), "utf8")).trim(),
        "local untracked",
      )
      assert.equal((await git(root, "stash", "list")).trim(), "")
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("merges the committed branch after the base advances when the job worktree folder is gone", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-ahead-gone-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_ahead_gone")
    try {
      await writeFile(join(worktree.workspace, "b.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      await removeWorktree(worktree)
      assert.equal(existsSync(worktree.path), false)

      await writeFile(join(root, "c.txt"), "advance\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "advance base")
      const baseAdvanceHead = (await git(root, "rev-parse", "HEAD")).trim()

      const result = await mergeWorktree(worktree, "merge task")
      assert.equal(result.merged, true)
      assert.equal(result.baseAheadBy, 1)
      assert.equal(result.baseCommit, baseAdvanceHead)
      assert.equal(await isMerged(worktree), true)
      assert.equal((await git(root, "show", "HEAD:b.txt")).trim(), "task")
      assert.equal((await git(root, "show", "HEAD:c.txt")).trim(), "advance")
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("skips the base advance merge in a dirty job worktree and merges the committed branch", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-ahead-workdirty-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_ahead_workdirty")
    try {
      await writeFile(join(worktree.workspace, "b.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      await writeFile(join(worktree.workspace, "a.txt"), "uncommitted task\n", "utf8")

      await writeFile(join(root, "c.txt"), "advance\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "advance base")

      const result = await mergeWorktree(worktree, "merge task")
      assert.equal(result.merged, true)
      assert.equal(result.baseAheadBy, 1)
      assert.equal(await isMerged(worktree), true)
      assert.equal((await git(root, "show", "HEAD:b.txt")).trim(), "task")
      assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "base")
      assert.equal(
        (await readFile(join(worktree.workspace, "a.txt"), "utf8")).trim(),
        "uncommitted task",
      )
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("merges over uncommitted changes and restores them", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-dirty-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_dirty")
    try {
      await writeFile(join(worktree.workspace, "b.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)

      await writeFile(join(root, "a.txt"), "local\n", "utf8")
      await writeFile(join(root, "untracked.txt"), "local untracked\n", "utf8")

      const result = await mergeWorktree(worktree, "merge task")
      assert.equal(result.merged, true)
      assert.equal(result.stashedLocalChanges, true)
      assert.deepEqual(result.localChangeConflicts, [])
      assert.equal(await isMerged(worktree), true)
      assert.equal((await git(root, "show", "HEAD:b.txt")).trim(), "task")
      assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "base")
      assert.equal((await readFile(join(root, "a.txt"), "utf8")).trim(), "local")
      assert.equal(
        (await readFile(join(root, "untracked.txt"), "utf8")).trim(),
        "local untracked",
      )
      assert.equal((await git(root, "stash", "list")).trim(), "")
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("reports when restored local changes conflict with the merge", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-dirty-conflict-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_dirty_conflict")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)

      await writeFile(join(root, "a.txt"), "local\n", "utf8")

      const result = await mergeWorktree(worktree, "merge task")
      assert.equal(result.merged, true)
      assert.deepEqual(result.localChangeConflicts, ["a.txt"])
      assert.equal(await isMerged(worktree), true)
      assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "task")
      assert.match(await readFile(join(root, "a.txt"), "utf8"), /<<<<<<<|=======|>>>>>>>/)
      assert.match(await git(root, "stash", "list"), /relay-autostash/)
    } finally {
      await git(root, "stash", "drop").catch(() => "")
      await git(root, "reset", "--hard").catch(() => "")
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("refuses to merge while the base checkout is on another branch", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-branch-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_branch")
    try {
      await writeFile(join(worktree.workspace, "b.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)

      await git(root, "checkout", "-b", "other")
      await assert.rejects(mergeWorktree(worktree, "merge task"), /not main/)
      assert.equal(await isMerged(worktree), false)
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test(
  "continues in the same worktree and keeps unfinished files",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "relay-git-continue-"))
    try {
      await git(root, "init", "-b", "main")
      await git(root, "config", "user.email", "relay@example.test")
      await git(root, "config", "user.name", "Relay Test")
      await writeFile(join(root, "a.txt"), "base\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "base")

      const repo = await inspectRepo(root)
      assert.ok(repo)
      const first = await createWorktree(repo, "tsk_continue")
      await writeFile(join(first.workspace, "draft.txt"), "draft\n", "utf8")

      const continued = await createWorktree(repo, "tsk_continue", "continue")
      assert.equal(continued.path, first.path)
      assert.equal(continued.branch, first.branch)
      assert.match(continued.warning ?? "", /existing worktree/)
      assert.equal(
        (await readFile(join(continued.workspace, "draft.txt"), "utf8")).trim(),
        "draft",
      )
      await deleteWorktree(continued)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)

test(
  "starts a different worktree when the old folder is still locked",
  { skip: process.platform !== "win32" },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "relay-git-locked-new-"))
    const previousCwd = process.cwd()
    try {
      await git(root, "init", "-b", "main")
      await git(root, "config", "user.email", "relay@example.test")
      await git(root, "config", "user.name", "Relay Test")
      await writeFile(join(root, "a.txt"), "base\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "base")

      const repo = await inspectRepo(root)
      assert.ok(repo)
      const first = await createWorktree(repo, "tsk_locked_new")
      process.chdir(first.path)

      const second = await createWorktree(repo, "tsk_locked_new", "new")
      assert.notEqual(second.path, first.path)
      assert.notEqual(second.branch, first.branch)
      assert.match(second.warning ?? "", /still in use/)
      assert.equal(
        (await git(second.workspace, "rev-parse", "--abbrev-ref", "HEAD")).trim(),
        second.branch,
      )

      process.chdir(previousCwd)
      await deleteWorktree(second)
    } finally {
      process.chdir(previousCwd)
      await rm(root, { recursive: true, force: true })
    }
  },
)

test(
  "restarts over a worktree still held by a leftover process",
  { skip: process.platform !== "win32" },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "relay-git-lock-"))
    let holder: ReturnType<typeof spawn> | null = null
    try {
      await git(root, "init", "-b", "main")
      await git(root, "config", "user.email", "relay@example.test")
      await git(root, "config", "user.name", "Relay Test")
      await writeFile(join(root, "a.txt"), "base\n", "utf8")
      await git(root, "add", "-A")
      await git(root, "commit", "-m", "base")

      const repo = await inspectRepo(root)
      assert.ok(repo)
      const first = await createWorktree(repo, "tsk_locked")
      const script = join(first.path, "holder.mjs")
      await writeFile(
        script,
        'import { writeFileSync } from "node:fs"\nwriteFileSync("ready.txt", "")\nsetInterval(() => {}, 1000)\n',
        "utf8",
      )
      holder = spawn(process.execPath, [script], {
        cwd: first.path,
        stdio: "ignore",
      })
      await new Promise<void>((resolvePromise, reject) => {
        holder?.once("spawn", () => resolvePromise())
        holder?.once("error", reject)
      })
      const deadline = Date.now() + 10_000
      while (!existsSync(join(first.path, "ready.txt"))) {
        if (Date.now() > deadline) throw new Error("Holder process did not start")
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 50))
      }

      const second = await createWorktree(repo, "tsk_locked")
      assert.equal(second.path, first.path)
      assert.equal(existsSync(join(second.path, "ready.txt")), false)
      assert.equal(
        (await git(second.workspace, "status", "--porcelain")).trim(),
        "",
      )

      await deleteWorktree(second)
      assert.equal(existsSync(second.path), false)
    } finally {
      if (holder && holder.exitCode === null) holder.kill()
      await rm(root, { recursive: true, force: true })
    }
  },
)

test("ensureRepo bootstraps an empty folder with one initial commit and a working worktree", async () => {
  const parent = await mkdtemp(join(tmpdir(), "relay-git-bootstrap-"))
  const project = join(parent, "proj")
  try {
    await mkdir(project)
    await writeFile(join(project, "hello.txt"), "hello\n", "utf8")
    await writeFile(join(project, ".gitignore"), "ignored.txt\n", "utf8")
    await writeFile(join(project, "ignored.txt"), "secret\n", "utf8")

    assert.equal(await isGitAvailable(), true)
    const ensured = await ensureRepo(project)
    assert.equal(ensured.initialized, true)
    assert.equal(ensured.repo.branch, "main")
    assert.equal(ensured.repo.root, await realpath(project))
    assert.equal(ensured.repo.relative, "")
    assert.equal(existsSync(join(project, ".git")), true)
    assert.equal(existsSync(join(parent, ".git")), false)
    assert.equal((await git(project, "rev-list", "--count", "HEAD")).trim(), "1")
    assert.equal((await git(project, "show", "HEAD:hello.txt")).trim(), "hello")
    await assert.rejects(git(project, "show", "HEAD:ignored.txt"))

    const worktree = await createWorktree(ensured.repo, "tsk_boot")
    try {
      assert.equal(await readFile(join(worktree.workspace, "hello.txt"), "utf8"), "hello\n")
    } finally {
      await deleteWorktree(worktree)
    }

    const again = await ensureRepo(project)
    assert.equal(again.initialized, false)
    assert.equal(again.repo.branch, "main")
    assert.equal((await git(project, "rev-list", "--count", "HEAD")).trim(), "1")
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
})

test("ensureRepo serializes concurrent calls and makes an empty initial commit for a truly empty folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-bootstrap-empty-"))
  try {
    const results = await Promise.all([
      ensureRepo(root),
      ensureRepo(root),
      ensureRepo(root),
    ])
    for (const result of results) {
      assert.equal(result.initialized, true)
      assert.equal(result.repo.branch, "main")
    }
    assert.equal((await git(root, "rev-list", "--count", "HEAD")).trim(), "1")
    assert.equal((await git(root, "ls-tree", "-r", "--name-only", "HEAD")).trim(), "")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("ensureRepo leaves an existing repository and its subdirectories untouched", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-bootstrap-existing-"))
  const sub = join(root, "sub")
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")
    await mkdir(sub)

    const ensured = await ensureRepo(sub)
    assert.equal(ensured.initialized, false)
    assert.equal(ensured.repo.root, await realpath(root))
    assert.equal(ensured.repo.relative, "sub")
    assert.equal(existsSync(join(sub, ".git")), false)
    assert.equal((await git(root, "rev-list", "--count", "HEAD")).trim(), "1")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("ensureRepo bootstraps a pre-existing unborn repository at its toplevel, not in a subdirectory", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-bootstrap-unborn-"))
  const sub = join(root, "sub")
  try {
    await git(root, "init", "-b", "develop")
    await mkdir(sub)
    await writeFile(join(root, "a.txt"), "base\n", "utf8")

    const ensured = await ensureRepo(sub)
    assert.equal(ensured.initialized, true)
    assert.equal(ensured.repo.branch, "main")
    assert.equal(ensured.repo.root, await realpath(root))
    assert.equal(ensured.repo.relative, "sub")
    assert.equal(existsSync(join(sub, ".git")), false)
    assert.equal((await git(root, "rev-list", "--count", "HEAD")).trim(), "1")
    assert.equal((await git(root, "show", "HEAD:a.txt")).trim(), "base")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("ensureRepo rejects bare repositories and detached HEAD without converting them", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-bootstrap-reject-"))
  const bare = join(root, "bare.git")
  try {
    await git(root, "init", "--bare", bare)
    await assert.rejects(ensureRepo(bare), /bare git repository/)

    const repoDir = join(root, "detached")
    await mkdir(repoDir)
    await git(repoDir, "init", "-b", "main")
    await git(repoDir, "config", "user.email", "relay@example.test")
    await git(repoDir, "config", "user.name", "Relay Test")
    await writeFile(join(repoDir, "a.txt"), "base\n", "utf8")
    await git(repoDir, "add", "-A")
    await git(repoDir, "commit", "-m", "base")
    const sha = (await git(repoDir, "rev-parse", "HEAD")).trim()
    await git(repoDir, "checkout", "-q", sha)

    await assert.rejects(ensureRepo(repoDir), /detached HEAD/)
    assert.equal((await git(repoDir, "rev-parse", "--abbrev-ref", "HEAD")).trim(), "HEAD")
    assert.equal((await git(repoDir, "rev-list", "--count", "HEAD")).trim(), "1")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("ensureRepo falls back to a Relay identity without writing persistent config", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-bootstrap-identity-"))
  const project = join(root, "proj")
  const keys = [
    "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_SYSTEM",
    "GIT_CONFIG_COUNT",
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "XDG_CONFIG_HOME",
  ] as const
  const saved = new Map(keys.map((key) => [key, process.env[key]]))
  try {
    await mkdir(project)
    await writeFile(join(project, "a.txt"), "base\n", "utf8")
    const emptyConfig = join(root, "empty.gitconfig")
    await writeFile(emptyConfig, "", "utf8")
    process.env.GIT_CONFIG_GLOBAL = emptyConfig
    process.env.GIT_CONFIG_SYSTEM = emptyConfig
    process.env.XDG_CONFIG_HOME = join(root, "xdg")
    delete process.env.GIT_CONFIG_COUNT
    delete process.env.GIT_AUTHOR_NAME
    delete process.env.GIT_AUTHOR_EMAIL
    delete process.env.GIT_COMMITTER_NAME
    delete process.env.GIT_COMMITTER_EMAIL

    const ensured = await ensureRepo(project)
    assert.equal(ensured.initialized, true)
    assert.equal(
      (await git(project, "log", "-1", "--format=%an <%ae>")).trim(),
      "Relay <relay@localhost>",
    )
    await assert.rejects(git(project, "config", "--get", "user.name"))
  } finally {
    for (const key of keys) {
      const value = saved.get(key)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(root, { recursive: true, force: true })
  }
})

test("missing git is reported distinctly from not a repository", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-missing-"))
  const project = join(root, "proj")
  const emptyBin = join(root, "empty-bin")
  const savedPath = process.env.PATH
  try {
    await mkdir(project)
    await mkdir(emptyBin)
    await writeFile(join(project, "a.txt"), "base\n", "utf8")
    assert.equal(await isGitAvailable(), true)

    process.env.PATH = emptyBin
    assert.equal(await isGitAvailable(), false)
    await assert.rejects(ensureRepo(project), /Git is not installed or not on PATH/)
    const status = await projectGitStatus(project)
    assert.equal(status.error, "Git is not installed or not on PATH")
    await assert.rejects(pushCurrentBranch(project), /Git is not installed or not on PATH/)
    await assert.rejects(fetchProject(project), /Git is not installed or not on PATH/)
    assert.equal(existsSync(join(project, ".git")), false)
  } finally {
    if (savedPath === undefined) delete process.env.PATH
    else process.env.PATH = savedPath
    await rm(root, { recursive: true, force: true })
  }
})

test("taskDiffSummary reports committed modify add delete rename and binary files", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-diff-committed-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "modify.txt"), "one\ntwo\n", "utf8")
    await writeFile(join(root, "delete.txt"), "delete me\n", "utf8")
    await writeFile(join(root, "rename-old.txt"), "alpha\nbeta\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")
    const baseHead = (await git(root, "rev-parse", "HEAD")).trim()

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_diff_committed")
    try {
      assert.match(worktree.baseCommit ?? "", /^[0-9a-f]{40}$/)
      assert.equal(worktree.baseCommit, baseHead)
      await writeFile(
        join(worktree.workspace, "modify.txt"),
        "one\ntwo changed\nthree\n",
        "utf8",
      )
      await writeFile(join(worktree.workspace, "added.txt"), "new\nline\n", "utf8")
      await rm(join(worktree.workspace, "delete.txt"))
      await git(worktree.workspace, "mv", "rename-old.txt", "renamed file.txt")
      await writeFile(
        join(worktree.workspace, "renamed file.txt"),
        "alpha\nbeta\ngamma\n",
        "utf8",
      )
      await writeFile(
        join(worktree.workspace, "bin.dat"),
        Buffer.from([0, 1, 2, 255, 0, 9]),
      )
      assert.equal(await commitWorktree(worktree, "task work"), true)
      worktree.headCommit = await worktreeHeadCommit(worktree)

      const summary = await taskDiffSummary(worktree, "tsk_diff_committed")
      assert.equal(summary.taskID, "tsk_diff_committed")
      assert.equal(summary.branch, "relay/tsk_diff_committed")
      assert.equal(summary.baseBranch, "main")
      assert.equal(summary.mode, "worktree")
      assert.equal(summary.baseCommit, baseHead)
      assert.equal(summary.headCommit, worktree.headCommit)
      assert.equal(summary.fileCount, 5)
      assert.equal(summary.files.length, 5)
      assert.equal(summary.additions, 5)
      assert.equal(summary.deletions, 2)
      assert.equal(summary.truncated, false)
      const byPath = (path: string) =>
        summary.files.find((file) => file.path === path)
      assert.deepEqual(byPath("modify.txt"), {
        path: "modify.txt",
        oldPath: null,
        status: "modified",
        additions: 2,
        deletions: 1,
        binary: false,
      })
      assert.deepEqual(byPath("added.txt"), {
        path: "added.txt",
        oldPath: null,
        status: "added",
        additions: 2,
        deletions: 0,
        binary: false,
      })
      const deleted = byPath("delete.txt")
      assert.equal(deleted?.status, "deleted")
      assert.equal(deleted?.deletions, 1)
      const renamed = byPath("renamed file.txt")
      assert.equal(renamed?.status, "renamed")
      assert.equal(renamed?.oldPath, "rename-old.txt")
      assert.equal(renamed?.additions, 1)
      assert.equal(renamed?.deletions, 0)
      assert.equal(renamed?.binary, false)
      const binary = byPath("bin.dat")
      assert.equal(binary?.status, "added")
      assert.equal(binary?.binary, true)
      assert.equal(binary?.additions, null)
      assert.equal(binary?.deletions, null)

      const modifyDiff = await taskFileDiff(worktree, "modify.txt")
      assert.equal(modifyDiff.binary, false)
      assert.equal(modifyDiff.truncated, false)
      assert.match(modifyDiff.patch ?? "", /@@/)
      assert.match(modifyDiff.patch ?? "", /\+two changed/)
      assert.match(modifyDiff.patch ?? "", /^-two$/m)

      const binaryDiff = await taskFileDiff(worktree, "bin.dat")
      assert.equal(binaryDiff.binary, true)
      assert.equal(binaryDiff.patch, null)

      const renameDiff = await taskFileDiff(worktree, "renamed file.txt")
      assert.equal(renameDiff.status, "renamed")
      assert.equal(renameDiff.oldPath, "rename-old.txt")
      assert.match(renameDiff.patch ?? "", /@@/)
      assert.match(renameDiff.patch ?? "", /\+gamma/)
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("taskDiffSummary includes uncommitted edits and untracked files with spaces", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-diff-uncommitted-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_diff_uncommitted")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "base\nchanged\n", "utf8")
      await writeFile(
        join(worktree.workspace, "new file with spaces.txt"),
        "one\ntwo\nthree\n",
        "utf8",
      )

      const summary = await taskDiffSummary(worktree, "tsk_diff_uncommitted")
      assert.equal(summary.mode, "worktree")
      assert.equal(summary.fileCount, 2)
      assert.equal(summary.additions, 4)
      assert.equal(summary.deletions, 0)
      const tracked = summary.files.find((file) => file.path === "a.txt")
      assert.equal(tracked?.status, "modified")
      assert.equal(tracked?.additions, 1)
      assert.equal(tracked?.deletions, 0)
      const untracked = summary.files.find(
        (file) => file.path === "new file with spaces.txt",
      )
      assert.equal(untracked?.status, "untracked")
      assert.equal(untracked?.oldPath, null)
      assert.equal(untracked?.additions, 3)
      assert.equal(untracked?.deletions, 0)
      assert.equal(untracked?.binary, false)

      const untrackedDiff = await taskFileDiff(
        worktree,
        "new file with spaces.txt",
      )
      assert.equal(untrackedDiff.status, "untracked")
      assert.match(untrackedDiff.patch ?? "", /@@/)
      assert.match(untrackedDiff.patch ?? "", /^\+one$/m)

      const trackedDiff = await taskFileDiff(worktree, "a.txt")
      assert.match(trackedDiff.patch ?? "", /@@/)
      assert.match(trackedDiff.patch ?? "", /^\+changed$/m)
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("taskDiffSummary still works in commit mode after merge cleanup deletes the branch", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-diff-post-merge-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")
    const baseHead = (await git(root, "rev-parse", "HEAD")).trim()

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_diff_post_merge")
    try {
      assert.equal(worktree.baseCommit, baseHead)
      await writeFile(join(worktree.workspace, "a.txt"), "base\ntask\n", "utf8")
      await writeFile(join(worktree.workspace, "b.txt"), "hello\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      worktree.headCommit = await worktreeHeadCommit(worktree)
      assert.match(worktree.headCommit ?? "", /^[0-9a-f]{40}$/)
      assert.equal(
        worktree.headCommit,
        (await git(root, "rev-parse", "relay/tsk_diff_post_merge")).trim(),
      )

      const before = await taskDiffSummary(worktree, "tsk_diff_post_merge")
      assert.equal(before.fileCount, 2)
      assert.equal(before.additions, 2)
      assert.equal(before.deletions, 0)

      const merged = await mergeWorktree(worktree, "merge task")
      assert.equal(merged.merged, true)
      await cleanupMergedWorktree(worktree)
      assert.equal(existsSync(worktree.path), false)
      await assert.rejects(
        run("git", ["rev-parse", "--verify", "relay/tsk_diff_post_merge"], {
          cwd: root,
        }),
      )

      const after = await taskDiffSummary(worktree, "tsk_diff_post_merge")
      assert.equal(after.mode, "commit")
      assert.equal(after.baseCommit, baseHead)
      assert.equal(after.headCommit, worktree.headCommit)
      assert.equal(after.fileCount, before.fileCount)
      assert.equal(after.additions, before.additions)
      assert.equal(after.deletions, before.deletions)
      assert.deepEqual(
        after.files.map((file) => file.path).sort(),
        ["a.txt", "b.txt"],
      )

      const fileDiff = await taskFileDiff(worktree, "b.txt")
      assert.match(fileDiff.patch ?? "", /@@/)
      assert.match(fileDiff.patch ?? "", /^\+hello$/m)
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("taskDiffSummary falls back to merge-base for legacy records and throws when the branch is gone", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-diff-legacy-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")
    const baseHead = (await git(root, "rev-parse", "HEAD")).trim()

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_diff_legacy")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "base\ntask\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      const legacy = {
        ...worktree,
        baseCommit: null,
        headCommit: null,
        diffFiles: null,
        diffAdditions: null,
        diffDeletions: null,
      }

      const summary = await taskDiffSummary(legacy, "tsk_diff_legacy")
      assert.equal(summary.baseCommit, baseHead)
      assert.equal(summary.fileCount, 1)
      assert.equal(summary.additions, 1)
      assert.equal(summary.files[0]?.path, "a.txt")

      await removeWorktree(worktree)
      assert.equal(existsSync(worktree.path), false)
      const gone = await taskDiffSummary(legacy, "tsk_diff_legacy")
      assert.equal(gone.mode, "commit")
      assert.equal(gone.fileCount, 1)

      await git(root, "branch", "-D", worktree.branch)
      await assert.rejects(
        taskDiffSummary(legacy, "tsk_diff_legacy"),
        DiffUnavailableError,
      )
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("taskFileDiff rejects files outside the diff and unsafe paths but fetches renames by new path", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-diff-file-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "old name.txt"), "alpha\nbeta\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_diff_file")
    try {
      await git(worktree.workspace, "mv", "old name.txt", "new name.txt")
      await writeFile(
        join(worktree.workspace, "new name.txt"),
        "alpha\nbeta\ngamma\n",
        "utf8",
      )
      assert.equal(await commitWorktree(worktree, "task work"), true)

      const byNewPath = await taskFileDiff(worktree, "new name.txt")
      assert.equal(byNewPath.status, "renamed")
      assert.equal(byNewPath.oldPath, "old name.txt")
      assert.match(byNewPath.patch ?? "", /@@/)
      assert.match(byNewPath.patch ?? "", /\+gamma/)

      const withOldPath = await taskFileDiff(
        worktree,
        "new name.txt",
        "old name.txt",
      )
      assert.equal(withOldPath.path, "new name.txt")
      assert.match(withOldPath.patch ?? "", /\+gamma/)

      await assert.rejects(
        taskFileDiff(worktree, "missing.txt"),
        DiffFileNotFoundError,
      )
      await assert.rejects(
        taskFileDiff(worktree, "../secret.txt"),
        DiffFileNotFoundError,
      )
      await assert.rejects(
        taskFileDiff(worktree, "-leading-dash.txt"),
        DiffFileNotFoundError,
      )
      await assert.rejects(
        taskFileDiff(worktree, "/etc/passwd"),
        DiffFileNotFoundError,
      )
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("expireWorktree refreshes headCommit and deletes folder and branch", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-expire-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")
    const baseHead = (await git(root, "rev-parse", "HEAD")).trim()

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_expire")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "base\ntask\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      const tip = (await git(root, "rev-parse", "relay/tsk_expire")).trim()
      worktree.headCommit = null

      await expireWorktree(worktree)
      assert.equal(worktree.status, "expired")
      assert.equal(worktree.headCommit, tip)
      assert.equal(worktree.baseCommit, baseHead)
      assert.equal(existsSync(worktree.path), false)
      await assert.rejects(
        run("git", ["rev-parse", "--verify", "relay/tsk_expire"], { cwd: root }),
      )

      const summary = await taskDiffSummary(worktree, "tsk_expire")
      assert.equal(summary.mode, "commit")
      assert.equal(summary.baseCommit, baseHead)
      assert.equal(summary.headCommit, tip)
      assert.equal(summary.fileCount, 1)

      await expireWorktree(worktree)
      assert.equal(worktree.status, "expired")
      assert.equal(worktree.headCommit, tip)
      assert.equal(existsSync(worktree.path), false)
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("expireWorktree deletes the branch when the folder is already missing", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-expire-missing-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")
    const baseHead = (await git(root, "rev-parse", "HEAD")).trim()

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_expire_missing")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "base\ntask\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)
      const tip = (await git(root, "rev-parse", "relay/tsk_expire_missing")).trim()
      worktree.headCommit = null
      await rm(worktree.path, { recursive: true, force: true })
      assert.equal(existsSync(worktree.path), false)

      await expireWorktree(worktree)
      assert.equal(worktree.status, "expired")
      assert.equal(worktree.headCommit, tip)
      assert.equal(worktree.baseCommit, baseHead)
      await assert.rejects(
        run("git", ["rev-parse", "--verify", "relay/tsk_expire_missing"], { cwd: root }),
      )

      const summary = await taskDiffSummary(worktree, "tsk_expire_missing")
      assert.equal(summary.mode, "commit")
      assert.equal(summary.headCommit, tip)
      assert.equal(summary.fileCount, 1)
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("expireWorktree refuses an unmanaged path and leaves folder and branch intact", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-expire-unmanaged-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_expire_unmanaged")
    try {
      await writeFile(join(worktree.workspace, "a.txt"), "task\n", "utf8")
      assert.equal(await commitWorktree(worktree, "task work"), true)

      await assert.rejects(
        expireWorktree({ ...worktree, path: root }),
        /unmanaged worktree path/,
      )
      assert.equal(existsSync(root), true)
      assert.equal(existsSync(worktree.path), true)
      assert.equal(
        (await git(root, "show", "relay/tsk_expire_unmanaged:a.txt")).trim(),
        "task",
      )
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("listManagedWorktreeDirs lists depth two dirs and removeManagedWorktreeDir removes one", async () => {
  const base = join(tmpdir(), "relay-worktrees")
  const digest = `expirytest${process.pid}${Date.now()}`
  const child = join(base, digest, "tsk_expire_list")
  try {
    await mkdir(child, { recursive: true })
    await writeFile(join(child, "marker.txt"), "marker\n", "utf8")

    const dirs = await listManagedWorktreeDirs()
    assert.ok(dirs.includes(child))

    await removeManagedWorktreeDir(child)
    assert.equal(existsSync(child), false)
  } finally {
    await rm(join(base, digest), { recursive: true, force: true })
  }
})

test("removeManagedWorktreeDir refuses paths at the wrong depth or outside the base", async () => {
  const base = join(tmpdir(), "relay-worktrees")
  const digest = `expirydepth${process.pid}${Date.now()}`
  const digestDir = join(base, digest)
  const deepChild = join(digestDir, "tsk_deep", "nested")
  const outside = await mkdtemp(join(tmpdir(), "relay-git-expire-outside-"))
  try {
    await mkdir(deepChild, { recursive: true })

    await assert.rejects(
      removeManagedWorktreeDir(digestDir),
      /unmanaged worktree directory/,
    )
    assert.equal(existsSync(digestDir), true)

    await assert.rejects(
      removeManagedWorktreeDir(deepChild),
      /unmanaged worktree directory/,
    )
    assert.equal(existsSync(deepChild), true)

    await assert.rejects(
      removeManagedWorktreeDir(outside),
      /unmanaged worktree directory/,
    )
    assert.equal(existsSync(outside), true)
  } finally {
    await rm(digestDir, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test("taskDiffSummary is empty for a fresh clean worktree", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-git-diff-clean-"))
  try {
    await git(root, "init", "-b", "main")
    await git(root, "config", "user.email", "relay@example.test")
    await git(root, "config", "user.name", "Relay Test")
    await writeFile(join(root, "a.txt"), "base\n", "utf8")
    await git(root, "add", "-A")
    await git(root, "commit", "-m", "base")

    const repo = await inspectRepo(root)
    assert.ok(repo)
    const worktree = await createWorktree(repo, "tsk_diff_clean")
    try {
      const summary = await taskDiffSummary(worktree, "tsk_diff_clean")
      assert.equal(summary.mode, "worktree")
      assert.deepEqual(summary.files, [])
      assert.equal(summary.fileCount, 0)
      assert.equal(summary.additions, 0)
      assert.equal(summary.deletions, 0)
      assert.equal(summary.truncated, false)
      await assert.rejects(
        taskFileDiff(worktree, "a.txt"),
        DiffFileNotFoundError,
      )
    } finally {
      await deleteWorktree(worktree)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
