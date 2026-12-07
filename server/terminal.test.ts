import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, sep } from "node:path"
import { test } from "node:test"
import {
  listTerminalShells,
  terminalCwdKey,
  TerminalSession,
  TerminalSessions,
  type ShellCommand,
} from "./terminal"
import type { TerminalServerEvent } from "../shared/types"

function echoShell(prefix: string): ShellCommand {
  return {
    command: process.execPath,
    args: [
      "-e",
      `process.stdin.on('data', (d) => process.stdout.write('${prefix}:' + d))`,
    ],
    label: prefix,
  }
}

function makeSession(): TerminalSession {
  return new TerminalSession({
    shells: { powershell: echoShell("PS"), cmd: echoShell("CMD") },
    cwd: process.cwd(),
  })
}

function makePool(): TerminalSessions {
  return new TerminalSessions({
    shells: { powershell: echoShell("PS"), cmd: echoShell("CMD") },
  })
}

function grandchildShell(prefix: string): ShellCommand {
  return {
    command: process.execPath,
    args: [
      "-e",
      "const { spawn } = require('node:child_process');" +
        "const gc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });" +
        "process.stdout.write('GRANDCHILD:' + gc.pid + '\\n');" +
        "process.stdin.on('data', (d) => process.stdout.write('" +
        prefix +
        ":' + d));" +
        "setInterval(() => {}, 1000);",
    ],
    label: prefix,
  }
}

function grandchildPid(history: string): number {
  const match = /GRANDCHILD:(\d+)/.exec(history)
  const pid = match ? Number(match[1]) : Number.NaN
  assert.ok(Number.isInteger(pid) && pid > 0)
  return pid
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function tempProjectDir(): string {
  return mkdtempSync(join(tmpdir(), "relay-terminal-"))
}

function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for terminal output")
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25))
  }
}

test("terminal session spawns a shell, streams output, and keeps history", async () => {
  const session = makeSession()
  const events: TerminalServerEvent[] = []
  try {
    const unsubscribe = session.subscribe((event) => events.push(event))
    session.ensure(process.cwd(), "powershell")
    assert.equal(session.running, true)
    assert.equal(session.shellId, "powershell")
    assert.equal(session.write("hello\n"), true)
    await waitFor(() => session.history().includes("PS:hello"))
    assert.ok(
      events.some(
        (event) =>
          event.type === "started" &&
          event.shellId === "powershell" &&
          event.shell === "PS",
      ),
    )
    assert.ok(
      events.some(
        (event) => event.type === "output" && event.data.includes("PS:hello"),
      ),
    )
    unsubscribe()
  } finally {
    session.dispose()
  }
})

test("terminal restart clears history and starts a fresh shell", async () => {
  const session = makeSession()
  try {
    session.ensure(process.cwd())
    session.write("first\n")
    await waitFor(() => session.history().includes("PS:first"))
    session.restart(process.cwd())
    assert.equal(session.history(), "")
    assert.equal(session.running, true)
    session.write("second\n")
    await waitFor(() => session.history().includes("PS:second"))
    assert.ok(!session.history().includes("first"))
  } finally {
    session.dispose()
  }
})

test("terminal ensure with a different cwd keeps the running shell", async () => {
  const session = makeSession()
  const cwd = process.cwd()
  try {
    session.ensure(cwd)
    session.write("one\n")
    await waitFor(() => session.history().includes("PS:one"))
    const other = process.platform === "win32" ? "C:\\" : "/"
    session.ensure(other)
    assert.equal(session.cwd, cwd)
    assert.ok(session.history().includes("PS:one"))
    session.write("two\n")
    await waitFor(() => session.history().includes("PS:two"))
  } finally {
    session.dispose()
  }
})

