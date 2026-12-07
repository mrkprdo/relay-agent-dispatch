import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { convertRepoToSha1 } from "./convert-to-sha1.mjs"

function git(cwd, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        windowsHide: true,
        maxBuffer: 20 * 1024 * 1024,
        env: { ...process.env, ...(options.env ?? {}) },
      },
      (error, stdout, stderr) => {
        if (error) {
          const failure = new Error(
            `git ${args.join(" ")} failed: ${String(stderr || stdout || "").trim()}`,
          )
          failure.stdout = stdout
          failure.stderr = stderr
          reject(failure)
          return
        }
        resolvePromise({ stdout: String(stdout), stderr: String(stderr) })
      },
    )
  })
}

async function gitOut(cwd, args, options) {
  const result = await git(cwd, args, options)
  return result.stdout.trim()
}

let sha256Support = null

async function supportsSha256() {
  if (sha256Support !== null) return sha256Support
  const root = await mkdtemp(join(tmpdir(), "relay-convert-sha1-support-"))
  try {
    const repo = join(root, "repo")
    await mkdir(repo, { recursive: true })
    await git(repo, ["init", "--object-format=sha256", "-b", "main"])
    const format = await gitOut(repo, ["rev-parse", "--show-object-format"])
    sha256Support = format === "sha256"
  } catch {
    sha256Support = false
  } finally {
    await rm(root, { recursive: true, force: true })
  }
  return sha256Support
}

async function requireSha256(t) {
  if (await supportsSha256()) return true
  t.skip("installed git lacks sha256 support")
  return false
}

async function commitFile(repo, name, contents, message, author) {
  await writeFile(join(repo, name), contents)
  await git(repo, ["add", name])
  await git(repo, ["commit", "-m", message], {
    env: {
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: author.name,
      GIT_COMMITTER_EMAIL: author.email,
    },
  })
}

function treeSignature(text) {
  return text
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf("\t")
      const meta = tab >= 0 ? entry.slice(0, tab) : entry
      const path = tab >= 0 ? entry.slice(tab + 1) : ""
      const [mode, type] = meta.split(" ")
      return `${mode} ${type} ${path}`
    })
    .join("\n")
}

async function treeOf(repo, ref) {
  const { stdout } = await git(repo, ["ls-tree", "-r", "-z", ref])
  return treeSignature(stdout)
}

async function branchList(repo) {
  const output = await gitOut(repo, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads/",
  ])
  return output ? output.split(/\r?\n/).sort() : []
}

async function tagList(repo) {
  const output = await gitOut(repo, ["tag", "--list"])
  return output ? output.split(/\r?\n/).sort() : []
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "relay-convert-sha1-"))
  const repo = join(root, "repo")
  const bare = join(root, "remote.git")
  await mkdir(repo, { recursive: true })
  await git(root, ["init", "--object-format=sha1", "--bare", bare])
  await git(repo, ["init", "--object-format=sha256", "-b", "dev"])
  await git(repo, ["config", "user.name", "Fixture User"])
  await git(repo, ["config", "user.email", "fixture@example.com"])
  await commitFile(repo, ".gitignore", "ignored.txt\n", "base", {
    name: "Alice A",
    email: "alice@example.com",
  })
  await commitFile(repo, "base.txt", "base\n", "base file", {
    name: "Alice A",
    email: "alice@example.com",
  })
  await git(repo, ["checkout", "-b", "main"])
  await commitFile(repo, "main.txt", "main\n", "main change", {
    name: "Main Author",
    email: "main@example.com",
  })
  await git(repo, ["tag", "light"])
  await git(repo, ["tag", "-a", "-m", "annotated tag", "ann"], {
    env: {
      GIT_COMMITTER_NAME: "Tagger",
      GIT_COMMITTER_EMAIL: "tagger@example.com",
    },
  })
  await git(repo, ["branch", "release/1.0"])
  await git(repo, ["checkout", "dev"])
  await commitFile(repo, "dev.txt", "dev\n", "dev change", {
    name: "Dev Author",
    email: "dev@example.com",
  })
  await writeFile(join(repo, "ignored.txt"), "keep me\n")
  await git(repo, ["remote", "add", "origin", bare])
  await git(repo, ["config", "branch.dev.remote", "origin"])
  await git(repo, ["config", "branch.dev.merge", "refs/heads/dev"])
  return { root, repo, bare }
}

