export interface VerificationScopeInput {
  changedFiles: string[]
  scripts: Record<string, string>
  existingTests: string[]
  brief: string
}

export interface VerificationScope {
  changedFiles: string[]
  targetedTests: string[]
  checks: string[]
  fullSuiteRecommended: boolean
  visualChecksRelevant: boolean
  notes: string[]
}

const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/i
const STYLE_FILE_PATTERN = /\.(?:css|scss|sass|less)$/i
const UI_FILE_PATTERN = /\.(?:tsx|jsx|css|scss|sass|less|html)$/i
const DOC_FILE_PATTERN = /\.(?:md|mdx|txt|rst)$/i
const SHARED_PATH_PATTERN = /^(?:server|shared|electron|scripts)\//i
const SHARED_FILE_PATTERN =
  /^(?:package\.json|package-lock\.json|tsconfig(?:\..+)?\.json|vite\.config\.[cm]?[jt]s|electron-builder\.ya?ml|makefile)$/i
const STYLE_TEST_PATTERN = /(?:style|styles|theme|responsive|layout|css)/i
const VISUAL_BRIEF_PATTERN = /\b(?:visual|screenshot|screenshots|responsive|layout|overflow|contrast|appearance|pixel)\b/i
const TEST_EXTENSIONS = ["ts", "tsx", "js", "jsx", "mjs", "cjs"]

export function normalizeChangedFiles(files: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of files) {
    const path = raw.trim().replaceAll("\\", "/").replace(/^\.\//, "")
    if (!path || seen.has(path)) continue
    seen.add(path)
    out.push(path)
  }
  return out.sort()
}

export function isTestFile(path: string): boolean {
  return TEST_FILE_PATTERN.test(path)
}

export function parseTestScriptFiles(script: string): string[] {
  const files: string[] = []
  for (const token of script.split(/\s+/)) {
    const clean = token.replaceAll('"', "").replaceAll("'", "")
    if (isTestFile(clean)) files.push(clean.replaceAll("\\", "/"))
  }
  return [...new Set(files)]
}

export function colocatedTestCandidates(path: string): string[] {
  if (isTestFile(path)) return [path]
  const slash = path.lastIndexOf("/")
  const dir = slash >= 0 ? path.slice(0, slash + 1) : ""
  const name = slash >= 0 ? path.slice(slash + 1) : path
  const dot = name.lastIndexOf(".")
  const stem = dot > 0 ? name.slice(0, dot) : name
  return TEST_EXTENSIONS.map((ext) => `${dir}${stem}.test.${ext}`)
}

function testCommand(scripts: Record<string, string>, tests: string[]): string {
  const testScript = scripts.test ?? ""
  if (testScript.includes("tsx") && testScript.includes("--test")) {
    return `npx tsx --test ${tests.join(" ")}`
  }
  if (testScript.includes("vitest")) return `npx vitest run ${tests.join(" ")}`
  if (testScript.includes("jest")) return `npx jest ${tests.join(" ")}`
  if (testScript.includes("node") && testScript.includes("--test")) {
    return `node --test ${tests.join(" ")}`
  }
  return `Run the relevant tests for: ${tests.join(", ")}`
}

export function buildVerificationScope(input: VerificationScopeInput): VerificationScope {
  const changedFiles = normalizeChangedFiles(input.changedFiles)
  const scripts = input.scripts
  const existingTests = [...new Set(input.existingTests.map((path) => path.replaceAll("\\", "/")))]
  const existingTestSet = new Set(existingTests)
  const changedTestFiles = changedFiles.filter(isTestFile)
  const changedNonTests = changedFiles.filter((path) => !isTestFile(path))
  const targeted = new Set<string>(changedTestFiles)
  for (const path of changedNonTests) {
    for (const candidate of colocatedTestCandidates(path)) {
      if (existingTestSet.has(candidate)) targeted.add(candidate)
    }
  }
  const touchesStyles = changedFiles.some((path) => STYLE_FILE_PATTERN.test(path))
  if (touchesStyles) {
    for (const testFile of existingTests) {
      if (STYLE_TEST_PATTERN.test(testFile)) targeted.add(testFile)
    }
  }
  const targetedTests = [...targeted].sort()
  const docsOnly =
    changedFiles.length > 0 && changedFiles.every((path) => DOC_FILE_PATTERN.test(path))
  const hasSharedChange = changedFiles.some(
    (path) =>
      SHARED_PATH_PATTERN.test(path) ||
      SHARED_FILE_PATTERN.test(path.split("/").at(-1) ?? path),
  )
  const hasUiChange = changedFiles.some((path) => UI_FILE_PATTERN.test(path))
  const hasCodeChange = !docsOnly && changedFiles.length > 0
  const visualChecksRelevant = VISUAL_BRIEF_PATTERN.test(input.brief)
  const hasTestScript = Boolean(scripts.test?.trim())
  const hasVisualScript = Boolean(
    scripts["visual:check"]?.trim() || scripts.e2e?.trim() || scripts["test:e2e"]?.trim(),
  )
  const fullSuiteRecommended =
    !docsOnly && hasTestScript && hasSharedChange
  const checks: string[] = []
  if (docsOnly) {
    // Documentation-only changes need no test run.
  } else if (fullSuiteRecommended) {
    checks.push("npm test")
  } else if (targetedTests.length > 0) {
    checks.push(testCommand(scripts, targetedTests))
  }
  if (hasCodeChange && scripts.typecheck?.trim()) checks.push("npm run typecheck")
  if (hasCodeChange && scripts.lint?.trim()) checks.push("npm run lint")
  if (hasCodeChange && scripts.build?.trim() && (hasUiChange || hasSharedChange)) {
    checks.push("npm run build")
  }
  if (hasCodeChange && visualChecksRelevant && scripts["visual:check"]?.trim()) {
    checks.push("npm run visual:check")
  }
  const notes: string[] = []
  if (docsOnly) {
    notes.push("Documentation-only change; no test run is required.")
  }
  if (!visualChecksRelevant && hasVisualScript) {
    notes.push("Do not run visual or e2e checks, and do not edit visual or e2e test harnesses.")
  }
  if (!fullSuiteRecommended && hasTestScript && !docsOnly) {
    notes.push("Do not run the full test suite; run only the checks listed above.")
  }
  if (
    !docsOnly &&
    !fullSuiteRecommended &&
    hasCodeChange &&
    targetedTests.length === 0 &&
    !hasSharedChange
  ) {
    notes.push(
      "No test files map to the changed files. Run the narrowest relevant check or state why none applies.",
    )
  }
  return {
    changedFiles,
    targetedTests,
    checks,
    fullSuiteRecommended,
    visualChecksRelevant,
    notes,
  }
}

export function verificationScopeLines(scope: VerificationScope | undefined): string[] {
  if (!scope) return []
  return [
    "Verification scope computed by Relay (follow this; it overrides the plan verification focus where they differ):",
    `Changed files: ${scope.changedFiles.join(", ") || "none detected"}`,
    ...(scope.checks.length > 0
      ? ["Run these checks once each:", ...scope.checks.map((check) => `- ${check}`)]
      : ["- No repository checks are required by this scope."]),
    ...scope.notes.map((note) => `- ${note}`),
    "",
  ]
}
