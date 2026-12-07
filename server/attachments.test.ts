import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { isPreviewableImage, PREVIEWABLE_IMAGE_MIMES } from "../shared/types"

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

test("previewable image helper matches the image mime set", () => {
  assert.deepEqual([...PREVIEWABLE_IMAGE_MIMES], [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/bmp",
    "image/svg+xml",
  ])
  assert.equal(isPreviewableImage("image/png"), true)
  assert.equal(isPreviewableImage(" IMAGE/JPEG "), true)
  assert.equal(isPreviewableImage("image/webp;charset=binary"), true)
  assert.equal(isPreviewableImage("image/svg+xml; charset=utf-8"), true)
  assert.equal(isPreviewableImage("text/plain"), false)
  assert.equal(isPreviewableImage("application/pdf"), false)
  assert.equal(isPreviewableImage(""), false)
  assert.equal(isPreviewableImage(null), false)
  assert.equal(isPreviewableImage(undefined), false)
})

test("saved attachment files round-trip and traversal ids are rejected", async () => {
  const { DATA_DIR } = await import("./store")
  const { attachmentFilePath, prepareAttachments, readAttachmentFile, saveAttachments } =
    await import("./attachments")
  const taskID = "tsk_readback1"
  try {
    const prepared = prepareAttachments([
      {
        name: "shot.png",
        mime: "image/png",
        data: Buffer.from("png-bytes").toString("base64"),
      },
    ])
    const attachmentID = prepared[0]?.meta.id ?? ""
    await saveAttachments(taskID, prepared)
    assert.equal(
      attachmentFilePath(taskID, attachmentID),
      join(DATA_DIR, "attachments", taskID, attachmentID),
    )
    assert.deepEqual(
      await readAttachmentFile(taskID, attachmentID),
      Buffer.from("png-bytes"),
    )
    assert.equal(await readAttachmentFile(taskID, "../evil"), null)
    assert.equal(await readAttachmentFile(taskID, "a/b"), null)
    assert.equal(await readAttachmentFile(taskID, "att_foo.txt"), null)
    assert.equal(await readAttachmentFile("../evil", attachmentID), null)
    assert.equal(await readAttachmentFile("a/b", attachmentID), null)
    assert.equal(await readAttachmentFile(taskID, "att_missing"), null)
    assert.throws(() => attachmentFilePath(taskID, "../evil"))
    assert.throws(() => attachmentFilePath(taskID, "a/b"))
    assert.throws(() => attachmentFilePath(taskID, "att_foo.txt"))
    assert.throws(() => attachmentFilePath("../evil", attachmentID))
  } finally {
    await rm(join(DATA_DIR, "attachments", taskID), { recursive: true, force: true })
  }
})

test("orphan attachment cleanup respects references, age, and safe names", async () => {
  const { DATA_DIR } = await import("./store")
  const { cleanupOrphanAttachments } = await import("./attachments")
  const root = join(DATA_DIR, "attachments")
  const exists = async (path: string): Promise<boolean> => {
    try {
      await stat(path)
      return true
    } catch {
      return false
    }
  }
  const old = new Date(Date.now() - 120000)
  try {
    await rm(root, { recursive: true, force: true })
    await mkdir(join(root, "tsk_keep"), { recursive: true })
    await mkdir(join(root, "tsk_orphan"), { recursive: true })
    await mkdir(join(root, "tsk_fresh"), { recursive: true })
    await mkdir(join(root, "tsk_named"), { recursive: true })
    await mkdir(join(root, "bad.dir"), { recursive: true })
    await writeFile(join(root, "tsk_keep", "att_keep1"), "keep")
    await writeFile(join(root, "tsk_orphan", "att_old1"), "old-bytes")
    await writeFile(join(root, "tsk_fresh", "att_fresh1"), "fresh")
    await writeFile(join(root, "tsk_named", "file.txt"), "named")
    await writeFile(join(root, "bad.dir", "att_x1"), "evil")
    await utimes(join(root, "tsk_keep", "att_keep1"), old, old)
    await utimes(join(root, "tsk_orphan", "att_old1"), old, old)
    await utimes(join(root, "tsk_named", "file.txt"), old, old)
    await utimes(join(root, "bad.dir", "att_x1"), old, old)

    const referenced = new Set(["tsk_keep/att_keep1"])
    const first = await cleanupOrphanAttachments(referenced)
    assert.deepEqual(first, { filesRemoved: 1, bytesRemoved: 9, dirsRemoved: 1 })
    assert.equal(await exists(join(root, "tsk_keep", "att_keep1")), true)
    assert.equal(await exists(join(root, "tsk_orphan", "att_old1")), false)
    assert.equal(await exists(join(root, "tsk_orphan")), false)
    assert.equal(await exists(join(root, "tsk_fresh", "att_fresh1")), true)
    assert.equal(await exists(join(root, "tsk_named", "file.txt")), true)
    assert.equal(await exists(join(root, "bad.dir", "att_x1")), true)

    const second = await cleanupOrphanAttachments(referenced, { minAgeMs: 0 })
    assert.deepEqual(second, { filesRemoved: 1, bytesRemoved: 5, dirsRemoved: 1 })
    assert.equal(await exists(join(root, "tsk_keep", "att_keep1")), true)
    assert.equal(await exists(join(root, "tsk_fresh", "att_fresh1")), false)
    assert.equal(await exists(join(root, "tsk_fresh")), false)
    assert.equal(await exists(join(root, "tsk_named", "file.txt")), true)
    assert.equal(await exists(join(root, "bad.dir", "att_x1")), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
