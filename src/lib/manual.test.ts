import assert from "node:assert/strict"
import test from "node:test"
import {
  MANUAL_SEEN_KEY,
  MANUAL_SHOW_ON_STARTUP_KEY,
  manualShowOnStartup,
  markManualSeen,
  setManualShowOnStartup,
  shouldAutoShowManual,
  type ManualStorage,
} from "./manual"

function fakeStorage(initial: Record<string, string> = {}): {
  storage: ManualStorage
  values: Map<string, string>
} {
  const values = new Map<string, string>(Object.entries(initial))
  const storage: ManualStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
  }
  return { storage, values }
}

test("uses the pinned localStorage keys", () => {
  assert.equal(MANUAL_SEEN_KEY, "relay-manual-seen")
  assert.equal(MANUAL_SHOW_ON_STARTUP_KEY, "relay-manual-show-on-startup")
})

test("shows on first launch when unset and unseen", () => {
  const { storage } = fakeStorage()
  assert.equal(shouldAutoShowManual(storage), true)
  assert.equal(manualShowOnStartup(storage), false)
})

test("hides after it has been seen when unset", () => {
  const { storage } = fakeStorage({ [MANUAL_SEEN_KEY]: "1" })
  assert.equal(shouldAutoShowManual(storage), false)
  assert.equal(manualShowOnStartup(storage), false)
})

test("explicit opt-in always shows, even after it has been seen", () => {
  const unseen = fakeStorage({ [MANUAL_SHOW_ON_STARTUP_KEY]: "1" })
  assert.equal(shouldAutoShowManual(unseen.storage), true)
  assert.equal(manualShowOnStartup(unseen.storage), true)
  const seen = fakeStorage({
    [MANUAL_SHOW_ON_STARTUP_KEY]: "1",
    [MANUAL_SEEN_KEY]: "1",
  })
  assert.equal(shouldAutoShowManual(seen.storage), true)
  assert.equal(manualShowOnStartup(seen.storage), true)
})

test("explicit opt-out never shows, even when unseen", () => {
  const unseen = fakeStorage({ [MANUAL_SHOW_ON_STARTUP_KEY]: "0" })
  assert.equal(shouldAutoShowManual(unseen.storage), false)
  assert.equal(manualShowOnStartup(unseen.storage), false)
  const seen = fakeStorage({
    [MANUAL_SHOW_ON_STARTUP_KEY]: "0",
    [MANUAL_SEEN_KEY]: "1",
  })
  assert.equal(shouldAutoShowManual(seen.storage), false)
  assert.equal(manualShowOnStartup(seen.storage), false)
})

test("markManualSeen writes the seen key so the manual shows once", () => {
  const { storage, values } = fakeStorage()
  assert.equal(shouldAutoShowManual(storage), true)
  markManualSeen(storage)
  assert.equal(values.get(MANUAL_SEEN_KEY), "1")
  assert.equal(shouldAutoShowManual(storage), false)
})

test("setManualShowOnStartup writes 1 and 0 to the show key", () => {
  const { storage, values } = fakeStorage()
  setManualShowOnStartup(storage, true)
  assert.equal(values.get(MANUAL_SHOW_ON_STARTUP_KEY), "1")
  assert.equal(manualShowOnStartup(storage), true)
  assert.equal(shouldAutoShowManual(storage), true)
  setManualShowOnStartup(storage, false)
  assert.equal(values.get(MANUAL_SHOW_ON_STARTUP_KEY), "0")
  assert.equal(manualShowOnStartup(storage), false)
  assert.equal(shouldAutoShowManual(storage), false)
})
