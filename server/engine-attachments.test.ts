import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { Runtime, RunResult } from "./opencode"

function result(text: string): RunResult {
  return {
    outcome: "succeeded",
    error: null,
    text,
    lastText: text,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
  }
}

async function waitFor(
  predicate: () => boolean,
  message: string,
  timeout = 15000,
): Promise<void> {
  const deadline = Date.now() + timeout
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(message)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

test("attachments reach quick shot and follow-up prompts and stay on the job", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "relay-engine-attachments-"))
  const repoDir = join(dataDir, "repo")
  process.env.RELAY_DATA_DIR = dataDir
  const { Store, projectKey } = await import("./store")
  const { Engine } = await import("./engine")
  const { prepareAttachments } = await import("./attachments")
  const { ensureRepo } = await import("./git")

  await mkdir(repoDir, { recursive: true })
  await writeFile(join(repoDir, "README.md"), "relay\n", "utf8")
  await ensureRepo(repoDir)

  const store = await Store.load()
  store.activateProject(repoDir)
  store.update((state) => {
    state.settings.autoRun = false
    state.settings.landingPolicy = 'auto'
    state.settings.verify = false
  })

  const prompts: Array<{
    text: string
    files?: Array<{ uri: string; name?: string }>
  }> = []
  let sessionCount = 0
  const runtime = {
    health: async () => ({
      ok: true,
      url: "http://127.0.0.1:1",
      version: "2.4.5",
      source: "manual",
      error: null,
    }),
    interrupt: async () => undefined,
    createSession: async () => ({ id: `ses_att_${++sessionCount}` }),
    runPrompt: async (options: {
      text: string
      files?: Array<{ uri: string; name?: string }>
    }) => {
      prompts.push(options)
      return result("answer")
    },
  } as unknown as Runtime

  const engine = new Engine(store, runtime, projectKey(repoDir))
  try {
    const screenshot = prepareAttachments([
      {
        name: "error.png",
        mime: "image/png",
        data: Buffer.from("png-bytes").toString("base64"),
      },
    ])
    const task = await engine.createTaskNow(
      "Look at the screenshot",
      "What is wrong in this screenshot?",
      {},
      true,
      screenshot,
    )
    await waitFor(() => task.status === "done", "Quick shot did not finish")
    assert.deepEqual(
      task.attachments.map((attachment) => attachment.name),
      ["error.png"],
    )
    assert.equal(prompts.length, 1)
    assert.match(prompts[0]?.text ?? "", /error\.png/)
    assert.deepEqual(prompts[0]?.files, [
      {
        uri: `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`,
        name: "error.png",
      },
    ])

    const log = prepareAttachments([
      {
        name: "server.log",
        mime: "text/plain",
        data: Buffer.from("boom").toString("base64"),
      },
    ])
    await engine.followUpTask(task.id, task.subtasks[0]!.sessionID!, "And in this log?", {
      quickShot: true,
      attachments: log,
    })
    await waitFor(
      () => task.followUps[0]?.status === "done",
      "Quick follow-up did not finish",
    )
    assert.deepEqual(
      task.followUps[0]?.attachments?.map((attachment) => attachment.name),
      ["server.log"],
    )
    assert.equal(prompts.length, 2)
    assert.match(prompts[1]?.text ?? "", /server\.log/)
    assert.deepEqual(prompts[1]?.files, [
      {
        uri: `data:text/plain;base64,${Buffer.from("boom").toString("base64")}`,
        name: "server.log",
      },
    ])

    const queued = await engine.createQueuedTask("Queued job", "Do the thing", {}, false, screenshot)
    assert.equal(queued.status, "queued")
    assert.deepEqual(
      queued.attachments.map((attachment) => attachment.name),
      ["error.png"],
    )

    await engine.deleteTask(queued.id)
    assert.equal(engine.tasks.some((item) => item.id === queued.id), false)
  } finally {
    await engine.shutdown()
    await store.flush()
    await new Promise((resolve) => setTimeout(resolve, 300))
    delete process.env.RELAY_DATA_DIR
    await rm(dataDir, { recursive: true, force: true })
  }
})
