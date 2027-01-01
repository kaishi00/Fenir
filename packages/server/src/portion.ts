// What the owner lets one other person's commands and browsers take of Fenir's own computer. It goes along with each of
// them, so that it counts from the next one on, and the runner there keeps to it (runner/src/share.ts, room.ts).
import { parsePortion, usualPortion, type Portion } from "@fenir/protocol"
import { Refused } from "./commands.ts"
import type { Server } from "./storage.ts"

export const portionOf = (server: Pick<Server, "setting">): Portion => parsePortion({ ...usualPortion, ...JSON.parse(server.setting("portion", () => "{}")) as Partial<Portion> })

export function setPortion(server: Server, person: string, to: Portion): void {
  if (server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change how much of Fenir's computer others may use.")
  server.changeSetting("portion", JSON.stringify(to))
}
