import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { payloadHash, writeBuildInfo } from "./payload-hash.mjs"

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "relay-payload-hash-"))
  await mkdir(join(root, "dist", "client", "assets"), { recursive: true })
  await mkdir(join(root, "dist-electron"), { recursive: true })
  await writeFile(join(root, "dist", "client", "assets", "index.js"), "client v1")
  await writeFile(join(root, "dist-electron", "server.mjs"), "server v1")
  return root
}

test("payload hash is stable and ignores build-info.json itself", async () => {
  const root = await fixture()
  const first = await payloadHash(root)
  assert.equal(await payloadHash(root), first)
  await writeBuildInfo(root, { RELAY_BUILD_VERSION: "2026-01-02-ABCDEF123456" })
  assert.equal(await payloadHash(root), first)
  const info = JSON.parse(
    await readFile(join(root, "dist-electron", "build-info.json"), "utf8"),
  )
  assert.equal(info.payloadSha256, first)
  assert.equal(info.version, "2026.01.02-abcdef")
  assert.equal(info.displayVersion, "2026-01-02-abcdef")
})

test("writeBuildInfo adds version fields from a fixed semver env version", async () => {
  const root = await fixture()
  await writeBuildInfo(root, { RELAY_BUILD_VERSION: "2026.01.02-abcdef" })
  const info = JSON.parse(
    await readFile(join(root, "dist-electron", "build-info.json"), "utf8"),
  )
  assert.match(info.payloadSha256, /^[0-9a-f]{64}$/)
  assert.equal(info.version, "2026.01.02-abcdef")
  assert.equal(info.displayVersion, "2026-01-02-abcdef")
})

test("payload hash changes when shipped content changes", async () => {
  const root = await fixture()
  const first = await payloadHash(root)
  await writeFile(join(root, "dist-electron", "server.mjs"), "server v2")
  assert.notEqual(await payloadHash(root), first)
})
