import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const source = readFileSync(new URL("./build-electron.mjs", import.meta.url), "utf8")

function buildBlocks() {
  const blocks = []
  let searchFrom = 0
  for (;;) {
    const start = source.indexOf("await build({", searchFrom)
    if (start === -1) return blocks
    const end = source.indexOf("\n})", start)
    assert.ok(end !== -1, "each build options object must close")
    blocks.push(source.slice(start, end))
    searchFrom = end + 1
  }
}

const blocks = buildBlocks()

test("build-electron declares exactly three builds and writes build info last", () => {
  assert.ok(source.includes('import { build } from "esbuild"'))
  assert.ok(source.includes('import { writeBuildInfo } from "./payload-hash.mjs"'))
  assert.equal(blocks.length, 3)
  assert.equal((source.match(/await writeBuildInfo\(process\.cwd\(\)\)/g) ?? []).length, 1)
  assert.ok(
    source.indexOf("await writeBuildInfo(process.cwd())") >
      source.lastIndexOf("await build({"),
    "writeBuildInfo must run after all three builds",
  )
})

test("every build bundles for node22 without sourcemaps", () => {
  for (const block of blocks) {
    assert.ok(block.includes("bundle: true"))
    assert.ok(block.includes('platform: "node"'))
    assert.ok(block.includes('target: "node22"'))
    assert.ok(block.includes("sourcemap: false"))
    assert.ok(block.includes('logLevel: "info"'))
  }
})

test("server bundle is esm with a createRequire banner and keeps node-pty external", () => {
  const [server] = blocks
  assert.ok(server.includes('entryPoints: ["server/index.ts"]'))
  assert.ok(server.includes('outfile: "dist-electron/server.mjs"'))
  assert.ok(server.includes('format: "esm"'))
  assert.ok(
    server.includes(
      "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    ),
  )
  assert.ok(!server.includes('external: ["electron"]'))
  assert.ok(
    server.includes('external: ["node-pty"]'),
    "node-pty is a native module and must stay external",
  )
})

test("main bundle is cjs with electron external", () => {
  const [, main] = blocks
  assert.ok(main.includes('entryPoints: ["electron/main.ts"]'))
  assert.ok(main.includes('outfile: "dist-electron/main.cjs"'))
  assert.ok(main.includes('format: "cjs"'))
  assert.ok(main.includes('external: ["electron"]'))
})

test("preload bundle is cjs with electron external", () => {
  const [, , preload] = blocks
  assert.ok(preload.includes('entryPoints: ["electron/preload.ts"]'))
  assert.ok(preload.includes('outfile: "dist-electron/preload.cjs"'))
  assert.ok(preload.includes('format: "cjs"'))
  assert.ok(preload.includes('external: ["electron"]'))
})
