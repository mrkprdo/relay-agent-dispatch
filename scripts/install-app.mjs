import { spawn } from "node:child_process"
import { readdir, stat } from "node:fs/promises"
import { join, resolve } from "node:path"

if (process.platform !== "win32") {
  console.error("install is only supported on Windows: the packaged app is a Windows NSIS installer.")
  process.exit(1)
}

const releaseDir = resolve("release")
const candidates = []
try {
  for (const name of await readdir(releaseDir)) {
    if (!/Setup.*\.exe$/i.test(name)) continue
    const path = join(releaseDir, name)
    candidates.push({ path, mtime: (await stat(path)).mtimeMs })
  }
} catch {
  candidates.length = 0
}

if (candidates.length === 0) {
  console.error("No installer found in release/. Run `npm run package` first.")
  process.exit(1)
}

candidates.sort((a, b) => b.mtime - a.mtime)
const installer = candidates[0].path
console.log(`Installing ${installer} ...`)

const child = spawn(installer, ["/S"], { stdio: "inherit" })
child.on("error", (error) => {
  console.error(`Could not run the installer: ${error.message}`)
  process.exit(1)
})
child.on("close", (code) => {
  if (code === 0) {
    console.log("Relay installed.")
  } else {
    console.error(`Installer exited with code ${code ?? "unknown"}.`)
  }
  process.exit(code ?? 1)
})
