import assert from "node:assert/strict"
import test from "node:test"
import {
  buildVerificationScope,
  colocatedTestCandidates,
  parseTestScriptFiles,
  verificationScopeLines,
} from "./verification-scope"

const scripts = {
  test: "tsx --test src/components/NewTaskSheet.test.ts src/styles-responsive.test.ts server/git.test.ts",
  typecheck: "tsc -b --pretty false",
  build: "tsc -b && vite build",
  "visual:check": "npm run build && node scripts/visual-check.mjs",
}

test("UI changes run colocated tests and typecheck without the full suite or visual harness", () => {
  const scope = buildVerificationScope({
    changedFiles: [
      "src/components/NewTaskSheet.tsx",
      "src/components/NewTaskSheet.test.ts",
      "src/styles.css",
    ],
    scripts,
    existingTests: [
      "src/components/NewTaskSheet.test.ts",
      "src/styles-responsive.test.ts",
      "server/git.test.ts",
    ],
    brief: "Improve the New jobs Mode dropdown UI to match other dropdown UIs.",
  })
  assert.deepEqual(scope.targetedTests, [
    "src/components/NewTaskSheet.test.ts",
    "src/styles-responsive.test.ts",
  ])
  assert.equal(scope.fullSuiteRecommended, false)
  assert.equal(scope.visualChecksRelevant, false)
  assert.ok(scope.checks.includes("npx tsx --test src/components/NewTaskSheet.test.ts src/styles-responsive.test.ts"))
  assert.ok(scope.checks.includes("npm run typecheck"))
  assert.ok(scope.checks.includes("npm run build"))
  assert.ok(!scope.checks.includes("npm test"))
  assert.ok(!scope.checks.includes("npm run visual:check"))
  assert.ok(scope.notes.some((note) => note.includes("Do not run the full test suite")))
  assert.ok(scope.notes.some((note) => note.includes("Do not run visual or e2e checks")))

  const lines = verificationScopeLines(scope)
  assert.ok(lines[0]?.includes("Verification scope computed by Relay"))
  assert.ok(lines.some((line) => line.includes("npx tsx --test")))
  assert.ok(lines.some((line) => line.includes("Do not run the full test suite")))
})

test("shared changes require the full suite once", () => {
  const scope = buildVerificationScope({
    changedFiles: ["server/git.ts", "server/git.test.ts"],
    scripts,
    existingTests: ["server/git.test.ts"],
    brief: "Fix merge handling.",
  })
  assert.equal(scope.fullSuiteRecommended, true)
  assert.ok(scope.checks.includes("npm test"))
  assert.ok(!scope.checks.some((check) => check.startsWith("npx tsx --test")))
  assert.ok(scope.checks.includes("npm run typecheck"))
  assert.ok(!scope.notes.some((note) => note.includes("Do not run the full test suite")))
})

test("visual checks run only when the brief asks for visual work", () => {
  const scope = buildVerificationScope({
    changedFiles: ["src/components/NewTaskSheet.tsx"],
    scripts,
    existingTests: [],
    brief: "Match the screenshot and responsive layout of the dropdown.",
  })
  assert.equal(scope.visualChecksRelevant, true)
  assert.ok(scope.checks.includes("npm run visual:check"))
  assert.ok(!scope.notes.some((note) => note.includes("Do not run visual or e2e checks")))
})

test("documentation-only changes skip checks and missing mappings ask for the narrowest check", () => {
  const docs = buildVerificationScope({
    changedFiles: ["README.md"],
    scripts,
    existingTests: [],
    brief: "Update README.",
  })
  assert.deepEqual(docs.checks, [])
  assert.equal(docs.fullSuiteRecommended, false)
  assert.ok(docs.notes.some((note) => note.includes("Documentation-only")))

  const unmapped = buildVerificationScope({
    changedFiles: ["src/components/BrandNew.tsx"],
    scripts,
    existingTests: ["server/git.test.ts"],
    brief: "Add a new component.",
  })
  assert.equal(unmapped.fullSuiteRecommended, false)
  assert.deepEqual(unmapped.targetedTests, [])
  assert.ok(unmapped.notes.some((note) => note.includes("No test files map")))
})

test("parses test files from scripts and finds colocated test candidates", () => {
  assert.deepEqual(
    parseTestScriptFiles('tsx --test "src/a.test.ts" server/b.test.mjs scripts/c.test.mjs'),
    ["src/a.test.ts", "server/b.test.mjs", "scripts/c.test.mjs"],
  )
  assert.ok(colocatedTestCandidates("src/components/Thing.tsx").includes("src/components/Thing.test.tsx"))
  assert.ok(colocatedTestCandidates("src/components/Thing.tsx").includes("src/components/Thing.test.ts"))
  assert.deepEqual(verificationScopeLines(undefined), [])
})
