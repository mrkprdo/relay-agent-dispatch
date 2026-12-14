import { createServer } from "node:net"

export const PREFERRED_SERVER_PORT = 4310

export function parseRememberedPort(raw: string | null): number | null {
  if (!raw) return null
  const value = Number(raw.trim())
  return Number.isInteger(value) && value > 0 && value < 65536 ? value : null
}

export function isPortAvailable(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const probe = createServer()
    probe.on("error", () => resolvePromise(false))
    probe.listen(port, host, () => {
      probe.close(() => resolvePromise(true))
    })
  })
}

export function findFreePort(host = "127.0.0.1"): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const probe = createServer()
    probe.on("error", reject)
    probe.listen(0, host, () => {
      const address = probe.address()
      probe.close(() =>
        typeof address === "object" && address !== null
          ? resolvePromise(address.port)
          : reject(new Error("Could not find a free port")),
      )
    })
  })
}

export interface ServerPortOptions {
  preferredPort?: number
  host?: string
  isAvailable?: (port: number, host: string) => Promise<boolean>
  findFreePort?: () => Promise<number>
}

export async function selectServerPort(
  options: ServerPortOptions = {},
): Promise<number> {
  const preferredPort = options.preferredPort ?? PREFERRED_SERVER_PORT
  const host = options.host ?? "127.0.0.1"
  const isAvailable = options.isAvailable ?? isPortAvailable
  const findEphemeral = options.findFreePort ?? (() => findFreePort(host))
  return (await isAvailable(preferredPort, host)) ? preferredPort : findEphemeral()
}