test("reattaching with a different shell keeps the process until restart", async () => {
  const session = makeSession()
  const events: TerminalServerEvent[] = []
  try {
    const unsubscribe = session.subscribe((event) => events.push(event))
    session.ensure(process.cwd(), "powershell")
    session.write("one\n")
    await waitFor(() => session.history().includes("PS:one"))
    session.ensure(process.cwd(), "cmd")
    assert.equal(session.shellId, "powershell")
    assert.ok(session.history().includes("PS:one"))
    assert.ok(
      !events.some((event) => event.type === "started" && event.shellId === "cmd"),
    )
    session.write("still\n")
    await waitFor(() => session.history().includes("PS:still"))
    session.restart(process.cwd(), "cmd")
    assert.equal(session.shellId, "cmd")
    assert.equal(session.history(), "")
    session.ensure(process.cwd())
    assert.equal(session.shellId, "cmd")
    session.write("two\n")
    await waitFor(() => session.history().includes("CMD:two"))
    assert.ok(
      events.some((event) => event.type === "started" && event.shellId === "cmd"),
    )
    unsubscribe()
  } finally {
    session.dispose()
  }
})

test("dispose terminates processes the shell launched", async () => {
  const session = new TerminalSession({
    shells: { powershell: grandchildShell("spawner") },
    cwd: process.cwd(),
  })
  session.ensure(process.cwd(), "powershell")
  await waitFor(() => /GRANDCHILD:\d+/.test(session.history()))
  const pid = grandchildPid(session.history())
  assert.equal(processAlive(pid), true)
  session.dispose()
  await waitFor(() => !processAlive(pid), 8000)
})

test("terminal pool preserves a project's shell across switches", async () => {
  const pool = new TerminalSessions({
    shells: { powershell: grandchildShell("PS"), cmd: echoShell("CMD") },
  })
  const aDir = tempProjectDir()
  const bDir = tempProjectDir()
  try {
    const a = pool.sessionFor(aDir, "powershell")
    await waitFor(() => /GRANDCHILD:\d+/.test(a.history()))
    const pid = grandchildPid(a.history())
    assert.equal(processAlive(pid), true)
    a.write("a-first\n")
    await waitFor(() => a.history().includes("PS:a-first"))
    const b = pool.sessionFor(bDir, "powershell")
    assert.notStrictEqual(b, a)
    b.write("b-first\n")
    await waitFor(() => b.history().includes("PS:b-first"))
    assert.ok(!a.history().includes("b-first"))
    assert.ok(!b.history().includes("a-first"))
    a.write("a-dormant\n")
    await waitFor(() => a.history().includes("PS:a-dormant"))
    assert.ok(!b.history().includes("a-dormant"))
    const back = pool.sessionFor(aDir)
    assert.strictEqual(back, a)
    assert.equal(processAlive(pid), true)
    assert.ok(back.history().includes("PS:a-first"))
    assert.ok(back.history().includes("PS:a-dormant"))
    back.write("a-back\n")
    await waitFor(() => back.history().includes("PS:a-back"))
  } finally {
    pool.disposeAll()
    removeDir(aDir)
    removeDir(bDir)
  }
})

test("terminal pool keeps project histories independent", async () => {
  const pool = makePool()
  const aDir = tempProjectDir()
  const bDir = tempProjectDir()
  const cDir = tempProjectDir()
  try {
    const a = pool.sessionFor(aDir, "powershell")
    a.write("alpha\n")
    await waitFor(() => a.history().includes("PS:alpha"))
    const b = pool.sessionFor(bDir, "powershell")
    assert.notStrictEqual(b, a)
    b.write("beta\n")
    await waitFor(() => b.history().includes("PS:beta"))
    assert.ok(!a.history().includes("beta"))
    assert.ok(!b.history().includes("alpha"))
    assert.strictEqual(pool.peek(aDir), a)
    assert.strictEqual(pool.peek(bDir), b)
    assert.equal(pool.peek(cDir), undefined)
    assert.strictEqual(pool.sessionFor(aDir), a)
    assert.strictEqual(pool.sessionFor(bDir), b)
  } finally {
    pool.disposeAll()
    removeDir(aDir)
    removeDir(bDir)
    removeDir(cDir)
  }
})

