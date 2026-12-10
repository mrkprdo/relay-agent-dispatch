import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
)

test("package scripts give install steps before test and build steps", () => {
  assert.equal(packageJson.scripts.pretest, "npm install --no-audit --no-fund")
  assert.equal(packageJson.scripts.prebuild, "npm install --no-audit --no-fund")
  assert.ok(packageJson.scripts.test.includes("src/components/MarkdownText.test.ts"))
  assert.ok(packageJson.scripts.test.includes("src/components/SubtaskCard.test.ts"))
  assert.ok(packageJson.scripts.test.includes("src/components/TaskDetail.test.ts"))
  assert.ok(packageJson.scripts.build.includes("tsc -b"))
})
