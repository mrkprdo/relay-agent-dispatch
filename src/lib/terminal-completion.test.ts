import assert from "node:assert/strict"
import test from "node:test"
import {
  commandCandidates,
  commonPrefix,
  filterCandidates,
  mergeCompletion,
  splitCompletionToken,
  type TerminalCompletionCandidate,
} from "./terminal-completion"

const entries: TerminalCompletionCandidate[] = [
  { name: "src", isDirectory: true },
  { name: "server", isDirectory: true },
  { name: "README.md", isDirectory: false },
  { name: "package.json", isDirectory: false },
]

test("splits a first token at the start of the line", () => {
  assert.deepEqual(splitCompletionToken("git", 3), {
    start: 0,
    token: "git",
    isFirstToken: true,
    dirPart: "",
    namePrefix: "git",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("", 0), {
    start: 0,
    token: "",
    isFirstToken: true,
    dirPart: "",
    namePrefix: "",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("  git", 5), {
    start: 2,
    token: "git",
    isFirstToken: true,
    dirPart: "",
    namePrefix: "git",
    quote: "",
  })
})

test("splits argument tokens after whitespace", () => {
  assert.deepEqual(splitCompletionToken("git st", 6), {
    start: 4,
    token: "st",
    isFirstToken: false,
    dirPart: "",
    namePrefix: "st",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("cd ", 3), {
    start: 3,
    token: "",
    isFirstToken: false,
    dirPart: "",
    namePrefix: "",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("cat\tfi", 6), {
    start: 4,
    token: "fi",
    isFirstToken: false,
    dirPart: "",
    namePrefix: "fi",
    quote: "",
  })
})

test("keeps ./ ../ ~ and absolute directory parts as typed", () => {
  assert.deepEqual(splitCompletionToken("cd ./sr", 7), {
    start: 3,
    token: "./sr",
    isFirstToken: false,
    dirPart: "./",
    namePrefix: "sr",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("cd ../sr", 8), {
    start: 3,
    token: "../sr",
    isFirstToken: false,
    dirPart: "../",
    namePrefix: "sr",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("cd ~/Do", 7), {
    start: 3,
    token: "~/Do",
    isFirstToken: false,
    dirPart: "~/",
    namePrefix: "Do",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("cd C:\\Users\\ma", 14), {
    start: 3,
    token: "C:\\Users\\ma",
    isFirstToken: false,
    dirPart: "C:\\Users\\",
    namePrefix: "ma",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("cd src\\ma", 9), {
    start: 3,
    token: "src\\ma",
    isFirstToken: false,
    dirPart: "src\\",
    namePrefix: "ma",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("cd src/", 7), {
    start: 3,
    token: "src/",
    isFirstToken: false,
    dirPart: "src/",
    namePrefix: "",
    quote: "",
  })
})

test("only considers text before the caret in a mid-token caret", () => {
  assert.deepEqual(splitCompletionToken("cat file.txt", 6), {
    start: 4,
    token: "fi",
    isFirstToken: false,
    dirPart: "",
    namePrefix: "fi",
    quote: "",
  })
  assert.deepEqual(splitCompletionToken("cd src/lib", 6), {
    start: 3,
    token: "src",
    isFirstToken: false,
    dirPart: "",
    namePrefix: "src",
    quote: "",
  })
})

test("strips a leading quote from the name prefix but reports it", () => {
  assert.deepEqual(splitCompletionToken('cd "src/ma', 10), {
    start: 3,
    token: '"src/ma',
    isFirstToken: false,
    dirPart: "src/",
    namePrefix: "ma",
    quote: '"',
  })
  assert.deepEqual(splitCompletionToken("cd 'sr", 6), {
    start: 3,
    token: "'sr",
    isFirstToken: false,
    dirPart: "",
    namePrefix: "sr",
    quote: "'",
  })
  assert.deepEqual(splitCompletionToken('cd "', 4), {
    start: 3,
    token: '"',
    isFirstToken: false,
    dirPart: "",
    namePrefix: "",
    quote: '"',
  })
})

test("filters candidates by case-insensitive name prefix", () => {
  assert.deepEqual(filterCandidates(entries, "s"), [entries[0], entries[1]])
  assert.deepEqual(filterCandidates(entries, "RE"), [entries[2]])
  assert.deepEqual(filterCandidates(entries, "pack"), [entries[3]])
  assert.deepEqual(filterCandidates(entries, ""), entries)
  assert.deepEqual(filterCandidates(entries, "zz"), [])
})

test("computes common prefixes for zero, one, and many names", () => {
  assert.equal(commonPrefix([]), "")
  assert.equal(commonPrefix(["src"]), "src")
  assert.equal(commonPrefix(["src", "src-tauri"]), "src")
  assert.equal(commonPrefix(["test-a", "test-b", "testing"]), "test")
  assert.equal(commonPrefix(["abc", "xyz"]), "")
  assert.equal(commonPrefix(["", "a"]), "")
})

test("preserves the casing of the first name in a common prefix", () => {
  assert.equal(commonPrefix(["Src", "src2"]), "Src")
  assert.equal(commonPrefix(["SRC", "src", "Sr"]), "SR")
})

test("mergeCompletion appends a space after a file and the separator after a directory", () => {
  assert.deepEqual(
    mergeCompletion("cat fi", 6, { name: "file.txt", isDirectory: false }, "/"),
    { line: "cat file.txt ", caret: 13 },
  )
  assert.deepEqual(
    mergeCompletion("cd sr", 5, { name: "src", isDirectory: true }, "/"),
    { line: "cd src/", caret: 7 },
  )
  assert.deepEqual(
    mergeCompletion("cd sr", 5, { name: "src", isDirectory: true }, "\\"),
    { line: "cd src\\", caret: 7 },
  )
})

test("mergeCompletion keeps the directory part and quote as typed", () => {
  assert.deepEqual(
    mergeCompletion("cd ./sr", 7, { name: "src", isDirectory: true }, "/"),
    { line: "cd ./src/", caret: 9 },
  )
  assert.deepEqual(
    mergeCompletion("cd C:\\sr", 8, { name: "src", isDirectory: true }, "\\"),
    { line: "cd C:\\src\\", caret: 10 },
  )
  assert.deepEqual(
    mergeCompletion('cd "sr', 6, { name: "src", isDirectory: true }, "/"),
    { line: 'cd "src/', caret: 8 },
  )
  assert.deepEqual(
    mergeCompletion('cd "src/ma', 10, { name: "main.ts", isDirectory: false }, "/"),
    { line: 'cd "src/main.ts ', caret: 16 },
  )
})

test("mergeCompletion replaces only the name prefix and preserves text after the caret", () => {
  assert.deepEqual(
    mergeCompletion("cat fi.txt rest", 6, { name: "file.txt", isDirectory: false }, "/"),
    { line: "cat file.txt .txt rest", caret: 13 },
  )
  assert.deepEqual(
    mergeCompletion("cd ../sr/lib", 8, { name: "src", isDirectory: true }, "/"),
    { line: "cd ../src//lib", caret: 10 },
  )
})

test("commandCandidates returns curated commands per shell", () => {
  const powershell = commandCandidates("powershell", [])
  for (const command of [
    "cd",
    "pwd",
    "echo",
    "clear",
    "cls",
    "ls",
    "dir",
    "git",
    "npm",
    "npx",
    "node",
    "code",
  ]) {
    assert.ok(powershell.includes(command), `powershell ${command}`)
  }
  const cmd = commandCandidates("cmd", [])
  for (const command of ["cd", "pwd", "echo", "cls", "dir", "git", "npm", "npx", "node", "code"]) {
    assert.ok(cmd.includes(command), `cmd ${command}`)
  }
  assert.equal(cmd.includes("ls"), false)
  assert.equal(cmd.includes("clear"), false)
  for (const shellId of ["gitbash", "wsl"] as const) {
    const candidates = commandCandidates(shellId, [])
    for (const command of [
      "cd",
      "pwd",
      "echo",
      "clear",
      "ls",
      "git",
      "npm",
      "npx",
      "node",
      "code",
    ]) {
      assert.ok(candidates.includes(command), `${shellId} ${command}`)
    }
    assert.equal(candidates.includes("cls"), false)
    assert.equal(candidates.includes("dir"), false)
  }
})

test("commandCandidates adds deduplicated first words from history", () => {
  const candidates = commandCandidates("powershell", [
    "git status",
    "docker ps",
    "git log",
    "",
    "   ",
    "  kubectl get pods",
    "GIT",
    "npm run dev",
  ])
  assert.ok(candidates.includes("docker"))
  assert.ok(candidates.includes("kubectl"))
  assert.equal(candidates.filter((command) => command.toLowerCase() === "git").length, 1)
  assert.equal(candidates.filter((command) => command === "docker").length, 1)
  assert.equal(candidates.filter((command) => command === "npm").length, 1)
  assert.equal(new Set(candidates.map((command) => command.toLowerCase())).size, candidates.length)
})
