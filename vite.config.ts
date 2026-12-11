import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { currentBuildVersion } from "./scripts/version.mjs"

export default defineConfig({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(
      currentBuildVersion(process.cwd(), process.env),
    ),
  },
  server: {
    port: 4311,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:4310",
    },
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    sourcemap: false,
  },
})
