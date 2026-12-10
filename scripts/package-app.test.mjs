import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { packageApp } from "./package-app.mjs"

const FAKE_BUILDER = `
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
const marker = process.env.PACKAGE_APP_FAKE_MARKER
const versionDuringRun = JSON.parse(
  readFileSync(join(process.cwd(), "package.json"), "utf8"),
).version
writeFileSync(marker, JSON.stringify({ argv: process.argv.slice(2), versionDuringRun }))
process.exit(Number(process.env.PACKAGE_APP_FAKE_EXIT ?? "0"))
`

const FAKE_COPY = `
import { writeFileSync } from "node:fs"
writeFileSync(process.env.PACKAGE_APP_FAKE_COPY_MARKER, "copied\\n")
`

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "relay-package-app-"))
  const original = '{"name":"fixture","version":"0.1.0"}'
  await writeFile(join(root, "package.json"), original, "utf8")
  await mkdir(join(root, "node_modules", "electron-builder"), { recursive: true })
  await writeFile(
    join(root, "node_modules", "electron-builder", "cli.js"),
    FAKE_BUILDER,
    "utf8",
  )
  await mkdir(join(root, "scripts"), { recursive: true })
  await writeFile(join(root, "scripts", "copy-build-hash.mjs"), FAKE_COPY, "utf8")
  return { root, original }
}

async function withEnv(values, run) {
  const previous = new Map()
  for (const key of Object.keys(values)) {
    previous.set(key, process.env[key])
    if (values[key] === undefined) delete process.env[key]
    else process.env[key] = values[key]
  }
  try {
    return await run()
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test("packageApp passes the build version to electron-builder and restores package.json", async () => {
  const { root, original } = await fixture()
  const marker = join(root, "builder-marker.json")
  const copyMarker = join(root, "copy-marker.txt")
  try {
    const version = await withEnv(
      {
        RELAY_BUILD_VERSION: "2026-01-02-ABCDEF123456",
        PACKAGE_APP_FAKE_MARKER: marker,
        PACKAGE_APP_FAKE_COPY_MARKER: copyMarker,
        PACKAGE_APP_FAKE_EXIT: "0",
      },
      () => packageApp(root),
    )
    assert.equal(version, "2026.01.02-abcdef")
    const seen = JSON.parse(await readFile(marker, "utf8"))
    assert.ok(seen.argv.includes("--publish"))
    assert.equal(seen.argv[seen.argv.indexOf("--publish") + 1], "never")
    assert.ok(seen.argv.includes("-c.extraMetadata.version=2026.01.02-abcdef"))
    assert.equal(seen.versionDuringRun, "2026.01.02-abcdef")
    assert.equal(await readFile(copyMarker, "utf8"), "copied\n")
    assert.equal(await readFile(join(root, "package.json"), "utf8"), original)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("packageApp restores package.json and skips the copy step when electron-builder fails", async () => {
  const { root, original } = await fixture()
  const marker = join(root, "builder-marker.json")
  const copyMarker = join(root, "copy-marker.txt")
  try {
    await withEnv(
      {
        RELAY_BUILD_VERSION: "2026-01-02-ABCDEF123456",
        PACKAGE_APP_FAKE_MARKER: marker,
        PACKAGE_APP_FAKE_COPY_MARKER: copyMarker,
        PACKAGE_APP_FAKE_EXIT: "3",
      },
      async () => {
        await assert.rejects(packageApp(root), /exited with 3/)
      },
    )
    assert.equal(await readFile(join(root, "package.json"), "utf8"), original)
    await assert.rejects(readFile(copyMarker, "utf8"))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
