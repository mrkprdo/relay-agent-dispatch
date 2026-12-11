import assert from "node:assert/strict"
import { createServer } from "node:net"
import { test } from "node:test"
import {
  PREFERRED_SERVER_PORT,
  isPortAvailable,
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

test("uses an ephemeral port without probing the preferred port when preferEphemeral is set", async () => {
  let probed = false
  const port = await selectServerPort({
    preferredPort: PREFERRED_SERVER_PORT,
    preferEphemeral: true,
    isAvailable: async () => {
      probed = true
      return true
    },
    findFreePort: async () => 54321,
  })
  assert.equal(port, 54321)
  assert.equal(probed, false)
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
