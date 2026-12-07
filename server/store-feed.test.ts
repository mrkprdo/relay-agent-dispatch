import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

test("update feed settings survive a reload and are normalized", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-store-feed-"))
  process.env.RELAY_DATA_DIR = dataDir
  const statePath = join(dataDir, "state.json")
  await writeFile(
    statePath,
    JSON.stringify({
      settings: {
        updateFeedType: "remote",
        updateFeedDir: "  D:\\updates\\feed  ",
        updateFeedUrl: "https://example.com/feed///",
      },
    }),
    "utf8",
  )
  const { Store } = await import("./store")
  const store = await Store.load()
  assert.equal(store.settings.updateFeedType, "remote")
  assert.equal(store.settings.updateFeedDir, "D:\\updates\\feed")
  assert.equal(store.settings.updateFeedUrl, "https://example.com/feed")
  assert.equal(store.toPublic().settings.updateFeedType, "remote")

  await writeFile(statePath, JSON.stringify({ settings: {} }), "utf8")
  const reloaded = await Store.load()
  assert.equal(reloaded.settings.updateFeedType, "local")
  assert.equal(reloaded.settings.updateFeedDir, "")
  assert.equal(reloaded.settings.updateFeedUrl, "")

  await rm(dataDir, { recursive: true, force: true })
})
