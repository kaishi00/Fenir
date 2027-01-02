// Other machines that the bots of Fenir's owner can run commands on, over SSH. The owner
// adds each one. Fenir's own computer reaches it with the owner's own keys, which never
// come here: here is only its address, and the key by which it shows that it is the same one.
import { createHash } from "node:crypto"
import { list, object, parseMachineLook, text, type Bot, type Machine, type MachineAddress, type MachineAt, type MachineLook, type MachineSuggestion } from "@fenir/protocol"
import type { Approvals } from "./approvals.ts"
import type { Chats } from "./chats.ts"
import { Refused, type Commands } from "./commands.ts"
import { reach, type RunnerAsks } from "./runner-asks.ts"
import { NotFound, transaction, type Access, type Server } from "./storage.ts"

type Row = { id: string; name: string; host: string; user: string | null; port: number | null; key: string; plain: number; here: number; system: string | null }
export const ownersOnly = "Only Fenir's owner can use other machines."
/** A bot names it, and a person reads it in a question, so it is one short line. */
export function ownNameOf(x: string): string {
  const name = x.normalize("NFC").replace(/\s+/g, " ").trim()
  if (!name || name.length > 40 || /[^\p{L}\p{M}\p{N} ._()'-]/u.test(name)) throw new Refused("A machine's name has 1 to 40 letters and numbers.")
  return name
}

/** Two that differ only in this are one name. */
export const fold = (name: string) => name.normalize("NFC").trim().toLowerCase()

export function openMachines(server: Server, chats: Chats, commands: Pick<Commands, "ready" | "lookAgainAt">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, approvals: Pick<Approvals, "forget">, o: { /** Why nobody's commands leave the box on Fenir's computer, if that is so. */ onlyBoxed(): string | undefined; changed(person: string): void; taken?(a: Access, name: string): boolean; now?: (() => number) | undefined }) {
  const now = o.now ?? Date.now
  const isOwner = (a: Access) => server.db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role === "owner" && server.personalSpace(a.person) === a.space
  const own = (a: Access) => { if (!isOwner(a)) throw new Refused(ownersOnly); return chats.open(a) }
  const at = (r: Row): MachineAt => ({ id: r.id, name: r.name, host: r.host, key: r.key, ...(r.user === null ? {} : { user: r.user }), ...(r.port === null ? {} : { port: r.port }), ...(r.plain ? { plain: true } : {}) })
  const shown = (r: Row): Machine => ({ ...at(r), id: r.id, ...(r.here ? { here: true } : {}), system: r.system, fingerprint: `SHA256:${createHash("sha256").update(Buffer.from(r.key.split(" ")[1]!, "base64")).digest("base64").replace(/=+$/, "")}` })
  const rows = (a: Access) => (isOwner(a) ? chats.open(a).prepare("SELECT * FROM machines ORDER BY name COLLATE NOCASE").all() as Row[] : [])
  function row(a: Access, id: string): Row {
    const r = rows(a).find((x) => x.id === id) // nobody else has any
    if (!r) throw new NotFound()
    return r
  }
  async function ask(a: Access, what: object, signal: AbortSignal | undefined): Promise<unknown> {
    own(a)
    return runnerAsks.ask(a, await reach(commands, runnerAsks, a, signal), "machines", what, { signal, most: 1 << 18 })
  }
  async function look(a: Access, m: MachineAddress, signal?: AbortSignal): Promise<MachineLook> {
    const l = parseMachineLook(await ask(a, { do: "look", machine: m }, signal)), why = l.here && o.onlyBoxed()
    if (why) throw new Refused(`This is the computer that Fenir runs on. ${why}`)
    return l
  }

  async function again(a: Access, id: string, signal?: AbortSignal): Promise<MachineLook> {
    const { host, user, port } = at(row(a, id))
    return look(a, { host, ...(user === undefined ? {} : { user }), ...(port === undefined ? {} : { port }) }, signal)
  }

  return {
    list: (a: Access): Machine[] => rows(a).map(shown),
    /** Those that a bot can name. */
    names: (a: Access): string[] => rows(a).map((r) => r.name),
    /** The same for a bot that stays in the box: a command on Fenir's own computer would be past it. */
    namesBoxed: (a: Access): string[] => rows(a).filter((r) => !r.here).map((r) => r.name),
    /** How a command gets there, as the owner has it now. `id`: if it has to be the very one that was meant before. */
    named(a: Access, name: string, id?: string): { id: string; at: MachineAt; here: boolean } {
      const r = rows(a).find((x) => fold(x.name) === fold(name))
      if (!r || (id !== undefined && r.id !== id)) throw new Refused(id === undefined ? "There is no machine of this name. A person adds one in Settings, Machines." : `${name} was removed from Fenir meanwhile, so nothing ran.`)
      return { id: r.id, at: at(r), here: r.here === 1 }
    },
    /** Whether it is still there, and not another one of its name. */
    has: (a: Access, id: string | undefined): boolean => rows(a).some((r) => r.id === id),
    /** Why a command that was asked for may not begin there any more. `level`: how far the bot's commands go now. `said`: whether the person allowed this very command, or allows all of them there now. */
    refuses(a: Access, m: MachineAt, level: Bot["commands"], said: () => boolean): string | undefined {
      const r = rows(a).find((x) => x.id === m.id)
      if (!r) return `${m.name} was removed from Fenir meanwhile, so nothing ran.`
      return level === "off" || (r.here && level === "contained") || (level !== "trusted" && !said()) ? "What this bot may do with commands was changed meanwhile, so this didn't run." : undefined
    },
    look,
    async suggestions(a: Access, signal?: AbortSignal): Promise<MachineSuggestion[]> {
      const there = new Set(rows(a).map((r) => r.host))
      return list(await ask(a, { do: "suggest" }, signal), "suggestions", (x) => { const s = object(x, "suggestion"); return { host: text(s.host, "host"), ...(s.at === undefined ? {} : { at: text(s.at, "at") }) } }).filter((s) => !there.has(s.host))
    },
    /** `key`: the one that the person saw. It is looked at once more, so that what is saved is what is there. */
    async add(a: Access, id: string, x: MachineAddress & { name: string; key: string }, signal?: AbortSignal): Promise<Machine> {
      const db = own(a), there = db.prepare("SELECT * FROM machines WHERE id = ?").get(id) as Row | undefined
      if (there) return shown(there)
      const name = ownNameOf(x.name)
      const free = () => {
        if (rows(a).some((r) => fold(r.name) === fold(name)) || o.taken?.(a, name)) throw new Refused(`There is a machine named "${name}" already. Give this one another name.`)
      }
      free()
      const l = await look(a, { host: x.host, ...(x.user === undefined ? {} : { user: x.user }), ...(x.port === undefined ? {} : { port: x.port }) }, signal)
      if (l.key !== x.key) throw new Refused("It shows another identity now than a moment ago. Look at it again.")
      if (!l.in) throw new Refused("It doesn't let Fenir in yet.")
      free()
      db.prepare("INSERT OR IGNORE INTO machines (id, name, host, user, port, key, plain, here, system, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, name, x.host, x.user ?? null, x.port ?? null, l.key, Number(l.plain === true), Number(l.here === true), l.system ?? null, now())
      o.changed(a.person)
      return shown(row(a, id))
    },
    /** How it is now. */
    again,
    /** The person says that it is the same machine, though it shows another key: exactly the one that they saw. It can be Fenir's own computer now, so it is looked at once more. */
    async trust(a: Access, id: string, key: string, signal?: AbortSignal): Promise<Machine> {
      const l = await again(a, id, signal)
      if (l.key !== key) throw new Refused("It shows another identity now than a moment ago. Look at it again.")
      const was = row(a, id)
      own(a).prepare("UPDATE machines SET key = ?, here = ?, plain = ?, system = ? WHERE id = ?").run(key, Number(l.here === true), l.in ? Number(l.plain === true) : was.plain, l.system ?? was.system, id)
      o.changed(a.person)
      return shown(row(a, id))
    },
    /** What was allowed there goes too, so that another one of the same name begins anew. What runs there goes on. */
    remove(a: Access, id: string): void {
      const { name } = row(a, id), db = own(a)
      transaction(db, () => { db.prepare("DELETE FROM machines WHERE id = ?").run(id); approvals.forget(db, "machine", name) })
      commands.lookAgainAt(a)
      o.changed(a.person)
      chats.saved(a.space)
    },
  }
}
export type Machines = ReturnType<typeof openMachines>
