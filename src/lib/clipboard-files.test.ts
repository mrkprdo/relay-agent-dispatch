import assert from "node:assert/strict"
import test from "node:test"
import { filesFromClipboard, pastedFileName, type ClipboardItemLike } from "./clipboard-files"

function makeFile(name: string, type = "image/png"): File {
  return new File(["content"], name, { type })
}

test("returns files from data.files and ignores items to avoid duplicates", () => {
  const file = makeFile("screenshot.png")
  const other = makeFile("other.png")
  const result = filesFromClipboard({
    files: [file],
    items: [
      { kind: "file", type: "image/png", getAsFile: () => file },
      { kind: "file", type: "image/png", getAsFile: () => other },
    ],
  })
  assert.deepEqual(result, [file])
})

test("falls back to file-kind items when files is empty, skipping text and nulls", () => {
  const first = makeFile("first.png")
  const second = makeFile("second.jpg", "image/jpeg")
  const items: ClipboardItemLike[] = [
    { kind: "string", type: "text/plain", getAsFile: () => first },
    { kind: "file", type: "image/png", getAsFile: () => null },
    { kind: "file", type: "image/png" },
    { kind: "file", type: "image/png", getAsFile: () => first },
    { kind: "string", type: "text/html", getAsFile: () => second },
    { kind: "file", type: "image/jpeg", getAsFile: () => second },
  ]
  assert.deepEqual(filesFromClipboard({ files: [], items }), [first, second])
  assert.deepEqual(filesFromClipboard({ files: null, items }), [first, second])
})

test("returns an empty list for null, undefined, and text-only clipboard data", () => {
  assert.deepEqual(filesFromClipboard(null), [])
  assert.deepEqual(filesFromClipboard(undefined), [])
  assert.deepEqual(filesFromClipboard({}), [])
  assert.deepEqual(filesFromClipboard({ files: null, items: null }), [])
  assert.deepEqual(filesFromClipboard({ files: [], items: [] }), [])
  assert.deepEqual(
    filesFromClipboard({
      items: [
        { kind: "string", type: "text/plain", getAsFile: () => makeFile("ignored.png") },
        { kind: "string", type: "text/html" },
      ],
    }),
    [],
  )
})

test("keeps a real file name unchanged", () => {
  assert.equal(
    pastedFileName({ name: "my screenshot.png", type: "image/png" }, 0, 123),
    "my screenshot.png",
  )
  assert.equal(pastedFileName(makeFile("photo.jpg", "image/jpeg"), 2, 123), "photo.jpg")
})

test("synthesizes screenshot names for unnamed images by mime type", () => {
  assert.equal(
    pastedFileName({ name: "", type: "image/png" }, 0, 456),
    "screenshot-456-1.png",
  )
  assert.equal(
    pastedFileName({ name: "   ", type: "image/jpeg" }, 0, 456),
    "screenshot-456-1.jpg",
  )
  assert.equal(
    pastedFileName({ name: "", type: "image/webp" }, 0, 456),
    "screenshot-456-1.webp",
  )
  assert.equal(
    pastedFileName({ name: "", type: "image/gif" }, 0, 456),
    "screenshot-456-1.gif",
  )
  assert.equal(
    pastedFileName({ name: "", type: "image/svg+xml" }, 0, 456),
    "screenshot-456-1.svg",
  )
})

test("sanitizes weird mime subtypes without separators or traversal", () => {
  const weird = pastedFileName({ name: "", type: "application/vnd.example+thing" }, 0, 789)
  assert.equal(weird, "pasted-file-789-1.vndexamplething")
  assert.equal(weird.includes("/"), false)
  assert.equal(weird.includes("\\"), false)
  assert.equal(weird.includes(".."), false)
  const traversal = pastedFileName({ name: "", type: "image/../evil" }, 0, 789)
  assert.equal(traversal, "screenshot-789-1.bin")
  assert.equal(traversal.includes(".."), false)
  assert.equal(
    pastedFileName({ name: "", type: "application/pdf" }, 0, 789),
    "pasted-file-789-1.pdf",
  )
})

test("falls back to bin for an empty type and differentiates by index", () => {
  assert.equal(pastedFileName({ name: "", type: "" }, 0, 321), "pasted-file-321-1.bin")
  assert.equal(pastedFileName({ type: undefined }, 0, 321), "pasted-file-321-1.bin")
  const first = pastedFileName({ name: "", type: "image/png" }, 0, 321)
  const second = pastedFileName({ name: "", type: "image/png" }, 1, 321)
  assert.equal(first, "screenshot-321-1.png")
  assert.equal(second, "screenshot-321-2.png")
  assert.notEqual(first, second)
})