test("terminal pool restart on one project does not affect another", async () => {
  const pool = makePool()
  const aDir = tempProjectDir()
  const bDir = tempProjectDir()
  try {
    const a = pool.sessionFor(aDir, "powershell")
    a.write("a-one\n")
    await waitFor(() => a.history().includes("PS:a-one"))
    const b = pool.sessionFor(bDir, "powershell")
    b.write("b-one\n")
    await waitFor(() => b.history().includes("PS:b-one"))
    b.restart(bDir, "cmd")
    assert.equal(b.shellId, "cmd")
    assert.equal(b.history(), "")
    b.write("b-two\n")
    await waitFor(() => b.history().includes("CMD:b-two"))
    assert.strictEqual(pool.peek(aDir), a)
    assert.equal(a.running, true)
    assert.equal(a.shellId, "powershell")
    assert.ok(a.history().includes("PS:a-one"))
    a.write("a-two\n")
    await waitFor(() => a.history().includes("PS:a-two"))
  } finally {
    pool.disposeAll()
    removeDir(aDir)
    removeDir(bDir)
  }
})

test("terminal pool remove disposes only that project's session", async () => {
  const pool = makePool()
  const aDir = tempProjectDir()
  const bDir = tempProjectDir()
  try {
    const a = pool.sessionFor(aDir, "powershell")
    a.write("a-one\n")
    await waitFor(() => a.history().includes("PS:a-one"))
    const b = pool.sessionFor(bDir, "powershell")
    b.write("b-one\n")
    await waitFor(() => b.history().includes("PS:b-one"))
    assert.equal(pool.remove(aDir), true)
    assert.equal(a.running, false)
    assert.equal(pool.peek(aDir), undefined)
    assert.equal(pool.remove(aDir), false)
    assert.strictEqual(pool.peek(bDir), b)
    assert.equal(b.running, true)
    b.write("b-two\n")
    await waitFor(() => b.history().includes("PS:b-two"))
  } finally {
    pool.disposeAll()
    removeDir(aDir)
    removeDir(bDir)
  }
})

test("terminal pool disposeAll terminates every project's processes", async () => {
  const pool = new TerminalSessions({
    shells: { powershell: grandchildShell("PS") },
  })
  const aDir = tempProjectDir()
  const bDir = tempProjectDir()
  try {
    const a = pool.sessionFor(aDir, "powershell")
    await waitFor(() => /GRANDCHILD:\d+/.test(a.history()))
    const pidA = grandchildPid(a.history())
    const b = pool.sessionFor(bDir, "powershell")
    await waitFor(() => /GRANDCHILD:\d+/.test(b.history()))
    const pidB = grandchildPid(b.history())
    assert.notEqual(pidA, pidB)
    assert.equal(processAlive(pidA), true)
    assert.equal(processAlive(pidB), true)
    pool.disposeAll()
    await waitFor(() => !processAlive(pidA) && !processAlive(pidB), 8000)
    assert.equal(pool.peek(aDir), undefined)
    assert.equal(pool.peek(bDir), undefined)
  } finally {
    pool.disposeAll()
    removeDir(aDir)
    removeDir(bDir)
  }
})

test("terminal pool maps cwd case and separator variants to one session", async () => {
  if (process.platform !== "win32") return
  const pool = makePool()
  const dir = tempProjectDir()
  try {
    const a = pool.sessionFor(dir, "powershell")
    a.write("base\n")
    await waitFor(() => a.history().includes("PS:base"))
    const variant = `${dir.toUpperCase()}${sep}`
    assert.equal(terminalCwdKey(variant), terminalCwdKey(dir))
    assert.strictEqual(pool.peek(variant), a)
    const again = pool.sessionFor(variant)
    assert.strictEqual(again, a)
    again.write("variant\n")
    await waitFor(() => again.history().includes("PS:variant"))
    assert.ok(a.history().includes("PS:base"))
  } finally {
    pool.disposeAll()
    removeDir(dir)
  }
})

test("shell catalog lists all four shells in order", async () => {
  const shells = await listTerminalShells()
  assert.deepEqual(
    shells.map((entry) => entry.id),
    ["powershell", "cmd", "gitbash", "wsl"],
  )
  for (const entry of shells) {
    assert.equal(typeof entry.available, "boolean")
    assert.ok(entry.label.length > 0)
  }
  if (process.platform === "win32") {
    assert.equal(shells.find((entry) => entry.id === "powershell")?.available, true)
    assert.equal(shells.find((entry) => entry.id === "cmd")?.available, true)
  }
})
