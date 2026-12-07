const { spawnSync } = require("node:child_process")
const { existsSync, mkdirSync, rmSync } = require("node:fs")
const { join } = require("node:path")
const { pathToFileURL } = require("node:url")

const root = join(__dirname, "..")
const buildDir = join(root, "build")
const out = join(buildDir, "icon.png")
mkdirSync(buildDir, { recursive: true })
rmSync(out, { force: true })

const candidates = [
  join(process.env.ProgramFiles ?? "", "Microsoft", "Edge", "Application", "msedge.exe"),
  join(process.env["ProgramFiles(x86)"] ?? "", "Microsoft", "Edge", "Application", "msedge.exe"),
  join(process.env.LOCALAPPDATA ?? "", "Microsoft", "Edge", "Application", "msedge.exe"),
  join(process.env.ProgramFiles ?? "", "Google", "Chrome", "Application", "chrome.exe"),
  join(process.env["ProgramFiles(x86)"] ?? "", "Google", "Chrome", "Application", "chrome.exe"),
  join(process.env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe"),
]
const browser = candidates.find((candidate) => candidate && existsSync(candidate))
if (!browser) {
  console.error("No Edge or Chrome found to rasterize public/favicon.svg")
  process.exit(1)
}

const result = spawnSync(
  browser,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--default-background-color=00000000",
    "--window-size=512,512",
    `--screenshot=${out}`,
    pathToFileURL(join(root, "public", "favicon.svg")).href,
  ],
  { stdio: "ignore" },
)
if (result.error) {
  console.error(`Could not run ${browser}: ${result.error.message}`)
  process.exit(1)
}
if (!existsSync(out)) {
  console.error("Browser did not produce build/icon.png")
  process.exit(1)
}
console.log("wrote build/icon.png (512x512) from public/favicon.svg")
