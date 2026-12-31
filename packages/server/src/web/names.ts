// The names that Fenir itself is reached by, such as fenir.example.com. A bot
// opens none of them. Nobody types them in: they are where its owner comes from.
import net from "node:net"
import type { Server } from "../storage.ts"

const most = 20

export function openNames(server: Server) {
  let all = JSON.parse(server.setting("own-names", () => "[]")) as string[]
  return {
    all: (): string[] => all,
    /** `host`: what a signed-in person's request was sent to. */
    saw(person: string, host: string | undefined): void {
      const name = host === undefined ? undefined : URL.parse(`http://${host}`)?.hostname.replace(/\.$/, "")
      if (!name || net.isIP(name.replace(/^\[|\]$/g, "")) || all.includes(name) || server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") return
      all = [...all, name].slice(-most)
      server.changeSetting("own-names", JSON.stringify(all))
    },
  }
}
