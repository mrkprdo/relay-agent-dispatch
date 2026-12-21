import { build } from "esbuild"
import { writeBuildInfo } from "./payload-hash.mjs"

await build({
  entryPoints: ["server/index.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: false,
  outfile: "dist-electron/server.mjs",
  external: ["node-pty"],
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: "info",
})

await build({
  entryPoints: ["electron/main.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  sourcemap: false,
  outfile: "dist-electron/main.cjs",
  external: ["electron"],
  logLevel: "info",
})

await build({
  entryPoints: ["electron/preload.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  sourcemap: false,
  outfile: "dist-electron/preload.cjs",
  external: ["electron"],
  logLevel: "info",
})

await writeBuildInfo(process.cwd())
