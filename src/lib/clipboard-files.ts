export interface ClipboardItemLike {
  kind?: string
  type?: string
  getAsFile?: () => File | null
}

export interface ClipboardDataLike {
  files?: ArrayLike<File> | null
  items?: ArrayLike<ClipboardItemLike> | null
}

export function filesFromClipboard(data: ClipboardDataLike | null | undefined): File[] {
  if (!data) return []
  if (data.files && data.files.length > 0) return Array.from(data.files)
  if (!data.items) return []
  const files: File[] = []
  for (let index = 0; index < data.items.length; index += 1) {
    const item = data.items[index]
    if (!item || item.kind !== "file") continue
    const file = item.getAsFile?.()
    if (file) files.push(file)
  }
  return files
}

const extensionByMime: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
}

export function pastedFileName(
  file: { name?: string; type?: string },
  index: number,
  now?: number,
): string {
  if (file.name?.trim()) return file.name
  const mime = ((file.type ?? "").trim().toLowerCase().split(";")[0] ?? "").trim()
  const prefix = mime.startsWith("image/") ? "screenshot" : "pasted-file"
  let ext = "bin"
  const known = extensionByMime[mime]
  if (known) {
    ext = known
  } else {
    const subtype = mime.split("/")[1] ?? ""
    const sanitized = subtype.replace(/[^a-z0-9]/g, "")
    if (sanitized) ext = sanitized
  }
  return `${prefix}-${now ?? Date.now()}-${index + 1}.${ext}`
}
