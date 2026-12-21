#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const demoDir = resolve(root, "demo", "relay-demo")

function git(args) {
  execFileSync("git", args, { cwd: demoDir, stdio: "ignore", windowsHide: true })
}

if (existsSync(join(demoDir, ".git"))) {
  console.log(`Demo project already exists: ${demoDir}`)
  console.log("Open that folder in Relay, or delete demo/relay-demo and run npm run demo again.")
  process.exit(0)
}

mkdirSync(join(demoDir, "src"), { recursive: true })
mkdirSync(join(demoDir, "test"), { recursive: true })
writeFileSync(
  join(demoDir, "package.json"),
  JSON.stringify(
    {
      name: "relay-demo",
      private: true,
      version: "0.1.0",
      type: "module",
      scripts: { test: "node --test" },
    },
    null,
    2,
  ) + "\n",
)
writeFileSync(
  join(demoDir, "README.md"),
  `# relay-demo

A disposable Relay demo project.

The date formatter drops the locale. Run \`npm test\` to see the failure, then add this
job in Relay with mode Auto:

\`\`\`
Fix formatDate in src/format.js so it uses the requested locale. Keep the existing API.
Add a regression test for at least one non-US locale and run npm test.
\`\`\`
`,
)
writeFileSync(
  join(demoDir, "src", "format.js"),
  `export function formatDate(value, locale = "en-US") {
  return new Date(value).toISOString().slice(0, 10)
}
`,
)
writeFileSync(
  join(demoDir, ".gitignore"),
  `node_modules/\ndata/\n`,
)
writeFileSync(
  join(demoDir, "test", "format.test.js"),
  `import assert from "node:assert/strict"
import test from "node:test"
import { formatDate } from "../src/format.js"

test("formats dates for a non-US locale", () => {
  const value = "2026-12-21T12:00:00Z"
  assert.match(formatDate(value, "de-DE"), /21\\.12\\.2026/)
})
`,
)

git(["init", "-b", "main"])
git(["config", "user.email", "demo@relay.local"])
git(["config", "user.name", "Relay Demo"])
git(["add", "-A"])
git(["commit", "-m", "Initial demo project"])

console.log(`Demo project created: ${demoDir}`)
console.log("1. Start OpenCode and Relay.")
console.log("2. Open the demo folder in Relay.")
console.log("3. Run `test` once to see the failing locale test, then add the prompt from README.md in Auto mode.")
console.log("The demo folder is disposable: delete it and run npm run demo again to reset.")
