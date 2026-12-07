import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

test("attachments are validated, stored, and read back as prompt files", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-attachments-"))
  process.env.RELAY_DATA_DIR = dataDir
  const { prepareAttachments, readPromptFiles, saveAttachments } = await import("./attachments")
  try {
    const prepared = prepareAttachments([
      {
        name: "folder\\error screenshot.png",
        mime: "image/png",
        data: Buffer.from("png-bytes").toString("base64"),
      },
      { name: "notes.txt", mime: "not a mime", data: Buffer.from("hello").toString("base64") },
    ])
    assert.equal(prepared.length, 2)
    assert.equal(prepared[0]?.meta.name, "error screenshot.png")
    assert.equal(prepared[0]?.meta.size, 9)
    assert.equal(prepared[1]?.meta.mime, "application/octet-stream")

    await saveAttachments("tsk_test123", prepared)
    const { files, missing } = await readPromptFiles("tsk_test123", [
      ...prepared.map((item) => item.meta),
      { id: "att_missing", name: "gone.pdf", mime: "application/pdf", size: 3 },
    ])
    assert.deepEqual(missing, ["gone.pdf"])
    assert.equal(files.length, 2)
    assert.equal(files[0]?.name, "error screenshot.png")
    assert.equal(
      files[0]?.uri,
      `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`,
    )
    assert.equal(
      files[1]?.uri,
      `data:application/octet-stream;base64,${Buffer.from("hello").toString("base64")}`,
    )
  } finally {
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})

test("attachment validation rejects oversized and malformed inputs", async () => {
  const { prepareAttachments } = await import("./attachments")
  assert.throws(
    () => prepareAttachments("nope"),
    /Attachments must be a list of files/,
  )
  assert.throws(
    () =>
      prepareAttachments([
        { name: "big.bin", mime: "application/octet-stream", data: Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64") },
      ]),
    /limit is 10\.0 MB per file/,
  )
  assert.throws(
    () => prepareAttachments([{ name: "empty.txt", mime: "text/plain", data: "   " }]),
    /is empty/,
  )
  assert.throws(
    () =>
      prepareAttachments(
        Array.from({ length: 11 }, (_item, index) => ({
          name: `file-${index}.txt`,
          mime: "text/plain",
          data: Buffer.from("x").toString("base64"),
        })),
      ),
    /at most 10 files/i,
  )
  assert.deepEqual(prepareAttachments(undefined), [])
})
