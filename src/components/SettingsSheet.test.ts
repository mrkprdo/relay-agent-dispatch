import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { DEFAULT_THEME, SOURCE_COLORS } from "../theme"
import { SourceColorSwatches } from "./SettingsSheet"

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8")
const componentSource = readFileSync(new URL("./SettingsSheet.tsx", import.meta.url), "utf8")

function ruleBody(selector: string): string {
  let from = 0
  while (true) {
    const start = css.indexOf(selector, from)
    assert.ok(start !== -1, `expected a ${selector} rule`)
    const next = css[start + selector.length]
    if (next !== undefined && /[A-Za-z0-9_-]/.test(next)) {
      from = start + selector.length
      continue
    }
    const open = css.indexOf("{", start)
    const close = css.indexOf("}", open)
    assert.ok(open !== -1 && close !== -1, `unterminated ${selector} rule`)
    return css.slice(open + 1, close)
  }
}

function render(source: string): string {
  return renderToStaticMarkup(
    createElement(SourceColorSwatches, { source, onChange: () => {} }),
  )
}

function buttonTags(html: string): string[] {
  return [...html.matchAll(/<button[^>]*>/g)].map((match) => match[0])
}

function labelTag(html: string): string {
  const tag = html.match(/<label[^>]*>/)?.[0]
  assert.ok(tag, "expected a custom swatch label element")
  return tag
}

function inputTag(html: string): string {
  const tag = html.match(/<input[^>]*>/)?.[0]
  assert.ok(tag, "expected a color input element")
  return tag
}

test("SourceColorSwatches renders the six preset swatches in order", () => {
  const html = render(SOURCE_COLORS[0]?.value ?? "")
  const buttons = buttonTags(html)
  assert.equal(buttons.length, 6, "six preset swatches must render")
  assert.equal(SOURCE_COLORS.length, 6)
  for (const [index, color] of SOURCE_COLORS.entries()) {
    const tag = buttons[index] ?? ""
    assert.ok(tag.includes(`aria-label="${color.name}"`), `swatch ${index} must carry its name`)
    assert.ok(tag.includes(`title="${color.name}"`), `swatch ${index} must carry its title`)
    assert.ok(
      tag.toLowerCase().includes(`background-color:${color.value.toLowerCase()}`),
      `swatch ${index} must carry its background color`,
    )
  }
})

test("preset value selects only the matching preset swatch", () => {
  for (const color of SOURCE_COLORS) {
    const html = render(color.value.toLowerCase())
    const buttons = buttonTags(html)
    const selected = buttons.filter((tag) => tag.includes("is-selected"))
    assert.equal(selected.length, 1, `${color.name} must select exactly one preset swatch`)
    assert.ok(
      (selected[0] ?? "").includes(`aria-label="${color.name}"`),
      `${color.name} must select the ${color.name} swatch`,
    )
    assert.ok(
      (selected[0] ?? "").includes('aria-pressed="true"'),
      `${color.name} swatch must set aria-pressed=true`,
    )
    assert.ok(
      labelTag(html).includes('class="swatch swatch--custom"'),
      "a preset value must not select the custom swatch",
    )
    assert.doesNotMatch(
      labelTag(html),
      /background-color/,
      "a preset value must not give the custom swatch a background color",
    )
  }
})

test("custom value selects only the custom swatch with its background color", () => {
  const html = render("#ff8800")
  const buttons = buttonTags(html)
  assert.equal(
    buttons.filter((tag) => tag.includes("is-selected")).length,
    0,
    "a custom value must not select any preset swatch",
  )
  for (const tag of buttons) {
    assert.ok(tag.includes('aria-pressed="false"'), "preset swatches must set aria-pressed=false")
  }
  const label = labelTag(html)
  assert.ok(
    label.includes('class="swatch swatch--custom is-selected"'),
    "a custom value must select the custom swatch",
  )
  assert.ok(
    label.toLowerCase().includes("background-color:#ff8800"),
    "the custom swatch must carry the custom background color",
  )
})

test("color input renders after the six preset swatches inside the custom label", () => {
  const html = render("#ff8800")
  const lastPreset = html.lastIndexOf(`aria-label="${SOURCE_COLORS[5]?.name}"`)
  const labelIndex = html.indexOf("<label")
  const inputIndex = html.indexOf("<input")
  assert.ok(lastPreset >= 0, "the last preset swatch must render")
  assert.ok(labelIndex > lastPreset, "the custom swatch label must render after the presets")
  assert.ok(inputIndex > labelIndex, "the color input must render inside the custom label")
  const input = inputTag(html)
  assert.ok(input.includes('type="color"'), "the input must be a color input")
  assert.ok(input.includes('class="swatch__input"'), "the input must carry swatch__input")
  assert.ok(input.includes('aria-label="Custom color"'), "the input must carry its aria-label")
  assert.ok(input.includes('title="Custom color"'), "the input must carry its title")
  assert.ok(
    labelTag(html).includes('class="swatch swatch--custom'),
    "the label must carry the custom classes",
  )
})

