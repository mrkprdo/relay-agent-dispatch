import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { JobDiffSheet } from "./JobDiffSheet"

type JobDiffSheetProps = ComponentProps<typeof JobDiffSheet>

function render(props: Partial<JobDiffSheetProps>): string {
  return renderToStaticMarkup(
    createElement(JobDiffSheet, {
      open: false,
      taskID: null,
      title: "Fix the thing",
      onClose: () => {},
      ...props,
    }),
  )
}

test("closed sheet with no task renders no dialog content", () => {
  const html = render({ open: false, taskID: null })
  assert.equal(html, "", "a closed sheet must render nothing")
  assert.equal(html.includes("Changes"), false)
  assert.equal(html.includes("Loading changes"), false)
  assert.equal(html.includes("Fix the thing"), false)
})

test("open sheet with a task renders the title, task meta, and loading state", () => {
  const html = render({ open: true, taskID: "task-1", title: "Fix the thing" })
  assert.ok(html.includes("Changes"), "the dialog title must render")
  assert.ok(
    html.includes("Fix the thing"),
    "the meta must fall back to the task title before the summary loads",
  )
  assert.ok(html.includes("Loading changes…"), "the initial loading state must render")
  assert.ok(html.includes("job-diff"), "the diff body classes must render")
})
