import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createServer } from "node:net"
import { test } from "node:test"
import {
  PREFERRED_SERVER_PORT,
  isPortAvailable,
  parseRememberedPort,
  selectServerPort,
} from "./server-port"

test("preferred port constant is 4310", () => {
  assert.equal(PREFERRED_SERVER_PORT, 4310)
})

test("returns the preferred port when it is available without finding an ephemeral port", async () => {
  let ephemeralCalled = false
  const probed: Array<[number, string]> = []
  const port = await selectServerPort({
    preferredPort: PREFERRED_SERVER_PORT,
    isAvailable: async (candidate, host) => {
      probed.push([candidate, host])
      return true
    },
    findFreePort: async () => {
      ephemeralCalled = true
      return 54321
    },
  })
  assert.equal(port, PREFERRED_SERVER_PORT)
  assert.deepEqual(probed, [[PREFERRED_SERVER_PORT, "127.0.0.1"]])
  assert.equal(ephemeralCalled, false)
})

test("main keeps one renderer origin across launches", () => {
  const source = readFileSync(new URL("./main.ts", import.meta.url), "utf8")
  assert.match(
    source,
    /preferredPort: rememberedPort\(\)/,
    "main must prefer the remembered port so the renderer origin (and its localStorage preferences) stays stable",
  )
  assert.doesNotMatch(source, /preferEphemeral/)
})

test("parseRememberedPort accepts only real port numbers", () => {
  assert.equal(parseRememberedPort(null), null)
  assert.equal(parseRememberedPort(""), null)
  assert.equal(parseRememberedPort("4310"), 4310)
  assert.equal(parseRememberedPort(" 54321\n"), 54321)
  assert.equal(parseRememberedPort("0"), null)
  assert.equal(parseRememberedPort("65536"), null)
  assert.equal(parseRememberedPort("12.5"), null)
  assert.equal(parseRememberedPort("not-a-port"), null)
})

test("falls back to an ephemeral port when the preferred port is occupied", async () => {
  const port = await selectServerPort({
    preferredPort: PREFERRED_SERVER_PORT,
    isAvailable: async () => false,
    findFreePort: async () => 54321,
  })
  assert.equal(port, 54321)
})

test("falls back to a different bindable port when a real ephemeral preferred port is occupied", async () => {
  const holder = createServer()
  await new Promise<void>((resolvePromise, reject) => {
    holder.once("error", reject)
    holder.listen(0, "127.0.0.1", () => resolvePromise())
  })
  try {
    const address = holder.address()
    assert.ok(typeof address === "object" && address !== null)
    const preferred = address.port
    assert.equal(await isPortAvailable(preferred), false)
    const port = await selectServerPort({ preferredPort: preferred })
    assert.notEqual(port, preferred)
    assert.ok(port > 0)
    assert.equal(await isPortAvailable(port), true)
  } finally {
    await new Promise<void>((resolvePromise) => holder.close(() => resolvePromise()))
  }
})
