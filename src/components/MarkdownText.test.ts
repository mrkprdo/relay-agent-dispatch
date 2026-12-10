import assert from "node:assert/strict"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { MessagePart } from "../../shared/message-parts"
import { MarkdownText } from "./MarkdownText"
import { MessageContent } from "./MessageContent"

function render(text: string, className?: string): string {
  return renderToStaticMarkup(createElement(MarkdownText, { text, className }))
}

function renderParts(parts: MessagePart[]): string {
  return renderToStaticMarkup(createElement(MessageContent, { parts }))
}

test("title renders an h1 element in the markdown-text wrapper", () => {
  const html = render("# Hello title\n\nBody text.", "brief")
  assert.ok(html.includes('class="markdown-text brief"'), html)
  assert.ok(html.includes("<h1>Hello title</h1>"), html)
  assert.ok(html.includes("<p>Body text.</p>"), html)
})

test("list renders a ul element with li elements", () => {
  const html = render("- One item\n- Two item")
  assert.ok(html.includes("<ul>"), html)
  assert.ok(html.includes("<li>One item</li>"), html)
  assert.ok(html.includes("<li>Two item</li>"), html)
})

test("code block renders a pre element with a code element", () => {
  const html = render("```\nconst x = 1\n```")
  assert.ok(html.includes("<pre>"), html)
  assert.ok(html.includes("<code>const x = 1\n</code>"), html)
})

test("table renders a table element with th and td elements", () => {
  const html = render("| Name | Value |\n| --- | --- |\n| Alpha | 1 |")
  assert.ok(html.includes("<table>"), html)
  assert.ok(html.includes("<th>Name</th>"), html)
  assert.ok(html.includes("<td>Alpha</td>"), html)
  assert.ok(html.includes("<td>1</td>"), html)
})

test("raw HTML does not render a script element", () => {
  const html = render("<script>alert(1)</script>\n\n<strong>Bold text</strong> plain")
  assert.doesNotMatch(html, /<script/, html)
  assert.doesNotMatch(html, /<strong>/, html)
  assert.ok(html.includes("Bold text"), html)
})

test("javascript link does not render a javascript href", () => {
  const html = render("[Click](javascript:alert(1))")
  assert.doesNotMatch(html, /javascript:/i, html)
  assert.ok(html.includes('target="_blank"'), html)
  assert.ok(html.includes('rel="noreferrer"'), html)
})

test("text part markdown list renders list elements in transcript HTML", () => {
  const html = renderParts([
    { type: "text", text: "- One item\n- Two item" },
  ])
  assert.ok(html.includes('class="markdown-text message__text"'), html)
  assert.ok(html.includes("<ul>"), html)
  assert.ok(html.includes("<li>One item</li>"), html)
  assert.ok(html.includes("<li>Two item</li>"), html)
})

test("project brief markdown list renders list elements", () => {
  const html = renderParts([
    {
      type: "project",
      project: { brief: "- Stack item\n- Command item" },
      raw: "",
    },
  ])
  assert.ok(html.includes('class="markdown-text data-block__copy"'), html)
  assert.ok(html.includes("<ul>"), html)
  assert.ok(html.includes("<li>Stack item</li>"), html)
  assert.ok(html.includes("<li>Command item</li>"), html)
})

test("verify summary markdown list renders list elements", () => {
  const html = renderParts([
    {
      type: "verify",
      verify: {
        passed: true,
        summary: "- Test passed\n- Build passed",
        issues: [],
      },
      raw: "",
    },
  ])
  assert.ok(html.includes('class="markdown-text data-block__copy"'), html)
  assert.ok(html.includes("<ul>"), html)
  assert.ok(html.includes("<li>Test passed</li>"), html)
  assert.ok(html.includes("<li>Build passed</li>"), html)
})

test("null and empty text render an empty markdown-text wrapper", () => {
  const nullHtml = renderToStaticMarkup(createElement(MarkdownText, { text: null }))
  assert.equal(nullHtml, '<div class="markdown-text"></div>')
  const emptyHtml = render("")
  assert.equal(emptyHtml, '<div class="markdown-text"></div>')
})

test("normal link renders target _blank and rel noreferrer", () => {
  const html = render("[Example](https://example.com/page)")
  assert.ok(html.includes('href="https://example.com/page"'), html)
  assert.ok(html.includes('target="_blank"'), html)
  assert.ok(html.includes('rel="noreferrer"'), html)
  assert.ok(html.includes(">Example</a>"), html)
})
