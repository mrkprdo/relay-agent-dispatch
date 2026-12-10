import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { ServerControl } from "../../shared/types"
import { MentionField, MentionMenu } from "./MentionField"

type MentionFieldProps = ComponentProps<typeof MentionField>
type MentionMenuProps = ComponentProps<typeof MentionMenu>

const controls: ServerControl[] = [
  { kind: "skill", id: "impeccable", name: "impeccable", description: "Design polished interfaces" },
  { kind: "agent", id: "build", name: "Build", description: "Build the thing" },
  { kind: "command", id: "init", name: "init", description: "" },
]

function renderField(props: Partial<MentionFieldProps>): string {
  return renderToStaticMarkup(
    createElement(MentionField, {
      controls,
      value: "",
      onChange: () => {},
      ...props,
    }),
  )
}

function renderMenu(props: Partial<MentionMenuProps>): string {
  return renderToStaticMarkup(
    createElement(MentionMenu, {
      controls,
      highlight: 0,
      listboxId: "mention-list",
      onSelect: () => {},
      ...props,
    }),
  )
}

test("input mode renders an input with the given field attributes", () => {
  const html = renderField({
    mode: "input",
    className: "input",
    value: "Fix it",
    placeholder: "Fix the auth redirect loop",
    maxLength: 120,
    ariaLabel: "Prompt",
  })
  assert.ok(html.includes("<input"), "input mode must render an input element")
  assert.ok(html.includes('class="input"'), "input mode must carry the input class")
  assert.ok(html.includes('value="Fix it"'), "the input must carry the value")
  assert.ok(
    html.includes('placeholder="Fix the auth redirect loop"'),
    "the input must carry the placeholder",
  )
  assert.match(html, /maxlength="120"/i, "the input must carry maxLength")
  assert.ok(html.includes('aria-label="Prompt"'), "the input must carry the aria label")
  assert.ok(html.includes('role="combobox"'), "the input must announce role combobox")
})

test("input mode is the default mode", () => {
  const html = renderField({ value: "Plain" })
  assert.ok(html.includes("<input"), "omitted mode must render an input element")
  assert.equal(html.includes("<textarea"), false, "omitted mode must not render a textarea")
})

test("textarea mode renders a textarea with rows and the given attributes", () => {
  const html = renderField({
    mode: "textarea",
    className: "textarea",
    value: "Long brief",
    placeholder: "Write the brief",
    rows: 12,
    ariaLabel: "Brief",
  })
  assert.ok(html.includes("<textarea"), "textarea mode must render a textarea element")
  assert.ok(html.includes('class="textarea"'), "textarea mode must carry the textarea class")
  assert.ok(html.includes('rows="12"'), "the textarea must carry the row count")
  assert.ok(html.includes(">Long brief</textarea>"), "the textarea must carry the value")
  assert.ok(html.includes('aria-label="Brief"'), "the textarea must carry the aria label")
})

test("disabled renders a disabled field in both modes", () => {
  assert.ok(renderField({ mode: "input", disabled: true }).includes("disabled"))
  assert.ok(renderField({ mode: "textarea", disabled: true }).includes("disabled"))
})

test("a plain value renders no menu before focus", () => {
  const html = renderField({ value: "Plain text" })
  assert.equal(html.includes("mention-menu"), false, "a plain value must not render a menu")
  assert.equal(html.includes('role="listbox"'), false, "a plain value must not render a listbox")
})

test("an at value renders no menu before focus", () => {
  const html = renderField({ value: "ask @sk" })
  assert.equal(html.includes('role="listbox"'), false, "an unfocused field must not render a listbox")
})

test("menu rows show kind and description text for each control", () => {
  const html = renderMenu({ highlight: 1 })
  assert.ok(html.includes('role="listbox"'), "the menu must announce role listbox")
  assert.ok(html.includes('id="mention-list"'), "the menu must carry the listbox id")
  assert.ok(html.includes('<span class="mention-menu__kind">skill</span>'))
  assert.ok(html.includes('<span class="mention-menu__name" title="@impeccable">@impeccable</span>'))
  assert.ok(
    html.includes('<span class="mention-menu__description">Design polished interfaces</span>'),
  )
  assert.ok(html.includes('<span class="mention-menu__kind">agent</span>'))
  assert.ok(html.includes('<span class="mention-menu__name" title="@build">@build</span>'))
  assert.ok(html.includes('<span class="mention-menu__description">Build the thing</span>'))
  assert.ok(html.includes('<span class="mention-menu__kind">command</span>'))
  assert.ok(html.includes('<span class="mention-menu__name" title="@init">@init</span>'))
})

test("menu marks only the highlighted row as active and selected", () => {
  const html = renderMenu({ highlight: 1 })
  assert.ok(
    html.includes('id="mention-list-option-0" role="option" aria-selected="false"'),
    "the first row must not be selected",
  )
  assert.ok(
    html.includes('id="mention-list-option-1" role="option" aria-selected="true"'),
    "the highlighted row must be selected",
  )
  assert.ok(
    html.includes('class="mention-menu__row is-active"'),
    "the highlighted row must carry is-active",
  )
  assert.equal((html.match(/is-active/g) ?? []).length, 1, "one row must carry is-active")
})

test("menu clamps an out of range highlight to the last row", () => {
  const html = renderMenu({ highlight: 99 })
  assert.ok(html.includes('id="mention-list-option-2" role="option" aria-selected="true"'))
})

test("menu shows the name when the description is empty and the name differs", () => {
  const html = renderMenu({
    controls: [
      { kind: "agent", id: "build", name: "Build agent", description: "" },
    ],
  })
  assert.ok(html.includes('<span class="mention-menu__description">Build agent</span>'))
})

test("menu shows full long name and title with a long description", () => {
  const html = renderMenu({
    controls: [
      {
        kind: "agent",
        id: "general-purpose",
        name: "general-purpose",
        description:
          "General-purpose agent for researching complex questions and executing multi-step tasks",
      },
      {
        kind: "skill",
        id: "browser-automation-tools",
        name: "browser-automation-tools",
        description: "Use the in-app browser to open and read pages and take screenshots",
      },
    ],
  })
  assert.ok(
    html.includes(
      '<span class="mention-menu__name" title="@general-purpose">@general-purpose</span>',
    ),
  )
  assert.ok(
    html.includes(
      '<span class="mention-menu__name" title="@browser-automation-tools">@browser-automation-tools</span>',
    ),
  )
})

test("menu renders nothing for an empty control list", () => {
  assert.equal(renderMenu({ controls: [] }), "", "an empty list must render no menu")
})

test("passes Ctrl Enter and Alt Enter to the parent handler when the menu is open", () => {
  const source = readFileSync(new URL("./MentionField.tsx", import.meta.url), "utf8")
  assert.match(
    source,
    /event\.key === "Enter" && \(event\.ctrlKey \|\| event\.metaKey \|\| event\.altKey\)/,
    "Ctrl Enter, Meta Enter, and Alt Enter must bypass mention selection",
  )
  assert.ok(
    source.includes("onKeyDown?.(event)"),
    "a bypassed Enter key must reach the parent key handler",
  )
})
