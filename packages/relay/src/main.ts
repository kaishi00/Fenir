// Starts the relay for iPhone notifications. Only the publisher of an app can run one for it, because it needs the key
// that Apple gave them.
import { randomBytes } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { openApple } from "./apple.ts"
import { relay } from "./relay.ts"

const { env } = process
const need = (name: string): string => env[name] || (() => { throw new Error(`${name} is missing`) })()

/** How many a minute, where the publisher said so. 0: as many as they want. */
function most(name: string, usual: number): number {
  const said = env[name] || String(usual)
  if (!/^\d{1,9}$/.test(said)) throw new Error(`${name} has to be a whole number, or 0 for no limit`)
  return Number(said) || Infinity
}

/** Made at the first start. Without it, every phone has to get a new address. */
function ownKey(file: string): Buffer {
  try { writeFileSync(file, randomBytes(32), { flag: "wx", mode: 0o600 }) } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e }
  const key = readFileSync(file)
  if (key.length !== 32) throw new Error(`${file} isn't a key of this relay`)
  return key
}

const origin = need("RELAY_ORIGIN")
// Without encryption only on this computer, for tests.
if (!/^(https:\/\/[^/]+|http:\/\/127\.0\.0\.1:\d+)\/?$/.test(origin)) throw new Error("RELAY_ORIGIN has to be an https address without a path")
const apple = openApple({ key: readFileSync(need("APPLE_KEY_FILE"), "utf8"), keyId: need("APPLE_KEY_ID"), team: need("APPLE_TEAM_ID"), topic: need("APPLE_TOPIC") }, env.APPLE_AT ? { at: env.APPLE_AT } : {})
const server = relay({ own: ownKey(join(env.RELAY_DATA ?? "/data", "relay.key")), origin, apple, behindProxy: env.RELAY_BEHIND_PROXY === "1", perPhone: most("RELAY_PER_PHONE", 60), perAsker: most("RELAY_PER_ASKER", 60) })
server.listen(Number(env.PORT ?? 8090), env.HOST ?? "0.0.0.0", () => console.log("The relay is running"))
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { server.close(() => { apple.close(); process.exit(0) }); server.closeIdleConnections() })
