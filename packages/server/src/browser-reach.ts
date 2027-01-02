// How far into the home a bot's browser may go, as its owner set it. It is
// looked up anew for each step. Nobody but Fenir's owner can open the home,
// whatever is saved for someone else's bot.
import { fenirHere, type Fenir, type Reach } from "@fenir/home"
import type { Access, Server } from "./storage.ts"

/** `saved`: what was set for this bot. `port` and `doors`: where Fenir is reached. */
export function openReaches(server: Server, o: { saved: (a: Access, bot: string) => Reach; port: () => number | undefined; doors: () => string[] }) {
  return (a: Access, bot: string): Reach & { fenir: Fenir } => {
    const fenir = fenirHere(o.port() ?? 0, o.doors())
    const owner = server.db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role === "owner"
    return { ...(owner ? o.saved(a, bot) : { home: "closed", administer: false }), fenir }
  }
}
