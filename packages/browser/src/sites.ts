// The sites where a bot's profile is signed in, as far as anyone can tell: those
// where a person did something in it, and where the bot filled in a password. A
// bot only acts there with the person's yes.
import fs from "node:fs"
import path from "node:path"
import { isIP } from "node:net"

const hostOf = (address: string): URL | undefined => { const url = URL.parse(address); return url && /^https?:$/.test(url.protocol) ? url : undefined }
/** Rather too much than too little: a sign-in at login.shop.com counts for all of shop.com. */
function whole(name: string): string {
  const parts = name.replace(/\.$/, "").split(".")
  if (isIP(name.replace(/^\[|\]$/g, "")) || parts.length < 3) return parts.join(".")
  return parts.slice(parts.at(-1)!.length === 2 && parts.at(-2)!.length <= 3 ? -3 : -2).join(".")
}

export function openSites(own: string) {
  const file = path.join(own, "sites.json"), all = new Set<string>()
  try { for (const s of JSON.parse(fs.readFileSync(file, "utf8")) as string[]) all.add(s) } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e }
  return {
    add(address: string): void {
      const url = hostOf(address), site = url && whole(url.hostname)
      if (!site || all.has(site)) return
      all.add(site)
      fs.mkdirSync(own, { recursive: true, mode: 0o700 })
      fs.writeFileSync(`${file}.new`, JSON.stringify([...all]), { mode: 0o600 })
      fs.renameSync(`${file}.new`, file)
    },
    /** The exact host that needs a yes, if this address does. A yes for one host is none for the others of its site. */
    asks(address: string, may: readonly string[] = []): string | undefined {
      const url = hostOf(address)
      return url && all.has(whole(url.hostname)) && !may.includes(url.host) ? url.host : undefined
    },
  }
}
export type Sites = ReturnType<typeof openSites>