test("converts a sha256 repo to sha1 preserving tree, branches, tags, ignored file and remote, then pushes to a local bare repo", async (t) => {
  if (!(await requireSha256(t))) return
  const { root, repo, bare } = await fixture()
  try {
    const beforeBranches = await branchList(repo)
    const beforeTags = await tagList(repo)
    const beforeHeadTree = await treeOf(repo, "HEAD")
    const beforeBranchTrees = {}
    for (const branch of beforeBranches) {
      beforeBranchTrees[branch] = await treeOf(repo, `refs/heads/${branch}`)
    }
    assert.equal(await gitOut(repo, ["rev-parse", "--show-object-format"]), "sha256")
    assert.equal(await gitOut(repo, ["rev-parse", "--abbrev-ref", "HEAD"]), "dev")

    const result = await convertRepoToSha1(repo)
    assert.equal(result.status, "converted")
    assert.equal(result.originalFormat, "sha256")
    assert.equal(result.format, "sha1")
    assert.ok(result.backupPath)

    assert.equal(await gitOut(repo, ["rev-parse", "--show-object-format"]), "sha1")
    assert.deepEqual(await branchList(repo), beforeBranches)
    assert.deepEqual(await tagList(repo), beforeTags)
    assert.equal(await treeOf(repo, "HEAD"), beforeHeadTree)
    for (const branch of beforeBranches) {
      assert.equal(await treeOf(repo, `refs/heads/${branch}`), beforeBranchTrees[branch])
    }
    assert.equal(await gitOut(repo, ["cat-file", "-t", "ann"]), "tag")
    assert.equal(await readFile(join(repo, "ignored.txt"), "utf8"), "keep me\n")
    assert.equal(await gitOut(repo, ["status", "--porcelain"]), "")
    assert.equal(await gitOut(repo, ["remote", "get-url", "origin"]), bare)
    assert.equal(await gitOut(repo, ["config", "branch.dev.remote"]), "origin")
    assert.equal(
      await gitOut(repo, ["config", "branch.dev.merge"]),
      "refs/heads/dev",
    )
    assert.equal(await gitOut(repo, ["config", "user.name"]), "Fixture User")

    const backupFormat = await gitOut(root, [
      "--git-dir",
      result.backupPath,
      "rev-parse",
      "--show-object-format",
    ])
    assert.equal(backupFormat, "sha256")

    await git(repo, ["push", "origin", "dev"])
    assert.ok(await gitOut(bare, ["rev-parse", "--verify", "refs/heads/dev"]))
    const bareDevTree = await treeOf(bare, "refs/heads/dev")
    assert.equal(bareDevTree, beforeBranchTrees.dev)
    assert.equal(
      await gitOut(bare, ["show", "refs/heads/dev:dev.txt"]),
      "dev",
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("refuses a dirty working tree and leaves the sha256 repo untouched", async (t) => {
  if (!(await requireSha256(t))) return
  const { root, repo } = await fixture()
  try {
    await writeFile(join(repo, "dev.txt"), "dirty\n")
    await assert.rejects(convertRepoToSha1(repo), /working tree is dirty/i)
    assert.equal(await gitOut(repo, ["rev-parse", "--show-object-format"]), "sha256")
    assert.equal(await readFile(join(repo, "dev.txt"), "utf8"), "dirty\n")
    const entries = await readdir(root)
    assert.equal(entries.some((entry) => entry.includes("sha256-backup")), false)
    assert.equal(entries.some((entry) => entry.includes("sha1-staging")), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("already-sha1 repo is a no-op", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "relay-convert-sha1-sha1-"))
  const repo = join(root, "repo")
  try {
    await mkdir(repo, { recursive: true })
    await git(repo, ["init", "--object-format=sha1", "-b", "main"])
    await git(repo, ["config", "user.name", "Fixture User"])
    await git(repo, ["config", "user.email", "fixture@example.com"])
    await commitFile(repo, "a.txt", "a\n", "base", {
      name: "Alice A",
      email: "alice@example.com",
    })
    const headBefore = await gitOut(repo, ["rev-parse", "HEAD"])
    const result = await convertRepoToSha1(repo)
    assert.equal(result.status, "already-sha1")
    assert.equal(result.backupPath, null)
    assert.equal(await gitOut(repo, ["rev-parse", "--show-object-format"]), "sha1")
    assert.equal(await gitOut(repo, ["rev-parse", "HEAD"]), headBefore)
    const entries = await readdir(root)
    assert.equal(entries.some((entry) => entry.includes("sha256-backup")), false)
    assert.equal(entries.some((entry) => entry.includes("sha1-staging")), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("dry-run changes nothing", async (t) => {
  if (!(await requireSha256(t))) return
  const { root, repo } = await fixture()
  try {
    const headBefore = await gitOut(repo, ["rev-parse", "HEAD"])
    const result = await convertRepoToSha1(repo, { dryRun: true })
    assert.equal(result.status, "dry-run")
    assert.equal(result.dryRun, true)
    assert.equal(result.branch, "dev")
    assert.deepEqual([...result.branches].sort(), ["dev", "main", "release/1.0"])
    assert.equal(await gitOut(repo, ["rev-parse", "--show-object-format"]), "sha256")
    assert.equal(await gitOut(repo, ["rev-parse", "HEAD"]), headBefore)
    const entries = await readdir(root)
    assert.equal(entries.some((entry) => entry.includes("sha256-backup")), false)
    assert.equal(entries.some((entry) => entry.includes("sha1-staging")), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("empty sha256 repo converts and keeps its HEAD branch and ignored file", async (t) => {
  if (!(await requireSha256(t))) return
  const root = await mkdtemp(join(tmpdir(), "relay-convert-sha1-empty-"))
  const repo = join(root, "repo")
  try {
    await mkdir(repo, { recursive: true })
    await git(repo, ["init", "--object-format=sha256", "-b", "dev"])
    await writeFile(join(repo, ".git", "info", "exclude"), "ignored.txt\n", {
      flag: "a",
    })
    await writeFile(join(repo, "ignored.txt"), "keep me\n")
    const result = await convertRepoToSha1(repo)
    assert.equal(result.status, "converted")
    assert.equal(result.hasCommits, false)
    assert.equal(await gitOut(repo, ["rev-parse", "--show-object-format"]), "sha1")
    assert.equal(
      await gitOut(repo, ["symbolic-ref", "HEAD"]),
      "refs/heads/dev",
    )
    assert.equal(await readFile(join(repo, "ignored.txt"), "utf8"), "keep me\n")
    assert.equal(await gitOut(repo, ["status", "--porcelain"]), "")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("refuses a linked worktree target", async (t) => {
  if (!(await requireSha256(t))) return
  const { root, repo } = await fixture()
  const linked = join(root, "linked")
  try {
    await git(repo, ["worktree", "add", "-b", "feature", linked, "HEAD"])
    await assert.rejects(convertRepoToSha1(linked), /linked worktree|more than one worktree/i)
    assert.equal(await gitOut(repo, ["rev-parse", "--show-object-format"]), "sha256")
    assert.equal(await gitOut(linked, ["rev-parse", "--show-object-format"]), "sha256")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("refuses when remote-tracking refs exist", async (t) => {
  if (!(await requireSha256(t))) return
  const { root, repo } = await fixture()
  try {
    const head = await gitOut(repo, ["rev-parse", "HEAD"])
    await git(repo, ["update-ref", "refs/remotes/origin/dev", head])
    await assert.rejects(convertRepoToSha1(repo), /remote-tracking refs exist/i)
    assert.equal(await gitOut(repo, ["rev-parse", "--show-object-format"]), "sha256")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
