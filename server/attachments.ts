import { mkdir, readFile, readdir, rm, rmdir, stat, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_TOTAL_ATTACHMENT_BYTES,
  type AttachmentInput,
  type TaskAttachment,
} from "../shared/types"
import { DATA_DIR, newID } from "./store"

export interface PreparedAttachment {
  meta: TaskAttachment
  data: string
}

export interface PromptFileArg {
  uri: string
  name: string
}

const SAFE_ID = /^[A-Za-z0-9_-]+$/
const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function attachmentDir(taskID: string): string {
  if (!SAFE_ID.test(taskID)) throw new Error("Invalid job id for attachments")
  return join(DATA_DIR, "attachments", taskID)
}

export function attachmentFilePath(taskID: string, attachmentID: string): string {
  if (!SAFE_ID.test(attachmentID)) throw new Error("Invalid attachment id")
  return resolve(attachmentDir(taskID), attachmentID)
}

export async function readAttachmentFile(
  taskID: string,
  attachmentID: string,
): Promise<Buffer | null> {
  if (!SAFE_ID.test(taskID) || !SAFE_ID.test(attachmentID)) return null
  try {
    return await readFile(attachmentFilePath(taskID, attachmentID))
  } catch {
    return null
  }
}

export interface AttachmentCleanupOptions {
  minAgeMs?: number
}

export interface AttachmentCleanupResult {
  filesRemoved: number
  bytesRemoved: number
  dirsRemoved: number
}

export async function cleanupOrphanAttachments(
  referenced: ReadonlySet<string>,
  opts: AttachmentCleanupOptions = {},
): Promise<AttachmentCleanupResult> {
  const result: AttachmentCleanupResult = { filesRemoved: 0, bytesRemoved: 0, dirsRemoved: 0 }
  const minAgeMs = opts.minAgeMs ?? 60000
  const root = join(DATA_DIR, "attachments")
  let taskDirs
  try {
    taskDirs = await readdir(root, { withFileTypes: true })
  } catch {
    return result
  }
  const now = Date.now()
  for (const taskDir of taskDirs) {
    if (!taskDir.isDirectory() || !SAFE_ID.test(taskDir.name)) continue
    const dirPath = join(root, taskDir.name)
    let entries
    try {
      entries = await readdir(dirPath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile() || !SAFE_ID.test(entry.name)) continue
      if (referenced.has(`${taskDir.name}/${entry.name}`)) continue
      const filePath = join(dirPath, entry.name)
      let info
      try {
        info = await stat(filePath)
      } catch {
        continue
      }
      if (!info.isFile()) continue
      if (now - info.mtimeMs < minAgeMs) continue
      try {
        await rm(filePath, { force: false })
      } catch {
        continue
      }
      result.filesRemoved += 1
      result.bytesRemoved += info.size
    }
    try {
      const remaining = await readdir(dirPath)
      if (remaining.length === 0) {
        await rmdir(dirPath)
        result.dirsRemoved += 1
      }
    } catch {
      continue
    }
  }
  return result
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") return ""
  const base = value.split(/[\\/]/).at(-1) ?? ""
  return base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200)
}

function cleanMime(value: unknown): string {
  if (typeof value !== "string") return "application/octet-stream"
  const mime = value.trim().toLowerCase().slice(0, 120)
  return MIME_PATTERN.test(mime) ? mime : "application/octet-stream"
}

export function prepareAttachments(input: unknown): PreparedAttachment[] {
  if (input === undefined || input === null) return []
  if (!Array.isArray(input)) throw new Error("Attachments must be a list of files")
  if (input.length > MAX_ATTACHMENTS) {
    throw new Error(`Attach at most ${MAX_ATTACHMENTS} files`)
  }
  const prepared: PreparedAttachment[] = []
  let total = 0
  for (const entry of input as AttachmentInput[]) {
    if (!entry || typeof entry !== "object") throw new Error("Each attachment must be a file")
    const name = cleanName(entry.name)
    if (!name) throw new Error("Each attachment needs a file name")
    if (typeof entry.data !== "string" || !entry.data.trim()) {
      throw new Error(`Attachment ${name} is empty`)
    }
    const bytes = Buffer.from(entry.data.replace(/\s+/g, ""), "base64")
    if (bytes.length === 0) throw new Error(`Attachment ${name} is empty`)
    if (bytes.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachment ${name} is ${formatBytes(bytes.length)}; the limit is ${formatBytes(MAX_ATTACHMENT_BYTES)} per file`,
      )
    }
    total += bytes.length
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachments total more than ${formatBytes(MAX_TOTAL_ATTACHMENT_BYTES)}; remove some files`,
      )
    }
    prepared.push({
      meta: {
        id: newID("att"),
        name,
        mime: cleanMime(entry.mime),
        size: bytes.length,
      },
      data: bytes.toString("base64"),
    })
  }
  return prepared
}

export function toPromptFile(attachment: PreparedAttachment): PromptFileArg {
  return {
    uri: `data:${attachment.meta.mime};base64,${attachment.data}`,
    name: attachment.meta.name,
  }
}

export async function saveAttachments(
  taskID: string,
  prepared: PreparedAttachment[],
): Promise<void> {
  if (prepared.length === 0) return
  const dir = attachmentDir(taskID)
  await mkdir(dir, { recursive: true })
  for (const attachment of prepared) {
    await writeFile(
      attachmentFilePath(taskID, attachment.meta.id),
      Buffer.from(attachment.data, "base64"),
    )
  }
}

export async function removeAttachmentFile(taskID: string, attachmentID: string): Promise<void> {
  if (!SAFE_ID.test(attachmentID)) return
  await rm(attachmentFilePath(taskID, attachmentID), { force: true }).catch(() => undefined)
}

export async function deleteTaskAttachments(taskID: string): Promise<void> {
  if (!SAFE_ID.test(taskID)) return
  await rm(attachmentDir(taskID), { recursive: true, force: true })
}

export async function readPromptFiles(
  taskID: string,
  attachments: TaskAttachment[],
): Promise<{ files: PromptFileArg[]; missing: string[] }> {
  const files: PromptFileArg[] = []
  const missing: string[] = []
  for (const attachment of attachments) {
    const bytes = await readAttachmentFile(taskID, attachment.id)
    if (bytes === null) {
      missing.push(attachment.name)
      continue
    }
    files.push({
      uri: `data:${attachment.mime};base64,${bytes.toString("base64")}`,
      name: attachment.name,
    })
  }
  return { files, missing }
}
