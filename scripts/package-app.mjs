import { spawnSync } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { currentBuildVersion } from "./version.mjs"

function runStep(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} exited with ${result.status}`)
}

export async function packageApp(rootDir, extraArgs = []) {
  const root = rootDir ?? process.cwd()
  const version = currentBuildVersion(root)
  const packagePath = join(root, "package.json")
  const original = await readFile(packagePath, "utf8")
  const parsed = JSON.parse(original)
  parsed.version = version
  await writeFile(packagePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8")
  try {
    runStep(
      process.execPath,
      [
        join(root, "node_modules", "electron-builder", "cli.js"),
        "--publish",
        "never",
        `-c.extraMetadata.version=${version}`,
        ...extraArgs,
      ],
      root,
    )
    runStep(process.execPath, [join(root, "scripts", "copy-build-hash.mjs")], root)
  } finally {
    await writeFile(packagePath, original, "utf8")
  }
  return version
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const version = await packageApp(process.cwd(), process.argv.slice(2))
    console.log(`packaged version ${version}`)
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
