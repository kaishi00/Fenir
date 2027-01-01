// What Fenir itself is reached by, such as fenir.example.com or nas:8420. A bot
// opens none of it, unless it may administer Fenir. Nobody types them in: they are where its owner comes from.
import net from "node:net"
import type { Server } from "../storage.ts"

const most = 20
/** Whether it is an address and no name. */
const isIp = (door: string) => net.isIP(nameOf(door).replace(/^\[|\]$/g, "")) > 0
/** Of a name with or without a port. */
const nameOf = (door: string) => (URL.parse(`http://${door}`)?.hostname ?? "").replace(/\.$/, "")

export function openNames(server: Server) {
  let all = JSON.parse(server.setting("own-names", () => "[]")) as string[]
  return {
    /** The names alone. */
    all: (): string[] => [...new Set(all.filter((door) => !isIp(door)).map(nameOf))],
    /** Each with its port, if it isn't a website's usual one. */
    doors: (): string[] => all,
    /** `host`: what a signed-in person's request was sent to. */
    saw(person: string, host: string | undefined): void {
      const url = host === undefined ? undefined : URL.parse(`http://${host}`), door = url ? `${nameOf(url.host)}${url.port && `:${url.port}`}` : ""
      if (!door || all.includes(door) || server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") return
      all = [...all, door]
      for (const ip of [true, false]) { const its = all.filter((d) => isIp(d) === ip); if (its.length > most) all = all.filter((d) => d !== its[0]) } // addresses never push out a name
      server.changeSetting("own-names", JSON.stringify(all))
    },
  }
}
