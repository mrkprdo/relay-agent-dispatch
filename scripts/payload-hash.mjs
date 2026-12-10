import { createHash } from "node:crypto"
import { readdir, readFile, writeFile } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import { pathToFileURL } from "node:url"
import { currentBuildVersion, displayVersion } from "./version.mjs"

const HASH_DIRS = ["dist/client", "dist-electron"]
const EXCLUDED = new Set(["dist-electron/build-info.json"])

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const files = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...(await listFiles(full)))
    else if (entry.isFile()) files.push(full)
  }
  return files
}

export async function payloadHash(rootDir) {
  const hash = createHash("sha256")
  const files = []
  for (const dir of HASH_DIRS) {
    files.push(...(await listFiles(join(rootDir, dir))))
  }
  const relativePaths = files
    .map((file) => relative(rootDir, file).split(sep).join("/"))
    .filter((path) => !EXCLUDED.has(path))
    .sort()
  for (const path of relativePaths) {
    hash.update(path)
    hash.update("\0")
    hash.update(await readFile(join(rootDir, path)))
    hash.update("\0")
  }
  return hash.digest("hex")
}

export async function writeBuildInfo(rootDir, env = process.env) {
  const payloadSha256 = await payloadHash(rootDir)
  const version = currentBuildVersion(rootDir, env)
  const info = { payloadSha256, version, displayVersion: displayVersion(version) }
  const target = join(rootDir, "dist-electron", "build-info.json")
  await writeFile(target, `${JSON.stringify(info, null, 2)}\n`)
  return payloadSha256
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const hash = await writeBuildInfo(process.cwd())
  console.log(`build-info.json payloadSha256 ${hash}`)
}
