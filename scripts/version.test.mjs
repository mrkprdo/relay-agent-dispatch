import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import {
  currentBuildVersion,
  displayVersion,
  headCommitHash,
  makeBuildVersion,
  makeDisplayVersion,
  normalizeVersion,
  shortHash,
  toDisplayVersion,
} from "./version.mjs"

const scriptPath = fileURLToPath(new URL("./version.mjs", import.meta.url))
const fixedDate = new Date(Date.UTC(2026, 0, 2, 3, 4, 5))
const fullHash = "ABCDEF1234567890abcdef1234567890abcdef12"

function utcDatePart(date) {
  const year = String(date.getUTCFullYear()).padStart(4, "0")
  const month = String(date.getUTCMonth() + 1).padStart(2, "0")
  const day = String(date.getUTCDate()).padStart(2, "0")
  return `${year}.${month}.${day}`
}

async function plainFixture(packageVersion) {
  const root = await mkdtemp(join(tmpdir(), "relay-version-plain-"))
  if (packageVersion !== undefined)
    await writeFile(
      join(root, "package.json"),
      `${JSON.stringify({ version: packageVersion }, null, 2)}\n`,
      "utf8",
    )
  return root
}

async function gitFixture() {
  const root = await mkdtemp(join(tmpdir(), "relay-version-git-"))
  const options = { cwd: root, encoding: "utf8", windowsHide: true }
  execFileSync("git", ["init"], options)
  execFileSync("git", ["config", "user.email", "test@example.com"], options)
  execFileSync("git", ["config", "user.name", "Test"], options)
  await writeFile(join(root, "README.md"), "init\n", "utf8")
  execFileSync("git", ["add", "."], options)
  execFileSync("git", ["commit", "-m", "init"], options)
  const head = execFileSync("git", ["rev-parse", "HEAD"], options).trim()
  return { root, head }
}

test("makeBuildVersion gives UTC date and first six hash chars in semver form", () => {
  assert.equal(makeBuildVersion(fixedDate, fullHash), "2026.01.02-abcdef")
  assert.equal(makeBuildVersion("2026-12-10T23:59:00Z", fullHash), "2026.12.10-abcdef")
})

test("displayVersion gives YYYY-MM-DD-HHHHHH form", () => {
  assert.equal(makeDisplayVersion(fixedDate, fullHash), "2026-01-02-abcdef")
  assert.equal(displayVersion("2026.01.02-abcdef"), "2026-01-02-abcdef")
  assert.equal(displayVersion(fixedDate, fullHash), "2026-01-02-abcdef")
  assert.equal(toDisplayVersion("2026.01.02-ABCDEF123"), "2026-01-02-abcdef")
  assert.equal(displayVersion("0.0.0-unknown"), "0.0.0-unknown")
})

test("normalizeVersion changes display form to semver form", () => {
  assert.equal(normalizeVersion("2026-01-02-ABCDEF123"), "2026.01.02-abcdef")
  assert.equal(normalizeVersion("2026.01.02-ABCDEF123"), "2026.01.02-abcdef")
  assert.equal(normalizeVersion("2026-01-02-unknown"), "2026.01.02-unknown")
  assert.equal(normalizeVersion("0.1.0"), "0.1.0")
  assert.equal(normalizeVersion("0.0.0-unknown"), "0.0.0-unknown")
  assert.equal(normalizeVersion(""), "0.0.0-unknown")
  assert.equal(normalizeVersion(null), "0.0.0-unknown")
})

test("shortHash gives first six hash chars in lower case", () => {
  assert.equal(shortHash(fullHash), "abcdef")
  assert.equal(shortHash("ABCDEF123"), "abcdef")
  assert.equal(shortHash("unknown"), "unknown")
})

test("invalid hash gives unknown hash segment", () => {
  for (const value of ["", "xyz123", "abc", "zzzzzz", null, undefined, 123]) {
    assert.equal(shortHash(value), "unknown")
    assert.equal(makeBuildVersion(fixedDate, value), "2026.01.02-unknown")
    assert.equal(makeDisplayVersion(fixedDate, value), "2026-01-02-unknown")
  }
  assert.throws(() => makeBuildVersion("not-a-date", fullHash), TypeError)
})

test("currentBuildVersion prefers git HEAD over env version and package version", async () => {
  const { root, head } = await gitFixture()
  try {
    await writeFile(
      join(root, "package.json"),
      `${JSON.stringify({ version: "9.9.9" }, null, 2)}\n`,
      "utf8",
    )
    assert.equal(headCommitHash(root), head)
    assert.equal(
      currentBuildVersion(
        root,
        { RELAY_BUILD_VERSION: "2020-01-01-ffffff" },
        { date: fixedDate },
      ),
      makeBuildVersion(fixedDate, head),
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("currentBuildVersion uses env version when git HEAD is absent", async () => {
  const root = await plainFixture("9.9.9")
  try {
    assert.equal(headCommitHash(root), null)
    assert.equal(
      currentBuildVersion(root, { RELAY_BUILD_VERSION: "2026-01-02-ABCDEF123" }),
      "2026.01.02-abcdef",
    )
    assert.equal(
      currentBuildVersion(
        root,
        { RELAY_BUILD_VERSION: "abcdef123456" },
        { date: fixedDate },
      ),
      "2026.01.02-abcdef",
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("currentBuildVersion uses package version when git HEAD and env version are absent", async () => {
  const root = await plainFixture("2026-01-02-abcdef")
  try {
    assert.equal(currentBuildVersion(root, {}), "2026.01.02-abcdef")
    assert.equal(
      currentBuildVersion(root, { RELAY_BUILD_VERSION: "  " }),
      "2026.01.02-abcdef",
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }

  const plainRoot = await plainFixture("1.2.3")
  try {
    assert.equal(currentBuildVersion(plainRoot, {}), "1.2.3")
  } finally {
    await rm(plainRoot, { recursive: true, force: true })
  }
})

test("currentBuildVersion gives 0.0.0-unknown when no source gives a version", async () => {
  const root = await plainFixture(undefined)
  try {
    assert.equal(currentBuildVersion(root, {}), "0.0.0-unknown")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("version script prints one git-based version line", async () => {
  const { root, head } = await gitFixture()
  try {
    const before = utcDatePart(new Date())
    const stdout = execFileSync(process.execPath, [scriptPath], {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, RELAY_BUILD_VERSION: "2020-01-01-ffffff" },
    }).trim()
    const after = utcDatePart(new Date())
    const expected = [before, after].map((date) => `${date}-${head.slice(0, 6)}`)
    assert.ok(expected.includes(stdout), `expected ${expected.join(" or ")}, got ${stdout}`)
    assert.equal(stdout.includes("\n"), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
