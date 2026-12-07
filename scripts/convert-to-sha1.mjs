import { spawn } from "node:child_process"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"

function gitEnv() {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
  }
}

function runGit(cwd, args) {
  return new Promise((resolvePromise, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
        env: gitEnv(),
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || "").trim()
          reject(
            new Error(
              detail
                ? `git ${args[0]} failed in ${cwd}: ${detail}`
                : `git ${args[0]} failed in ${cwd}`,
            ),
          )
          return
        }
        resolvePromise({ stdout: String(stdout), stderr: String(stderr) })
      },
    )
  })
}

async function tryGit(cwd, args) {
  try {
    return await runGit(cwd, args)
  } catch {
    return null
  }
}

async function gitOut(cwd, args) {
  const result = await runGit(cwd, args)
  return result.stdout.trim()
}

async function tryGitOut(cwd, args) {
  const result = await tryGit(cwd, args)
  return result ? result.stdout.trim() : ""
}

async function canonicalPath(path) {
  try {
    return await realpath(path)
  } catch {
    return resolve(path)
  }
}

function normalizedPath(path) {
  const resolved = resolve(path)
  return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

function isInsidePath(parent, candidate) {
  const rel = relative(parent, candidate)
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function readObjectFormat(cwd) {
  const shown = await tryGitOut(cwd, ["rev-parse", "--show-object-format"])
  if (shown) return shown
  const configured = await tryGitOut(cwd, ["config", "--get", "extensions.objectformat"])
  return configured || "sha1"
}

async function listRefs(cwd, prefix) {
  const output = await gitOut(cwd, ["for-each-ref", "--format=%(refname)", prefix])
  if (!output) return []
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

async function listRefNames(cwd, prefix) {
  const refs = await listRefs(cwd, prefix)
  return refs.map((ref) => (ref.startsWith(prefix) ? ref.slice(prefix.length) : ref))
}

async function treeSignature(cwd, ref) {
  const { stdout } = await runGit(cwd, ["ls-tree", "-r", "-z", ref])
  return stdout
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

function transferHistory(source, staging) {
  return new Promise((resolvePromise, reject) => {
    const exporter = spawn("git", ["-C", source, "fast-export", "--all"], {
      windowsHide: true,
      env: gitEnv(),
    })
    const importer = spawn("git", ["-C", staging, "fast-import", "--quiet"], {
      windowsHide: true,
      env: gitEnv(),
    })
    let exporterStderr = ""
    let importerStderr = ""
    let exporterCode = undefined
    let importerCode = undefined
    let spawnError = null
    exporter.stderr.on("data", (chunk) => {
      exporterStderr += chunk.toString()
    })
    importer.stderr.on("data", (chunk) => {
      importerStderr += chunk.toString()
    })
    importer.stdin.on("error", () => undefined)
    exporter.on("error", (error) => {
      spawnError = spawnError ?? error
    })
    importer.on("error", (error) => {
      spawnError = spawnError ?? error
    })
    exporter.stdout.pipe(importer.stdin)
    function finish() {
      if (exporterCode === undefined || importerCode === undefined) return
      if (spawnError) {
        reject(new Error(`Could not transfer history: ${spawnError.message}`))
        return
      }
      if (exporterCode !== 0 || importerCode !== 0) {
        const details = [
          exporterCode !== 0
            ? `git fast-export exited with ${exporterCode}${exporterStderr.trim() ? `: ${exporterStderr.trim()}` : ""}`
            : "",
          importerCode !== 0
            ? `git fast-import exited with ${importerCode}${importerStderr.trim() ? `: ${importerStderr.trim()}` : ""}`
            : "",
        ]
          .filter(Boolean)
          .join("; ")
        reject(new Error(`Could not transfer history from sha256 to sha1: ${details}`))
        return
      }
      resolvePromise()
    }
    exporter.on("close", (code) => {
      exporterCode = code
      finish()
    })
    importer.on("close", (code) => {
      importerCode = code
      finish()
    })
  })
}

export async function convertRepoToSha1(targetPath, options = {}) {
  if (!targetPath) throw new Error("A repository path is required")
  const dryRun = Boolean(options?.dryRun)
  const requested = resolve(targetPath)
  let canonicalTarget
  try {
    canonicalTarget = await realpath(requested)
  } catch {
    throw new Error(`Repository path does not exist: ${requested}`)
  }

  const relayWorktrees = normalizedPath(join(tmpdir(), "relay-worktrees"))
  if (isInsidePath(relayWorktrees, normalizedPath(canonicalTarget))) {
    throw new Error(
      `Refusing to convert ${canonicalTarget}: path is inside Relay worktrees (tmpdir()/relay-worktrees)`,
    )
  }

  const rootOutput = await tryGitOut(canonicalTarget, ["rev-parse", "--show-toplevel"])
  if (!rootOutput) {
    throw new Error(`Not a non-bare git repository working tree: ${canonicalTarget}`)
  }
  const root = await canonicalPath(rootOutput)
  if (isInsidePath(relayWorktrees, normalizedPath(root))) {
    throw new Error(
      `Refusing to convert ${root}: path is inside Relay worktrees (tmpdir()/relay-worktrees)`,
    )
  }

  const gitDirOutput = await gitOut(root, ["rev-parse", "--absolute-git-dir"]).catch(
    async () => gitOut(root, ["rev-parse", "--git-dir"]),
  )
  const gitDirRaw = isAbsolute(gitDirOutput) ? gitDirOutput : resolve(root, gitDirOutput)
  const gitDir = await canonicalPath(gitDirRaw)
  const commonDirOutput = await gitOut(root, ["rev-parse", "--git-common-dir"])
  const commonDirRaw = isAbsolute(commonDirOutput)
    ? commonDirOutput
    : resolve(root, commonDirOutput)
  const commonDir = await canonicalPath(commonDirRaw)

  const format = await readObjectFormat(root)
  if (format === "sha1") {
    const branch = await tryGitOut(root, ["symbolic-ref", "-q", "--short", "HEAD"])
    return {
      status: "already-sha1",
      dryRun,
      originalFormat: format,
      format,
      targetPath: root,
      branch: branch || null,
      branches: await listRefNames(root, "refs/heads/").catch(() => []),
      tags: await listRefNames(root, "refs/tags/").catch(() => []),
      remotes: (await tryGitOut(root, ["remote"]))
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
      hasCommits: Boolean(await tryGitOut(root, ["rev-parse", "--verify", "-q", "HEAD"])),
      backupPath: null,
    }
  }
  if (format !== "sha256") {
    throw new Error(`Unsupported object format "${format}" for ${root} (expected sha256)`)
  }

  if (normalizedPath(gitDir) !== normalizedPath(commonDir)) {
    throw new Error(
      `Refusing to convert ${root}: linked worktree detected (--git-dir differs from --git-common-dir)`,
    )
  }
  const rootGitPath = join(root, ".git")
  let rootGitStat = null
  try {
    rootGitStat = await stat(rootGitPath)
  } catch {
    rootGitStat = null
  }
  if (!rootGitStat?.isDirectory()) {
    throw new Error(
      `Refusing to convert ${root}: not a primary checkout (.git is not a directory; linked worktrees and submodules are not supported)`,
    )
  }
  if (normalizedPath(gitDir) !== normalizedPath(await canonicalPath(rootGitPath))) {
    throw new Error(
      `Refusing to convert ${root}: git directory is not ${rootGitPath} (linked worktree or separate git dir)`,
    )
  }

  const currentBranch =
    (await tryGitOut(root, ["symbolic-ref", "-q", "--short", "HEAD"])) || null
  const headResult = await tryGit(root, ["rev-parse", "--verify", "-q", "HEAD"])
  const hasCommits = Boolean(headResult?.stdout.trim())
  const branches = await listRefNames(root, "refs/heads/")
  const tags = await listRefNames(root, "refs/tags/")
  const hasHistory = branches.length > 0 || tags.length > 0
  const remoteRefs = await listRefs(root, "refs/remotes/")
  const remotes = (await gitOut(root, ["remote"]))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  const worktreeList = await gitOut(root, ["worktree", "list", "--porcelain"])
  const worktreeCount = worktreeList
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree ")).length
  if (worktreeCount > 1) {
    throw new Error(
      `Refusing to convert ${root}: more than one worktree is registered (${worktreeCount}); remove linked worktrees first`,
    )
  }
  if (remoteRefs.length > 0) {
    throw new Error(
      `Refusing to convert ${root}: remote-tracking refs exist (refs/remotes/*); manual review is required because the remote may already have sha1 history`,
    )
  }
  for (const marker of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "rebase-merge", "rebase-apply"]) {
    if (await pathExists(join(gitDir, marker))) {
      throw new Error(
        `Refusing to convert ${root}: a merge/rebase/cherry-pick is in progress (${marker} exists in the git directory)`,
      )
    }
  }
  const status = await gitOut(root, ["status", "--porcelain"])
  if (status) {
    const dirtyPaths = status
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(0, 5)
      .map((line) => line.slice(3) || line)
      .join(", ")
    throw new Error(
      `Refusing to convert ${root}: working tree is dirty (git status --porcelain is not empty${dirtyPaths ? `: ${dirtyPaths}` : ""}); commit or stash changes first`,
    )
  }
  if ((hasCommits || hasHistory) && !currentBranch) {
    throw new Error(
      `Refusing to convert ${root}: HEAD is detached; check out a branch before converting`,
    )
  }
  if (!currentBranch) {
    throw new Error(`Refusing to convert ${root}: could not determine the current branch`)
  }

  if (dryRun) {
    return {
      status: "dry-run",
      dryRun: true,
      originalFormat: format,
      format,
      targetPath: root,
      branch: currentBranch,
      branches,
      tags,
      remotes,
      hasCommits: hasHistory,
      backupPath: null,
      plan: {
        fromFormat: "sha256",
        toFormat: "sha1",
        branch: currentBranch,
        branches,
        tags,
        remotes,
        hasCommits: hasHistory,
      },
    }
  }

  const parent = dirname(root)
  const staging = await mkdtemp(join(parent, `${basename(root)}.sha1-staging-`))
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const backupPath = join(
    parent,
    `${basename(root)}.git-sha256-backup-${stamp}-${process.pid}`,
  )

  try {
    await runGit(staging, [
      "init",
      "--object-format=sha1",
      "-b",
      currentBranch,
      staging,
    ])

    if (hasHistory) {
      await transferHistory(root, staging)
    }
    await runGit(staging, ["symbolic-ref", "HEAD", `refs/heads/${currentBranch}`])

    const excludeSource = join(gitDir, "info", "exclude")
    if (await pathExists(excludeSource)) {
      try {
        const excludeContents = await readFile(excludeSource)
        await mkdir(join(staging, ".git", "info"), { recursive: true })
        await writeFile(join(staging, ".git", "info", "exclude"), excludeContents)
      } catch {
      }
    }

    for (const key of ["user.name", "user.email"]) {
      const value = await tryGitOut(root, ["config", "--local", "--get", key])
      if (value) await runGit(staging, ["config", key, value])
    }

    for (const remote of remotes) {
      const url = await gitOut(root, ["remote", "get-url", remote])
      const firstUrl = url.split(/\r?\n/).map((line) => line.trim()).find(Boolean)
      if (!firstUrl) continue
      await runGit(staging, ["remote", "add", remote, firstUrl])
      const pushUrl = await tryGitOut(root, [
        "config",
        "--local",
        "--get",
        `remote.${remote}.pushurl`,
      ])
      if (pushUrl) {
        await runGit(staging, ["config", `remote.${remote}.pushurl`, pushUrl])
      }
    }

    for (const branch of branches) {
      const remote = await tryGitOut(root, [
        "config",
        "--local",
        "--get",
        `branch.${branch}.remote`,
      ])
      const merge = await tryGitOut(root, [
        "config",
        "--local",
        "--get",
        `branch.${branch}.merge`,
      ])
      if (remote && merge && remotes.includes(remote)) {
        await runGit(staging, ["config", `branch.${branch}.remote`, remote])
        await runGit(staging, ["config", `branch.${branch}.merge`, merge])
      }
    }

    const stagingFormat = await readObjectFormat(staging)
    if (stagingFormat !== "sha1") {
      throw new Error(
        `Staging repository for ${root} did not become sha1 (got "${stagingFormat}")`,
      )
    }
    const stagingTags = await listRefNames(staging, "refs/tags/")
    if (JSON.stringify([...stagingTags].sort()) !== JSON.stringify([...tags].sort())) {
      throw new Error(
        `Tags did not survive conversion for ${root}: expected [${tags.join(", ")}], got [${stagingTags.join(", ")}]`,
      )
    }
    const stagingBranches = await listRefNames(staging, "refs/heads/")
    if (
      JSON.stringify([...stagingBranches].sort()) !== JSON.stringify([...branches].sort())
    ) {
      throw new Error(
        `Branch list did not survive conversion for ${root}: expected [${branches.join(", ")}], got [${stagingBranches.join(", ")}]`,
      )
    }
    if (hasHistory) {
      if (hasCommits) {
        const sourceHeadTree = await treeSignature(root, "HEAD")
        const stagingHeadTree = await treeSignature(staging, "HEAD")
        if (sourceHeadTree !== stagingHeadTree) {
          throw new Error(`HEAD tree does not match the source tree for ${root}`)
        }
      }
      for (const branch of branches) {
        const sourceTree = await treeSignature(root, `refs/heads/${branch}`)
        const stagingTree = await treeSignature(staging, `refs/heads/${branch}`)
        if (sourceTree !== stagingTree) {
          throw new Error(`Tree for branch ${branch} does not match the source tree`)
        }
      }
    }

    const stagingGitPath = join(staging, ".git")
    const targetGitPath = join(root, ".git")
    let backupMade = false
    try {
      await rename(targetGitPath, backupPath)
      backupMade = true
      await rename(stagingGitPath, targetGitPath)
      await rm(staging, { recursive: true, force: true })
      if (hasCommits) {
        await runGit(root, ["reset", "--hard", "HEAD"])
      }
      const convertedStatus = await gitOut(root, ["status", "--porcelain"])
      if (convertedStatus) {
        throw new Error(
          `Converted repository ${root} is not clean after reset --hard HEAD`,
        )
      }
      await runGit(root, ["fsck", "--full"])
    } catch (error) {
      let restored = !backupMade
      if (backupMade) {
        try {
          await rm(targetGitPath, { recursive: true, force: true })
          await rename(backupPath, targetGitPath)
          restored = true
        } catch {
          restored = false
        }
      }
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(
        restored
          ? `Conversion of ${root} failed and the original .git was restored: ${detail}`
          : `Conversion of ${root} failed; the original sha256 .git backup was left at ${backupPath}: ${detail}`,
      )
    }
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  return {
    status: "converted",
    dryRun: false,
    originalFormat: "sha256",
    format: "sha1",
    targetPath: root,
    branch: currentBranch,
    branches,
    tags,
    remotes,
    hasCommits: hasHistory,
    backupPath,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const dryRun = args.includes("--dry-run")
  const paths = args.filter((arg) => arg !== "--dry-run")
  const invalid =
    paths.length !== 1 || args.some((arg) => arg.startsWith("-") && arg !== "--dry-run")
  if (invalid) {
    console.error("Usage: node scripts/convert-to-sha1.mjs <repo-path> [--dry-run]")
    process.exitCode = 1
  } else {
    try {
      const result = await convertRepoToSha1(paths[0], { dryRun })
      if (result.status === "already-sha1") {
        console.log(`${result.targetPath} already uses sha1; nothing changed`)
      } else if (result.status === "dry-run") {
        console.log(`Dry run: would convert ${result.targetPath} from sha256 to sha1`)
        console.log(`Current branch: ${result.branch}`)
        console.log(
          `Branches: ${result.branches.length ? result.branches.join(", ") : "(none)"}`,
        )
        console.log(`Tags: ${result.tags.length ? result.tags.join(", ") : "(none)"}`)
        console.log(
          `Remotes: ${result.remotes.length ? result.remotes.join(", ") : "(none)"}`,
        )
        console.log("Nothing was changed.")
      } else {
        console.log(`Converted ${result.targetPath} from sha256 to sha1`)
        console.log(`Backup of the original .git: ${result.backupPath}`)
        console.log(
          `Next manual step: git push --set-upstream origin ${result.branch}`,
        )
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
}
