// A command of a task that runs on another computer of its person's. The task's copy of the
// repository stays where it is: its state goes there, the command runs on it, and what the
// command changed comes back. The two computers never reach each other, so it passes through
// here in parts, and nothing of it is kept. Each trip is saved, and goes on after a restart.
// Every step can be done twice without harm, except the command, which commands.ts sees to.
import { setTimeout as pause } from "node:timers/promises"
import { list, object, text } from "@fenir/protocol"
import type { Chats } from "../chats.ts"
import { Refused, type Commands } from "../commands.ts"
import { OutcomeUnknown, type RunnerAsks } from "../runner-asks.ts"
import { whatFailed } from "../log.ts"
import type { Access, Db, Server } from "../storage.ts"
import type { Work } from "./work.ts"

/** `start`: the state that goes there. */
export type Trip = { command: string; chat: string; runner: string; start: string; state: "going" | "there" | "back" | "done"; note: string }
const lookMs = 1000, mostTries = 5, brought = "Changed there, and now in your copy too:"
const gone = "The computer was removed from Fenir, so what this changed in files stays there."

export function openTrips(server: Server, chats: Chats, commands: Pick<Commands, "wait" | "release" | "refuse" | "tell">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, work: Pick<Work, "here" | "of">) {
  const closing = new AbortController(), under = new Map<string, Promise<void>>()
  /** By the task and the computer. */
  const last = new Map<string, Promise<void>>()
  async function alone(key: string, f: () => Promise<void>): Promise<void> {
    const mine = (last.get(key) ?? Promise.resolve()).catch(() => {}).then(f)
    last.set(key, mine)
    try { await mine } finally { if (last.get(key) === mine) last.delete(key) }
  }
  const find = (db: Db, id: string) => db.prepare("SELECT * FROM trips WHERE command = ?").get(id) as Trip | undefined
  const paired = (runner: string) => server.db.prepare("SELECT 1 FROM runners WHERE id = ? AND fingerprint IS NOT NULL").get(runner) !== undefined

  /** Once the computer can be asked something. False if there is no more need: it was removed, or the person gave this up. */
  async function reached(db: Db, t: Trip): Promise<boolean> {
    for (;;) {
      if (!paired(t.runner) || find(db, t.command)?.state !== t.state) return false
      if (runnerAsks.connected(t.runner)) return true
      await pause(lookMs, undefined, { signal: closing.signal })
    }
  }
  const there = (a: Access, t: Trip, base: string, repository: string, what: object, most?: number) =>
    // Where the repository is from is nothing that the other computer needs.
    runnerAsks.ask(a, t.runner, "code", { repository: { id: repository, base, files: [], address: "https://localhost/" }, chat: t.chat, trip: t.command, ...what }, { signal: closing.signal, ...(most === undefined ? {} : { most }) })
  const known = (x: unknown) => list(object(x, "answer").known, "known", (c) => text(c, "commit"))
  /** What the person listed for this repository goes into a new copy there too, as it does here. It is their own computer. */
  async function listed(ask: ReturnType<Work["here"]>["ask"], to: (what: object) => Promise<unknown>): Promise<string[]> {
    return list(object(await ask({ do: "give" }, { signal: closing.signal, part: async (x) => { await to({ do: "given", ...object(x, "part") }) } }), "answer").files, "files", (f) => text(f, "file"))
  }

  const stateIn = (x: unknown) => text(object(x, "saved").now, "now")
  /** Others of the task that are on that computer now. They work on the same files there, and `start` is the same for all: what both sides had last. */
  const beside = (db: Db, t: Trip) => db.prepare("SELECT * FROM trips WHERE chat = ? AND runner = ? AND command <> ? AND state IN ('there', 'back')").all(t.chat, t.runner, t.command) as Trip[]
  const begin = (db: Db, all: Trip[], start: string) => { for (const x of all) db.prepare("UPDATE trips SET start = ? WHERE command = ?").run(start, x.command) }

  /** Its state goes there, and the command may run. */
  async function go(a: Access, db: Db, t: Trip): Promise<void> {
    const { r, ask } = work.here(a, t.chat), to = (what: object) => there(a, t, r.base, r.id, what), { branch } = work.of(a, t.chat)!
    for (let tries = 0; ; tries++) {
      // What others changed there comes here first, so that nothing of it is lost when this one's files go there.
      const others = beside(db, t), came = others.length ? await fetched(a, others[0]!) : undefined
      if (came) { begin(db, others, came.now); for (const x of others) db.prepare("UPDATE trips SET note = trim(note || char(10) || ?, char(10)) WHERE command = ?").run(came.words, x.command) }
      const start = came ? stateIn(await ask({ do: "save" }, { signal: closing.signal })) : t.start, there = await to({ do: "known" }), has = known(there), files = object(there, "answer").copy === true ? [] : await listed(ask, to)
      await ask({ do: "pack", commit: start, known: has }, { signal: closing.signal, part: async (x) => { await to({ do: "part", ...object(x, "part") }) } })
      const { fresh, late } = object(await to({ do: "lay", commit: start, branch, files, ...(came ? { was: came.now } : {}) }), "answer")
      if (late !== true) {
        begin(db, [...others, t], start)
        const told = [files.length ? `These came along, though they aren't in Git: ${files.join(", ")}.` : "", r.setup ? `The repository's set-up command hasn't run on that computer: ${r.setup}` : ""].filter(Boolean)
        return commands.release(a, t.command, fresh === true && told.length ? `This was the first command of this task there. ${told.join(" ")}` : "")
      }
      if (tries === mostTries) throw new Refused("Another command of this task keeps changing the same files there")
      await pause(lookMs, undefined, { signal: closing.signal })
    }
  }
  /** What was changed there since `start` comes into the task's copy. Gives the state there, and what the bot has to know. */
  async function fetched(a: Access, t: Trip): Promise<{ now: string; words: string } | undefined> {
    const { r, ask } = work.here(a, t.chat), to = (what: object, most?: number) => there(a, t, r.base, r.id, what, most)
    const saved = await to({ do: "save" })
    if (saved === null) return undefined
    const now = stateIn(saved)
    // Over the other computer's connection, so the parts are handed on as they come.
    await runnerAsks.ask(a, t.runner, "code", { do: "pack", repository: { id: r.id, base: r.base, files: [], address: "https://localhost/" }, chat: t.chat, commit: now, known: known(await ask({ do: "known" }, { signal: closing.signal })) }, { signal: closing.signal, part: async (x) => { await ask({ do: "part", trip: t.command, ...object(x, "part") }, { signal: closing.signal }) } })
    const came = object(await ask({ do: "take", trip: t.command, start: t.start, commit: now }, { signal: closing.signal }), "answer"), files = list(came.files, "files", (f) => text(f, "file")), more = Number(came.more)
    return { now, words: files.length ? `${brought} ${files.join(", ")}${more ? ` and ${more} more` : ""}.` : "" }
  }
  async function bring(a: Access, db: Db, t: Trip): Promise<string> {
    const came = await fetched(a, t)
    if (!came) return ""
    begin(db, beside(db, t), came.now)
    return came.words || (t.note.includes(brought) ? "" : "It changed no files that Git knows of.")
  }

  async function run(a: Access, id: string): Promise<void> {
    const db = chats.open(a)
    const end = (t: Trip, note: string) => { db.prepare("UPDATE trips SET state = 'done', note = trim(note || char(10) || ?, char(10)) WHERE command = ? AND state = ?").run(note, id, t.state); commands.tell(a, id) }
    for (let tries = 0; ;) {
      closing.signal.throwIfAborted()
      const t = find(db, id)
      if (!t || t.state === "done") return
      if (t.state === "there") {
        const v = await commands.wait(a, id, (v) => v.state === "settled", 3600_000, [closing.signal])
        closing.signal.throwIfAborted()
        if (v.state !== "settled") continue
        if (v.outcome?.kind === "refused") end(t, "")
        else db.prepare("UPDATE trips SET state = 'back' WHERE command = ? AND state = 'there'").run(id)
        continue
      }
      if (!await reached(db, t)) { if (!paired(t.runner)) end(t, t.state === "back" ? gone : ""); continue }
      try {
        // One after the other for a task's files there. The commands themselves run side by side.
        await alone(`${t.chat}/${t.runner}`, async () => {
          const now = find(db, id)
          if (now?.state !== t.state) return
          if (now.state === "going") await go(a, db, now)
          else end(now, await bring(a, db, now))
        })
        tries = 0
      } catch (e) {
        closing.signal.throwIfAborted()
        const lost = e instanceof OutcomeUnknown || (e instanceof Refused && !runnerAsks.connected(t.runner))
        // A lost connection is no reason to give up. Something that fails each time is.
        if (lost && (!runnerAsks.connected(t.runner) || ++tries < mostTries)) { await pause(lookMs, undefined, { signal: closing.signal }); continue }
        const why = e instanceof Refused ? e.message.replace(/\.?$/, ".") : "It failed each time."
        if (!(e instanceof Refused) && !(e instanceof OutcomeUnknown)) console.error(`A command's files didn't arrive: ${whatFailed(e)}`)
        if (t.state === "going") { end(t, ""); commands.refuse(a, id, `The task's files couldn't be brought there. ${why}`) } else end(t, `What it changed in files didn't come back. ${why} It is still there, until the next command of this task on that computer.`)
      }
    }
  }
  /** Goes on with one. Nobody has to wait for it. */
  function start(a: Access, id: string): void {
    const at = `${a.space}/${id}`
    if (under.has(at) || closing.signal.aborted) return
    under.set(at, run(a, id).catch((e) => { if (!closing.signal.aborted) console.error(`A command's trip ended: ${whatFailed(e)}`) }).finally(() => under.delete(at)))
  }
  return {
    start,
    /** After a start: those that were under way. */
    resume(): void {
      for (const p of server.db.prepare("SELECT DISTINCT p.id, p.space FROM people p JOIN runners r ON r.person = p.id WHERE r.kind = 'remote'").all()) {
        const a = server.access(p.id as string, p.space as string)
        for (const { command } of chats.open(a).prepare("SELECT command FROM trips WHERE state <> 'done'").all()) start(a, command as string)
      }
    },
    close(): void { closing.abort() },
  }
}
export type Trips = ReturnType<typeof openTrips>
