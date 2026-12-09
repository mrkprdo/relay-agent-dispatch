import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ConfirmDialog } from "./ConfirmDialog"

type ConfirmDialogProps = ComponentProps<typeof ConfirmDialog>

function render(props: Partial<ConfirmDialogProps>): string {
  return renderToStaticMarkup(
    createElement(ConfirmDialog, {
      open: false,
      title: "Delete job?",
      message: "This cannot be undone.",
      confirmLabel: "Delete",
      onClose: () => {},
      onConfirm: () => {},
      ...props,
    }),
  )
}

test("closed dialog renders no markup in any tone", () => {
  assert.equal(render({ open: false }), "", "a closed dialog must render nothing")
  assert.equal(
    render({ open: false, tone: "danger" }),
    "",
    "a closed danger dialog must render nothing",
  )
  assert.equal(
    render({ open: false }).includes("This cannot be undone."),
    false,
    "a closed dialog must not leak its message",
  )
})

test("open dialog cannot render under SSR because Sheet portals to document.body", () => {
  assert.throws(
    () => render({ open: true }),
    /document is not defined/,
    "open ConfirmDialog needs a DOM document for the Sheet portal",
  )
})
