export interface DiffLine {
  type: "context" | "add" | "del" | "meta"
  text: string
  oldNo: number | null
  newNo: number | null
}

export interface DiffHunk {
  header: string | null
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: DiffLine[]
}

export interface SplitRow {
  oldNo: number | null
  newNo: number | null
  oldText: string | null
  newText: string | null
  kind: "context" | "change" | "add" | "del" | "header"
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

export function parsePatch(patch: string): DiffHunk[] {
  if (!patch) return []
  const hunks: DiffHunk[] = []
  let current: DiffHunk | null = null
  let oldNo = 0
  let newNo = 0
  const rawLines = patch.split("\n")
  for (let rawIndex = 0; rawIndex < rawLines.length; rawIndex += 1) {
    const rawLine = rawLines[rawIndex] ?? ""
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine
    if (line.startsWith("diff --git")) {
      current = null
      continue
    }
    const match = HUNK_HEADER.exec(line)
    if (match) {
      const oldStart = Number(match[1])
      const newStart = Number(match[3])
      current = {
        header: line,
        oldStart,
        oldLines: match[2] === undefined ? 1 : Number(match[2]),
        newStart,
        newLines: match[4] === undefined ? 1 : Number(match[4]),
        lines: [],
      }
      hunks.push(current)
      oldNo = oldStart
      newNo = newStart
      continue
    }
    if (!current) continue
    if (line === "") {
      if (rawIndex === rawLines.length - 1) continue
      current.lines.push({ type: "context", text: "", oldNo, newNo })
      oldNo += 1
      newNo += 1
      continue
    }
    if (line.startsWith("\\")) {
      current.lines.push({ type: "meta", text: line, oldNo: null, newNo: null })
    } else if (line.startsWith("+")) {
      current.lines.push({ type: "add", text: line.slice(1), oldNo: null, newNo })
      newNo += 1
    } else if (line.startsWith("-")) {
      current.lines.push({ type: "del", text: line.slice(1), oldNo, newNo: null })
      oldNo += 1
    } else if (line.startsWith(" ")) {
      current.lines.push({ type: "context", text: line.slice(1), oldNo, newNo })
      oldNo += 1
      newNo += 1
    } else {
      current.lines.push({ type: "meta", text: line, oldNo: null, newNo: null })
    }
  }
  return hunks
}

export function buildSplitRows(hunk: DiffHunk): SplitRow[] {
  const rows: SplitRow[] = []
  if (hunk.header !== null) {
    rows.push({
      oldNo: null,
      newNo: null,
      oldText: hunk.header,
      newText: null,
      kind: "header",
    })
  }
  let index = 0
  while (index < hunk.lines.length) {
    const line = hunk.lines[index]
    if (!line) break
    if (line.type === "meta") {
      rows.push({
        oldNo: null,
        newNo: null,
        oldText: line.text,
        newText: null,
        kind: "header",
      })
      index += 1
      continue
    }
    if (line.type === "context") {
      rows.push({
        oldNo: line.oldNo,
        newNo: line.newNo,
        oldText: line.text,
        newText: line.text,
        kind: "context",
      })
      index += 1
      continue
    }
    if (line.type === "add") {
      rows.push({
        oldNo: null,
        newNo: line.newNo,
        oldText: null,
        newText: line.text,
        kind: "add",
      })
      index += 1
      continue
    }
    const dels: DiffLine[] = []
    while (index < hunk.lines.length && hunk.lines[index]?.type === "del") {
      const delLine = hunk.lines[index]
      if (delLine) dels.push(delLine)
      index += 1
    }
    const adds: DiffLine[] = []
    while (index < hunk.lines.length && hunk.lines[index]?.type === "add") {
      const addLine = hunk.lines[index]
      if (addLine) adds.push(addLine)
      index += 1
    }
    const count = Math.max(dels.length, adds.length)
    for (let offset = 0; offset < count; offset += 1) {
      const delLine = dels[offset]
      const addLine = adds[offset]
      rows.push({
        oldNo: delLine ? delLine.oldNo : null,
        newNo: addLine ? addLine.newNo : null,
        oldText: delLine ? delLine.text : null,
        newText: addLine ? addLine.text : null,
        kind: delLine && addLine ? "change" : delLine ? "del" : "add",
      })
    }
  }
  return rows
}
