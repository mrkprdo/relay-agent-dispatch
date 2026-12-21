#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const baseUrl = (process.env.RELAY_URL ?? "http://127.0.0.1:4310").replace(/\/+$/, "")
const dataDir = process.env.RELAY_DATA_DIR
  ? resolve(process.env.RELAY_DATA_DIR)
  : resolve(root, "data")
const tokenFile = resolve(dataDir, "relay-token")
const token =
  process.env.RELAY_API_TOKEN?.trim() ||
  (existsSync(tokenFile) ? readFileSync(tokenFile, "utf8").trim() : "")

function help() {
  console.log(`Relay CLI

Usage:
  relay status
  relay jobs
  relay add "<prompt>" [--now] [--auto|--planned|--ask] [--title="<title>"] [--template=<name|id>]
  relay templates
  relay template save <name> "<prompt>" [--mode=auto|planned|ask]
  relay template remove <name|id>

Environment:
  RELAY_URL          Relay server URL (default http://127.0.0.1:4310)
  RELAY_API_TOKEN    API token (default read from data/relay-token)
  RELAY_DATA_DIR     Data directory holding relay-token
`)
}

async function request(path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-relay-token": token } : {}),
      ...(init.headers ?? {}),
    },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(body?.error ?? `Request failed (${response.status})`)
  }
  return body
}

function parseFlags(args) {
  const flags = { positional: [], now: false, mode: undefined, title: undefined, template: undefined }
  for (const arg of args) {
    if (arg === "--now") flags.now = true
    else if (arg === "--auto") flags.mode = "auto"
    else if (arg === "--planned") flags.mode = "planned"
    else if (arg === "--ask") flags.mode = "ask"
    else if (arg.startsWith("--mode=")) flags.mode = arg.slice(7)
    else if (arg.startsWith("--title=")) flags.title = arg.slice(8)
    else if (arg.startsWith("--template=")) flags.template = arg.slice(11)
    else flags.positional.push(arg)
  }
  if (flags.mode && !["auto", "planned", "ask"].includes(flags.mode)) {
    throw new Error("Mode must be auto, planned, or ask")
  }
  return flags
}

function makeTemplateId(name, existing) {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "template"
  let id = base
  let counter = 2
  while (existing.some((entry) => entry.id === id)) {
    id = `${base}-${counter}`
    counter += 1
  }
  return id
}

async function status() {
  const state = await request("/api/state")
  const active = state.tasks.filter((task) =>
    ["planning", "running", "reviewing"].includes(task.status),
  )
  const review = state.tasks.filter((task) => task.status === "review")
  const failed = state.tasks.filter((task) => task.status === "failed")
  const queued = state.tasks.filter((task) => task.status === "queued")
  console.log(`Project: ${state.settings.projectPath || "(none)"}`)
  console.log(`Server: ${state.connection.ok ? `online${state.connection.version ? ` (OpenCode ${state.connection.version})` : ""}` : "offline"}`)
  console.log(`Queue: ${state.runner.running ? "running" : state.runner.paused ? "paused" : "ready"}`)
  console.log(`Jobs: ${active.length} active, ${queued.length} queued, ${review.length} needs review, ${failed.length} failed`)
  if (state.pendingPermissions.length > 0 || state.pendingInquiries.length > 0) {
    console.log(
      `Needs you: ${state.pendingPermissions.length} permission(s), ${state.pendingInquiries.length} question(s)`,
    )
  }
  for (const task of [...active, ...review, ...failed].slice(0, 8)) {
    console.log(`  #${String(task.seq).padStart(2, "0")} [${task.status}] ${task.title}`)
  }
}

async function jobs() {
  const state = await request("/api/state")
  if (state.tasks.length === 0) {
    console.log("No jobs.")
    return
  }
  for (const task of [...state.tasks].sort((a, b) => b.seq - a.seq)) {
    const mode = task.mode ?? (task.quickShot ? "ask" : "planned")
    console.log(`#${String(task.seq).padStart(2, "0")} [${task.status}] (${mode}) ${task.title}`)
  }
}

