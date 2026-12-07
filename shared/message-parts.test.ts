import test from "node:test"
import assert from "node:assert/strict"
import {
  hasStructuredParts,
  readPlan,
  readProject,
  readVerification,
  splitMessage,
} from "./message-parts"

test("leaves plain text untouched", () => {
  const parts = splitMessage("Inspecting the repository before planning.")
  assert.deepEqual(parts, [
    { type: "text", text: "Inspecting the repository before planning." },
  ])
  assert.equal(hasStructuredParts(parts), false)
})

test("splits a plan block out of surrounding prose", () => {
  const raw = JSON.stringify({
    task: "Ship the thing",
    context: "A small repo.",
    subtasks: [
      {
        id: "s1",
        title: "Do the work",
        instructions: "Edit the code.",
        acceptance: "Tests pass.",
        files: ["src/app.ts"],
        dependsOn: [],
      },
    ],
    verify: "Run the suite.",
  })
  const parts = splitMessage(
    `Here is the plan.\n\n<<<PLAN_JSON>>>\n${raw}\n<<<END_PLAN_JSON>>>\n\nGood luck.`,
  )
  assert.equal(parts.length, 3)
  const [before, plan, after] = parts
  assert.equal(before?.type, "text")
  assert.equal(plan?.type, "plan")
  assert.equal(after?.type, "text")
  if (plan?.type !== "plan" || !plan.plan) throw new Error("plan part missing")
  assert.equal(plan.plan.goal, "Ship the thing")
  assert.equal(plan.plan.context, "A small repo.")
  assert.equal(plan.plan.verify, "Run the suite.")
  assert.deepEqual(plan.plan.steps, [
    {
      id: "s1",
      title: "Do the work",
      instructions: "Edit the code.",
      acceptance: "Tests pass.",
      files: ["src/app.ts"],
      dependsOn: [],
    },
  ])
})

test("unwraps plan objects and fills missing fields", () => {
  const view = readPlan({
    plan: {
      subtasks: [{ title: "Only a title", dependsOn: "s0", files: "index.html" }],
    },
  })
  assert.equal(view?.steps[0]?.id, "s1")
  assert.equal(view?.steps[0]?.instructions, "")
  assert.deepEqual(view?.steps[0]?.dependsOn, ["s0"])
  assert.deepEqual(view?.steps[0]?.files, ["index.html"])
})

test("reads a project brief block", () => {
  const parts = splitMessage(
    '<<<PROJECT_JSON>>>{"brief":"Vite app with a node test suite."}<<<END_PROJECT_JSON>>>',
  )
  assert.equal(parts.length, 1)
  const part = parts[0]
  if (part?.type !== "project") throw new Error("project part missing")
  assert.equal(part.project?.brief, "Vite app with a node test suite.")
})

test("reads a failed verification with issues", () => {
  const parts = splitMessage(
    `<<<VERIFY_JSON>>>${JSON.stringify({
      status: "fail",
      summary: "One check fails.",
      issues: ["calc.test.ts: expected 0"],
    })}<<<END_VERIFY_JSON>>>`,
  )
  const part = parts[0]
  if (part?.type !== "verify") throw new Error("verify part missing")
  assert.equal(part.verify?.passed, false)
  assert.equal(part.verify?.summary, "One check fails.")
  assert.deepEqual(part.verify?.issues, ["calc.test.ts: expected 0"])
})

test("keeps invalid payloads as raw text without delimiters", () => {
  const parts = splitMessage("<<<PLAN_JSON>>>not json<<<END_PLAN_JSON>>>")
  const part = parts[0]
  if (part?.type !== "plan") throw new Error("plan part missing")
  assert.equal(part.plan, null)
  assert.equal(part.raw, "not json")
})

test("parses verification status without a summary", () => {
  assert.deepEqual(readVerification({ status: "pass" }), {
    passed: true,
    summary: "",
    issues: [],
  })
  assert.equal(readProject({ brief: "" }), null)
})
