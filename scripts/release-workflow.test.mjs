import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8")
const packageApp = readFileSync(new URL("./package-app.mjs", import.meta.url), "utf8")

function stepSection(name) {
  const start = workflow.indexOf(`- name: ${name}`)
  assert.ok(start !== -1, `${name} step must exist`)
  const next = workflow.indexOf("\n      - name:", start + 1)
  return workflow.slice(start, next === -1 ? undefined : next)
}

test("nightly runs on a single daily off-peak cron", () => {
  assert.ok(workflow.includes("schedule:"), "workflow must keep a schedule trigger")
  assert.ok(
    workflow.includes(`cron: "17 3 * * *"`),
    "nightly cron must stay at 17 3 * * * (off the top-of-hour peak that delayed the 02:00 run)",
  )
  assert.equal(
    (workflow.match(/cron:/g) ?? []).length,
    1,
    "workflow must keep exactly one schedule cron",
  )
})

test("push tags and manual dispatch triggers are present", () => {
  assert.ok(workflow.includes("push:"), "workflow must keep the push trigger")
  assert.ok(workflow.includes(`"v*.*.*"`), "workflow must publish version releases for v*.*.* tags")
  assert.ok(workflow.includes(`"v*-*-*"`), "workflow must publish date-hash releases for v*-*-* tags")
  assert.ok(workflow.includes("workflow_dispatch:"), "workflow must keep manual dispatch")
})

test("permissions and concurrency let the nightly publish and complete", () => {
  assert.ok(workflow.includes("contents: write"), "workflow must keep contents: write permission")
  assert.ok(
    workflow.includes("cancel-in-progress: false"),
    "concurrency must not cancel an in-progress nightly run",
  )
})

test("both jobs survive the SHA-256 remote checkout", () => {
  const occurrences = (workflow.match(/GIT_DEFAULT_HASH: sha256/g) ?? []).length
  assert.ok(
    occurrences >= 2,
    "GIT_DEFAULT_HASH: sha256 must be set in both jobs so checkout init+fetch works against the SHA-256 remote",
  )
})

test("packaging never publishes from electron-builder and fails on missing artifacts", () => {
  assert.ok(
    workflow.includes("node scripts/package-app.mjs"),
    "workflow package step must use scripts/package-app.mjs so local and CI packaging share the version override",
  )
  assert.ok(
    packageApp.includes("currentBuildVersion"),
    "package-app must take the build version from scripts/version.mjs",
  )
  assert.ok(
    packageApp.includes("extraMetadata.version="),
    "package-app must pass the build version as an electron-builder extraMetadata override",
  )
  assert.ok(
    packageApp.includes('"--publish"') && packageApp.includes('"never"'),
    "electron-builder must run with --publish never so publishing stays explicit",
  )
  const upload = stepSection("Upload installer artifact")
  assert.ok(
    upload.includes("if-no-files-found: error"),
    "artifact upload must fail when the installer outputs are missing",
  )
  for (const path of ["release/*.exe", "release/latest.yml", "release/build-hash.json"]) {
    assert.ok(upload.includes(path), `artifact upload must include ${path}`)
  }
})

test("nightly and version publishes are guarded by ref", () => {
  const nightly = stepSection("Publish nightly prerelease")
  assert.ok(
    nightly.includes("if: ${{ !startsWith(github.ref, 'refs/tags/v') }}"),
    "nightly prerelease must only publish off tag refs",
  )
  assert.ok(nightly.includes("tag_name: nightly"), "nightly prerelease must use the nightly tag")
  assert.ok(nightly.includes("prerelease: true"), "nightly release must stay a prerelease")

  const version = stepSection("Publish version release")
  assert.ok(
    version.includes("if: ${{ startsWith(github.ref, 'refs/tags/v') }}"),
    "version release must only publish on v tag refs",
  )
  assert.ok(
    !version.includes("if: ${{ !startsWith(github.ref, 'refs/tags/v') }}"),
    "version release must not carry the nightly guard",
  )
})

test("previous nightly is deleted fail-open before publishing so its date refreshes", () => {
  const deletion = stepSection("Delete previous nightly release")
  assert.ok(
    deletion.includes("if: ${{ !startsWith(github.ref, 'refs/tags/v') }}"),
    "nightly deletion must only run off tag refs",
  )
  assert.ok(
    deletion.includes("gh release delete nightly"),
    "workflow must delete the previous nightly release before recreating it",
  )
  assert.ok(deletion.includes("|| true"), "nightly deletion must stay fail-open when no release exists")
  assert.ok(
    !workflow.includes("--cleanup-tag"),
    "nightly deletion must keep the nightly tag so softprops can recreate the release",
  )
  assert.ok(
    workflow.indexOf("- name: Delete previous nightly release") <
      workflow.indexOf("- name: Publish nightly prerelease"),
    "nightly deletion must run before the nightly publish step",
  )
})