async function add(args) {
  const flags = parseFlags(args)
  let prompt = flags.positional.join(" ").trim()
  let mode = flags.mode ?? "auto"
  if (flags.template) {
    const state = await request("/api/state")
    const template = (state.settings.jobTemplates ?? []).find(
      (entry) => entry.id === flags.template || entry.name.toLowerCase() === flags.template.toLowerCase(),
    )
    if (!template) throw new Error(`Template not found: ${flags.template}`)
    prompt = prompt || template.prompt
    if (!flags.mode) mode = template.mode
  }
  if (!prompt) throw new Error('Usage: relay add "<prompt>" [--now] [--auto|--planned|--ask]')
  const result = await request("/api/tasks", {
    method: "POST",
    body: JSON.stringify({
      title: flags.title,
      brief: prompt,
      startNow: flags.now,
      mode,
      quickShot: mode === "ask",
    }),
  })
  const task = result.state.tasks.find((item) => item.id === result.taskID)
  console.log(`Added #${String(task?.seq ?? "?").padStart(2, "0")} [${task?.status ?? "queued"}] ${task?.title ?? ""}`)
}

async function listTemplates() {
  const state = await request("/api/state")
  const templates = state.settings.jobTemplates ?? []
  if (templates.length === 0) {
    console.log("No saved templates. Add one with: relay template save <name> \"<prompt>\"")
    return
  }
  for (const template of templates) {
    const preview = template.prompt.replace(/\s+/g, " ").slice(0, 80)
    console.log(`${template.id}  (${template.mode})  ${template.name}: ${preview}`)
  }
}

async function saveTemplate(args) {
  const flags = parseFlags(args)
  const [name, ...promptParts] = flags.positional
  const prompt = promptParts.join(" ").trim()
  if (!name || !prompt) {
    throw new Error('Usage: relay template save <name> "<prompt>" [--mode=auto|planned|ask]')
  }
  const state = await request("/api/state")
  const existing = state.settings.jobTemplates ?? []
  const match = existing.find(
    (entry) => entry.id === name || entry.name.toLowerCase() === name.toLowerCase(),
  )
  const template = {
    id: match?.id ?? makeTemplateId(name, existing),
    name: name.trim().slice(0, 80),
    prompt: prompt.slice(0, 20000),
    mode: flags.mode ?? match?.mode ?? "auto",
  }
  const jobTemplates = match
    ? existing.map((entry) => (entry.id === match.id ? template : entry))
    : [...existing, template]
  await request("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ jobTemplates }),
  })
  console.log(`Saved template ${template.id} (${template.mode}): ${template.name}`)
}

async function removeTemplate(args) {
  const name = args[0]
  if (!name) throw new Error("Usage: relay template remove <name|id>")
  const state = await request("/api/state")
  const existing = state.settings.jobTemplates ?? []
  const match = existing.find(
    (entry) => entry.id === name || entry.name.toLowerCase() === name.toLowerCase(),
  )
  if (!match) throw new Error(`Template not found: ${name}`)
  await request("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ jobTemplates: existing.filter((entry) => entry.id !== match.id) }),
  })
  console.log(`Removed template ${match.id}: ${match.name}`)
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (!command || command === "help" || command === "--help" || command === "-h") {
    help()
    return
  }
  if (command === "status") return status()
  if (command === "jobs") return jobs()
  if (command === "add") return add(args)
  if (command === "templates") return listTemplates()
  if (command === "template") {
    const [subcommand, ...rest] = args
    if (subcommand === "save") return saveTemplate(rest)
    if (subcommand === "remove" || subcommand === "rm") return removeTemplate(rest)
    if (subcommand === "list" || !subcommand) return listTemplates()
    throw new Error(`Unknown template command: ${subcommand}`)
  }
  throw new Error(`Unknown command: ${command}. Run relay help.`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