test("color input value normalizes the source and falls back to the default source", () => {
  assert.ok(
    inputTag(render("#FF8800")).includes('value="#ff8800"'),
    "the input value must normalize an uppercase custom value",
  )
  assert.ok(
    inputTag(render("006A6A")).includes('value="#006a6a"'),
    "the input value must normalize a preset value without a leading hash",
  )
  assert.ok(
    inputTag(render("invalid")).includes(`value="${DEFAULT_THEME.source}"`),
    "the input value must fall back to the default source for an invalid value",
  )
})

test("custom swatch background color uses the normalized source value", () => {
  for (const source of ["#FF8800", "FF8800", "  #AaBbCc  "]) {
    const expected = source.trim().toLowerCase().replace(/^#/, "")
    assert.ok(
      labelTag(render(source)).includes(`background-color:#${expected}`),
      `the custom swatch must carry a normalized background color for ${source}`,
    )
  }
})

test("custom swatch and color input carry the picker styles", () => {
  const custom = ruleBody(".swatch--custom")
  assert.ok(custom.includes("display: grid"), "the custom swatch must center its content")
  assert.ok(custom.includes("place-items: center"), "the custom swatch must center its content")
  assert.ok(custom.includes("border-radius: 50%"), "the custom swatch must be a circle")
  assert.ok(custom.includes("conic-gradient("), "the custom swatch must show a conic gradient")
  assert.ok(custom.includes("cursor: pointer"), "the custom swatch must use a pointer cursor")
  const selected = ruleBody(".swatch--custom.is-selected")
  assert.ok(
    selected.includes("background-image: none"),
    "a selected custom swatch must drop the conic gradient for the solid color",
  )
  const focus = ruleBody(".swatch--custom:focus-within")
  assert.ok(
    focus.includes("outline: 3px solid var(--md-sys-color-primary)"),
    "the custom swatch must show a focus-within outline",
  )
  assert.ok(
    ruleBody(".swatch").includes("position: relative"),
    "the swatch must anchor the absolute color input",
  )
  const input = ruleBody(".swatch__input")
  assert.ok(input.includes("position: absolute"), "the color input must be absolute positioned")
  assert.ok(input.includes("inset: 0"), "the color input must cover the swatch")
  assert.ok(input.includes("width: 100%"), "the color input must fill the swatch width")
  assert.ok(input.includes("height: 100%"), "the color input must fill the swatch height")
  assert.ok(input.includes("opacity: 0"), "the color input must be visually hidden")
  assert.ok(input.includes("cursor: pointer"), "the color input must use a pointer cursor")
})

test("Appearance wires the swatches to theme.setSource", () => {
  assert.ok(
    componentSource.includes(
      "<SourceColorSwatches source={theme.source} onChange={theme.setSource} />",
    ),
    "SettingsSheet must give the current source and theme.setSource to the swatches",
  )
  assert.ok(componentSource.includes('type="color"'), "the picker must use a color input")
  assert.ok(
    componentSource.includes("onInput={(event) => onChange(event.currentTarget.value)}"),
    "the color input must report live input changes",
  )
  assert.ok(
    componentSource.includes("onChange={(event) => onChange(event.target.value)}"),
    "the color input must report change events",
  )
})

test("ModelField adds a search input before the model select", () => {
  const queries = [
    'const [query, setQuery] = useState("")',
    "filterGroupedModels(grouped, query)",
    'type="search"',
    'className="input"',
    'placeholder="Search models"',
    "value={query}",
    "onChange={(event) => setQuery(event.target.value)}",
    "disabled={disabled}",
    "aria-label={`Search models for ${label}`}",
    "<option disabled>No models match</option>",
    "filteredGrouped.map",
  ]
  for (const query of queries) {
    assert.ok(componentSource.includes(query), `ModelField source must include ${query}`)
  }
  const modelFieldStart = componentSource.indexOf("function ModelField")
  assert.ok(modelFieldStart !== -1, "ModelField must exist")
  const modelFieldSource = componentSource.slice(modelFieldStart)
  const searchIndex = modelFieldSource.indexOf('type="search"')
  const selectIndex = modelFieldSource.indexOf("<select")
  const emptyIndex = modelFieldSource.indexOf("{emptyLabel}")
  const savedIndex = modelFieldSource.indexOf("(saved)")
  const groupsIndex = modelFieldSource.indexOf("filteredGrouped.map")
  assert.ok(searchIndex !== -1 && selectIndex !== -1, "ModelField must include search and select")
  assert.ok(searchIndex < selectIndex, "search input must render before the select")
  assert.ok(emptyIndex !== -1 && emptyIndex < groupsIndex, "empty option must render before filtered groups")
  assert.ok(savedIndex !== -1 && savedIndex < groupsIndex, "saved option must render before filtered groups")
  assert.equal(
    componentSource.split("<ModelField").length - 1,
    4,
    "planner, subagent, verifier, and specialty fields must all use ModelField",
  )
})

test("invalid value selects no swatch", () => {
  const html = render("invalid")
  assert.doesNotMatch(html, /is-selected/, "an invalid value must select no swatch")
  assert.ok(
    labelTag(html).includes('class="swatch swatch--custom"'),
    "an invalid value must render the bare custom swatch class",
  )
})
