import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import test from "node:test"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { MANUAL_SECTION_IDS, MANUAL_SECTIONS } from "./content"

const PINNED_IDS = [
  "what-why-how",
  "getting-started",
  "projects",
  "new-job",
  "queue",
  "job-detail",
  "follow-up-retry-fork",
  "permissions-questions",
  "settings",
  "git",
  "terminal",
  "telegram",
  "attachments",
  "shortcuts",
  "safety-data",
  "troubleshooting",
]

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, "..", "..")

test("manual sections have unique ids and cover every pinned id", () => {
  const ids = MANUAL_SECTIONS.map((section) => section.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of PINNED_IDS) {
    assert.ok(ids.includes(id), `missing manual section ${id}`)
    assert.ok(MANUAL_SECTION_IDS.includes(id as never), `missing id ${id}`)
  }
  assert.deepEqual([...MANUAL_SECTION_IDS].sort(), [...PINNED_IDS].sort())
})

test("every section names a real exported component in its file", () => {
  for (const section of MANUAL_SECTIONS) {
    assert.ok(section.title.trim().length > 0, `${section.id} title`)
    assert.ok(section.component.trim().length > 0, `${section.id} component`)
    assert.ok(section.paragraphs.length > 0, `${section.id} paragraphs`)
    for (const paragraph of section.paragraphs) {
      assert.ok(paragraph.trim().length > 0, `${section.id} paragraph`)
    }
    if (section.bullets) {
      assert.ok(section.bullets.length > 0, `${section.id} bullets`)
      for (const bullet of section.bullets) {
        assert.ok(bullet.trim().length > 0, `${section.id} bullet`)
      }
    }
    const path = join(root, section.file)
    assert.ok(existsSync(path), `${section.id} file ${section.file} exists`)
    const source = readFileSync(path, "utf8")
    const named = [
      `export function ${section.component}`,
      `export default function ${section.component}`,
      `export const ${section.component}`,
    ]
    assert.ok(
      named.some((text) => source.includes(text)),
      `${section.id} file ${section.file} exports ${section.component}`,
    )
  }
})

test("docs describe git auto-init and missing-git guidance without stale repository wording", () => {
  const readme = readFileSync(join(root, "README.md"), "utf8")
  const manual = readFileSync(join(here, "content.ts"), "utf8")
  for (const text of [readme, manual]) {
    assert.match(text, /Git is not installed or not on PATH/)
    assert.match(text, /Initialized a git repository in/)
    assert.match(text, /initial commit/)
    assert.match(text, /Quick shots (also initialize|initialize a plain folder)/)
    assert.doesNotMatch(
      text,
      /initialize one first|Pick a repository|must be a git repository/i,
    )
  }
})

test("TaskDetail shows follow-up-retry-fork help only", () => {
  const source = readFileSync(
    join(root, "src", "components", "TaskDetail.tsx"),
    "utf8",
  )
  assert.equal(
    (source.match(/docs\s*=\s*["']follow-up-retry-fork["']/g) ?? []).length,
    1,
  )
  assert.equal(
    (source.match(/docs\s*=\s*["']job-detail["']/g) ?? []).length,
    0,
  )
})

test("every docs= topic referenced in the UI exists in the manual", () => {
  const known = new Set(MANUAL_SECTIONS.map((section) => section.id))
  const componentDir = join(root, "src", "components")
  const componentFiles = readdirSync(componentDir)
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => join(componentDir, name))
  const files = [join(root, "src", "App.tsx"), ...componentFiles]
  const pattern = /docs\s*=\s*(?:\{\s*)?["']([^"']+)["']/g
  for (const file of files) {
    const source = readFileSync(file, "utf8")
    for (const match of source.matchAll(pattern)) {
      assert.ok(
        known.has(match[1] ?? ""),
        `${file} references unknown manual topic ${match[1] ?? ""}`,
      )
    }
  }
})
