// Extra computers: a Mac or a PC of someone's, paired with a code, whose Fenir runs what
// their bots send there. The bots of its person alone can use it, and by the name that
// the person gave it.
import { fold, ownNameOf, type Machines } from "./machines.ts"
import type { Approvals } from "./approvals.ts"
import type { Chats } from "./chats.ts"
import { Refused, type Commands } from "./commands.ts"
import type { Pairing } from "./pairing.ts"
import { NotFound, transaction, type Access, type Server } from "./storage.ts"

/** What the person reads when they are asked about a command there. What their yes counts for is in `target` too, see `targetOf`. */
export const onComputer = (command: string, name: string, reaches = ""): string => `${command}\n\nOn ${name}${reaches ? `, it reaches ${reaches}` : ""}.`
export type Computer = { id: string; name: string; platform: string }

export function openComputers(server: Server, chats: Chats, commands: Pick<Commands, "removeRunner">, pairing: Pick<Pairing, "newCode" | "own">, machines: Pick<Machines, "names">, approvals: Pick<Approvals, "forgetAt">, o: { changed(person: string): void }) {
  const list = (a: Access): Computer[] => (server.personalSpace(a.person) === a.space
    ? server.db.prepare("SELECT id, name, platform FROM runners WHERE person = ? AND kind = 'remote' AND fingerprint IS NOT NULL ORDER BY name COLLATE NOCASE").all(a.person) as Computer[] : [])
  const same = (x: string, y: string) => fold(x) === fold(y)
  return {
    list,
    find: (a: Access, name: string): Computer | undefined => list(a).find((x) => same(x.name, name)),
    /** The very one that was meant before, if it is still theirs. */
    still(a: Access, id: string, name: string): Computer {
      const x = list(a).find((x) => x.id === id)
      if (!x) throw new Refused(`${name} was removed from Fenir meanwhile, so nothing ran.`)
      return x
    },
    /** What to type there. `name`: how the person calls it. */
    code(a: Access, name: string | undefined): string {
      if (name === undefined) return pairing.newCode(a.person)
      const it = ownNameOf(name)
      if ([...list(a).map((x) => x.name), ...machines.names(a)].some((x) => same(x, it))) throw new Refused(`There is a computer named "${it}" already. Give this one another name.`)
      return pairing.newCode(a.person, it)
    },
    /** What was allowed there goes too. */
    remove(a: Access, id: string): void {
      pairing.own(a.person, id)
      const x = list(a).find((x) => x.id === id)
      commands.removeRunner(id) // or it is refused: Fenir's own can't be
      if (!x) throw new NotFound()
      const db = chats.open(a)
      transaction(db, () => approvals.forgetAt(db, x.id))
      o.changed(a.person)
      chats.saved(a.space)
    },
  }
}
export type Computers = ReturnType<typeof openComputers>
