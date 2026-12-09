import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"

const execFileAsync = promisify(execFile)
const scriptPath = fileURLToPath(new URL("./copy-build-hash.mjs", import.meta.url))

async function fixture(contents) {
  const root = await mkdtemp(join(tmpdir(), "relay-copy-build-hash-"))
  await mkdir(join(root, "dist-electron"), { recursive: true })
  await writeFile(join(root, "dist-electron", "build-info.json"), contents, "utf8")
  return root
}

async function run(root) {
  return execFileAsync(process.execPath, [scriptPath], {
    cwd: root,
    windowsHide: true,
  })
}

test("copies dist-electron/build-info.json to release/build-hash.json in the cwd", async () => {
  const contents = `${JSON.stringify({ payloadSha256: "abc123", version: "0.1.0" }, null, 2)}\n`
  const root = await fixture(contents)
  try {
    const { stdout } = await run(root)
    const target = join(root, "release", "build-hash.json")
    assert.equal(await readFile(target, "utf8"), contents)
    assert.equal(await readFile(join(root, "dist-electron", "build-info.json"), "utf8"), contents)
    assert.ok(String(stdout).includes(`copied build hash to ${target}`))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("overwrites an existing release/build-hash.json", async () => {
  const contents = `${JSON.stringify({ payloadSha256: "def456" })}\n`
  const root = await fixture(contents)
  try {
    await mkdir(join(root, "release"), { recursive: true })
    await writeFile(join(root, "release", "build-hash.json"), "stale\n", "utf8")
    await run(root)
    assert.equal(await readFile(join(root, "release", "build-hash.json"), "utf8"), contents)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("fails without creating the target when the source build info is missing", async () => {
  const root = await mkdtemp(join(tmpdir(), "relay-copy-build-hash-"))
  try {
    await assert.rejects(run(root))
    await assert.rejects(readFile(join(root, "release", "build-hash.json"), "utf8"))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
