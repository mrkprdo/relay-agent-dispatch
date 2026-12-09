import assert from "node:assert/strict"
import test from "node:test"
import {
  isPreviewableImage,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES,
  PREVIEWABLE_IMAGE_MIMES,
} from "./types"

test("attachment limits are the expected constants", () => {
  assert.equal(MAX_ATTACHMENTS, 10)
  assert.equal(MAX_ATTACHMENT_BYTES, 10 * 1024 * 1024)
  assert.equal(MAX_TOTAL_ATTACHMENT_BYTES, 20 * 1024 * 1024)
  assert.ok(MAX_TOTAL_ATTACHMENT_BYTES > MAX_ATTACHMENT_BYTES)
})

test("previewable image mime list is exact", () => {
  assert.deepEqual([...PREVIEWABLE_IMAGE_MIMES], [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/bmp",
    "image/svg+xml",
  ])
})

test("isPreviewableImage accepts every listed mime", () => {
  for (const mime of PREVIEWABLE_IMAGE_MIMES) {
    assert.equal(isPreviewableImage(mime), true)
  }
})

test("isPreviewableImage strips parameters and normalizes case and whitespace", () => {
  assert.equal(isPreviewableImage("image/png;charset=utf-8"), true)
  assert.equal(isPreviewableImage("image/png ; charset=utf-8"), true)
  assert.equal(isPreviewableImage(" Image/PNG "), true)
  assert.equal(isPreviewableImage("IMAGE/JPEG"), true)
})

test("isPreviewableImage rejects unknown and non-string values", () => {
  assert.equal(isPreviewableImage("application/pdf"), false)
  assert.equal(isPreviewableImage("image/pngx"), false)
  assert.equal(isPreviewableImage("image"), false)
  assert.equal(isPreviewableImage(""), false)
  assert.equal(isPreviewableImage(null), false)
  assert.equal(isPreviewableImage(undefined), false)
  assert.equal(isPreviewableImage(123), false)
  assert.equal(isPreviewableImage({}), false)
  assert.equal(isPreviewableImage([]), false)
})
