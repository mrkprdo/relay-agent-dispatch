import assert from "node:assert/strict"
import { afterEach, beforeEach, test } from "node:test"
import { downloadBlob } from "./download"

interface FakeAnchor {
  href: string
  download: string
  clickCalls: number
  removeCalls: number
  clickError: Error | null
  click: () => void
  remove: () => void
}

function makeFakeAnchor(): FakeAnchor {
  const anchor: FakeAnchor = {
    href: "",
    download: "",
    clickCalls: 0,
    removeCalls: 0,
    clickError: null,
    click: () => {
      anchor.clickCalls += 1
      if (anchor.clickError) throw anchor.clickError
    },
    remove: () => {
      anchor.removeCalls += 1
    },
  }
  return anchor
}

const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL
const documentSlot = globalThis as { document?: Document }
const hadDocument = "document" in globalThis
const originalDocument = documentSlot.document

const fakeUrl = "blob:relay-test-url"
let fakeAnchor: FakeAnchor = makeFakeAnchor()
let appended: unknown[] = []
let createdTags: string[] = []
let capturedBlob: Blob | null = null
let revokedURLs: string[] = []
let objectURLCalls = 0

function installStubs(): void {
  fakeAnchor = makeFakeAnchor()
  appended = []
  createdTags = []
  capturedBlob = null
  revokedURLs = []
  objectURLCalls = 0
  documentSlot.document = {
    createElement: (tag: string) => {
      createdTags.push(tag)
      return fakeAnchor
    },
    body: {
      appendChild: (node: unknown) => {
        appended.push(node)
      },
    },
  } as unknown as Document
  URL.createObjectURL = (blob: Blob | MediaSource) => {
    objectURLCalls += 1
    capturedBlob = blob as Blob
    return fakeUrl
  }
  URL.revokeObjectURL = (url: string) => {
    revokedURLs.push(url)
  }
}

beforeEach(installStubs)

afterEach(() => {
  URL.createObjectURL = originalCreateObjectURL
  URL.revokeObjectURL = originalRevokeObjectURL
  if (hadDocument) {
    documentSlot.document = originalDocument as Document
  } else {
    delete documentSlot.document
  }
})

test("string input becomes a text/plain Blob downloaded through a clicked anchor", async () => {
  downloadBlob("hello relay", "notes.txt")
  assert.ok(capturedBlob, "expected createObjectURL to receive a blob")
  assert.equal(capturedBlob.type, "text/plain;charset=utf-8")
  assert.equal(await capturedBlob.text(), "hello relay")
  assert.equal(objectURLCalls, 1)
  assert.deepEqual(createdTags, ["a"])
  assert.deepEqual(appended, [fakeAnchor])
  assert.equal(fakeAnchor.href, fakeUrl)
  assert.equal(fakeAnchor.download, "notes.txt")
  assert.equal(fakeAnchor.clickCalls, 1)
  assert.equal(fakeAnchor.removeCalls, 1)
  assert.deepEqual(revokedURLs, [fakeUrl])
})

test("Blob input is passed through to createObjectURL unchanged", async () => {
  const blob = new Blob(["{}"], { type: "application/json" })
  downloadBlob(blob, "data.json")
  assert.equal(capturedBlob, blob)
  assert.equal(objectURLCalls, 1)
  assert.equal(fakeAnchor.download, "data.json")
  assert.equal(fakeAnchor.href, fakeUrl)
  assert.equal(fakeAnchor.clickCalls, 1)
  assert.equal(fakeAnchor.removeCalls, 1)
  assert.deepEqual(revokedURLs, [fakeUrl])
})

test("the anchor is removed and the URL revoked even when click throws", () => {
  fakeAnchor.clickError = new Error("click failed")
  assert.throws(() => downloadBlob("payload", "boom.txt"), { message: "click failed" })
  assert.equal(fakeAnchor.clickCalls, 1)
  assert.equal(fakeAnchor.removeCalls, 1)
  assert.deepEqual(revokedURLs, [fakeUrl])
  assert.deepEqual(appended, [fakeAnchor])
})
