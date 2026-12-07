import { copyFile, mkdir } from "node:fs/promises"
import { join } from "node:path"

const source = join(process.cwd(), "dist-electron", "build-info.json")
const dir = join(process.cwd(), "release")
const target = join(dir, "build-hash.json")
await mkdir(dir, { recursive: true })
await copyFile(source, target)
console.log(`copied build hash to ${target}`)
