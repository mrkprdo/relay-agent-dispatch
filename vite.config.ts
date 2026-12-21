import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import { currentBuildVersion } from "./scripts/version.mjs"

function devToken(): string {
  const dataDir = process.env.RELAY_DATA_DIR
    ? resolve(process.env.RELAY_DATA_DIR)
    : resolve(process.cwd(), "data")
  const file = resolve(dataDir, "relay-token")
  try {
    return existsSync(file) ? readFileSync(file, "utf8").trim() : ""
  } catch {
    return ""
  }
}

function relayDevAuth(): Plugin {
  return {
    name: "relay-dev-auth",
    transformIndexHtml(html) {
      const token = devToken()
      if (!token || html.includes('name="relay-api-token"')) return html
      return html.replace(
        "</head>",
        `    <meta name="relay-api-token" content="${token}" />\n  </head>`,
      )
    },
  }
}

export default defineConfig({
  plugins: [react(), relayDevAuth()],
  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(
      currentBuildVersion(process.cwd(), process.env),
    ),
  },
  server: {
    port: 4311,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4310",
        configure(proxy) {
          proxy.on("proxyReq", (proxyReq) => {
            const token = devToken()
            if (token) proxyReq.setHeader("x-relay-token", token)
          })
        },
      },
    },
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    sourcemap: false,
  },
})
