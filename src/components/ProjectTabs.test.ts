import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const tabs = readFileSync(new URL("./ProjectTabs.tsx", import.meta.url), "utf8")
const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8")
const manual = readFileSync(new URL("../manual/content.ts", import.meta.url), "utf8")

test("ProjectTabs carries projects, activePath and onSelect props", () => {
  assert.ok(tabs.includes("projects: ProjectSummary[]"), "props must carry projects")
  assert.ok(tabs.includes("activePath: string"), "props must carry activePath")
  assert.ok(
    tabs.includes("onSelect: (path: string) => void"),
    "props must carry onSelect",
  )
  assert.ok(
    tabs.includes("export function ProjectTabs({ projects, activePath, onSelect }"),
    "ProjectTabs must use the three props",
  )
})

test("ProjectTabs gives a tablist with tab buttons and aria-selected state", () => {
  assert.ok(tabs.includes('className="project-tabs"'), "tab strip class must exist")
  assert.ok(tabs.includes('role="tablist"'), "tab strip must carry the tablist role")
  assert.ok(tabs.includes('role="tab"'), "tab buttons must carry the tab role")
  assert.ok(
    tabs.includes("aria-selected={isActive}"),
    "tab buttons must carry aria-selected state",
  )
  assert.ok(
    tabs.includes('className={`project-tab${isActive ? " is-active" : ""}`}'),
    "active tab button must carry the is-active class",
  )
  assert.ok(
    tabs.includes("onClick={() => onSelect(project.path)}"),
    "tab button click must call onSelect with the project path",
  )
})

test("ProjectTabs gives a path title, a short name and no close button", () => {
  assert.ok(tabs.includes("title={project.path}"), "tab button must carry the path title")
  assert.ok(
    tabs.includes('<span className="project-tab__name">{projectName(project.path)}</span>'),
    "tab button must show the short project name",
  )
  assert.ok(!tabs.includes('name="x"'), "tab button must not carry a close icon")
  assert.ok(!tabs.includes("Close"), "tab button must not carry close text")
})

test("ProjectTabs disables missing folders and gives null for zero projects", () => {
  assert.ok(
    tabs.includes("disabled={!project.exists}"),
    "tab button must disable when exists is false",
  )
  assert.ok(
    tabs.includes("if (projects.length === 0) return null"),
    "zero project list must give a null result",
  )
})

test("ProjectTabs shows count badges above zero only", () => {
  for (const field of ["active", "failed", "pendingPermissions", "pendingInquiries"]) {
    assert.ok(
      tabs.includes(`project.${field}`),
      `badges must read project.${field}`,
    )
  }
  assert.ok(
    tabs.includes(".filter((badge) => badge.value > 0)"),
    "badges must show only counts above zero",
  )
  assert.ok(
    tabs.includes("project-tab__badge"),
    "badges must carry the badge class",
  )
})

test("App gives ProjectTabs to the layout between Topbar and main", () => {
  assert.ok(
    app.includes('import { ProjectTabs } from "./components/ProjectTabs"'),
    "App must import ProjectTabs",
  )
  const topbarEnd = app.indexOf("/>", app.indexOf("<Topbar"))
  const start = app.indexOf("<ProjectTabs")
  const mainStart = app.indexOf("<main", start)
  assert.ok(start !== -1, "App must render ProjectTabs")
  assert.ok(topbarEnd !== -1 && start > topbarEnd, "ProjectTabs must follow Topbar")
  assert.ok(mainStart !== -1 && start < mainStart, "ProjectTabs must precede main")
  const block = app.slice(start, app.indexOf("/>", start))
  assert.ok(block.includes("projects={state.projects}"), "ProjectTabs must carry projects")
  assert.ok(
    block.includes("activePath={state.settings.projectPath}"),
    "ProjectTabs must carry activePath",
  )
  assert.ok(
    block.includes("onSelect={(path) => void selectProject(path)}"),
    "ProjectTabs must carry onSelect",
  )
})

test("manual gives Open a project text and tab strip text", () => {
  assert.ok(manual.includes("Open a project"), "manual must name Open a project")
  assert.ok(
    manual.includes("Open projects appear as tabs below the top bar"),
    "manual must give tab strip text",
  )
  assert.ok(!manual.includes("project chip in the top bar"), "manual must drop chip text")
})
