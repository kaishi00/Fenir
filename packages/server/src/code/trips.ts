// A command of a task that runs on another computer of its person's. The task's copy of the
// repository stays where it is: its state goes there, the command runs on it, and what the
// command changed comes back. The two computers never reach each other, so it passes through
// here in parts, and nothing of it is kept. Each trip is saved, and goes on after a restart.
// Every step can be done twice without harm, except the command, which commands.ts sees to.
import { setTimeout as pause } from "node:timers/promises"
import { list, object, text } from "@fenir/protocol"
import type { Chats } from "../chats.ts"
import { Refused, type Commands } from "../commands.ts"
import { Away, OutcomeUnknown, type RunnerAsks } from "../runner-asks.ts"
import { whatFailed } from "../log.ts"
import type { Access, Db, Server } from "../storage.ts"
import type { Work } from "./work.ts"

/** `start`: the state that goes there. `stop`, `behind` and `taking`: see the step that makes the table. */
export type Trip = { command: string; chat: string; runner: string; start: string; state: "going" | "there" | "back" | "done"; note: string; stop: number; behind: number; taking: number }
/** What keeps its files from going over can pass, so it is tried again, later each time. It ends once they are there, or the person stops it. */
const lookMs = 1000, longestMs = 60_000, later = (tries: number) => Math.min(longestMs, lookMs * 2 ** Math.min(tries, 10))
const changing = "Its files wait, because another command keeps changing the same ones.", failing = "Its files didn't get through so far. Fenir goes on trying.", brought = "Changed there, and now in your copy too:"
const onlyThere = "What of it is not in your copy is still on that computer, and comes with the next command there."
/** A file that was written to in the moment in which its folder went. */
const keptAs = (x: unknown) => { const at = list(x ?? [], "kept", (f) => text(f, "file")); return at.length ? `A file was changed while its folder was replaced. That version is kept as ${at.join(", ")}.` : "" }
const unsure = "Some of its files may have come into your copy before, and nobody knows which. Look at what changed in it."
const gone = "The computer was removed from Fenir, so what this changed in files stays there."

export function openTrips(server: Server, chats: Chats, commands: Pick<Commands, "wait" | "release" | "refuse" | "tell" | "slowed">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, work: Pick<Work, "here" | "of">, now: () => number = Date.now) {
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
      if (!paired(t.runner) || !goesOn(db, t)) return false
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

  /** Whether it is still under way as it was. Its command can end meanwhile, and then its files are still to come. */
  const goesOn = (db: Db, t: Trip) => { const now = find(db, t.command); return now !== undefined && !(now.stop && now.state === "back") && (now.state === t.state || (t.state === "there" && now.state === "back")) }
  /** Once more after a while, unless nobody wants it any more. */
  async function again(a: Access, db: Db, t: Trip, tries: number, why: string): Promise<boolean> {
    if (tries > 1) commands.slowed(a, t.command, why)
    for (const end = now() + later(tries); now() < end; await pause(Math.min(lookMs, Math.max(1, end - now())), undefined, { signal: closing.signal })) if (!goesOn(db, t)) return false
    return goesOn(db, t)
  }
  const stateIn = (x: unknown) => text(object(x, "saved").now, "now")
  /** Others of the task that are on that computer now, or left something there. They work on the same files there, and `start` is the same for all: what both sides had last. */
  const beside = (db: Db, t: Trip) => db.prepare("SELECT * FROM trips WHERE chat = ? AND runner = ? AND command <> ? AND (state IN ('there', 'back') OR behind = 1)").all(t.chat, t.runner, t.command) as Trip[]
  const begin = (db: Db, all: Trip[], start: string) => { for (const x of all) db.prepare("UPDATE trips SET start = ? WHERE command = ?").run(start, x.command) }

  /** Its state goes there, and the command may run. */
  async function go(a: Access, db: Db, t: Trip): Promise<void> {
    const { r, ask } = work.here(a, t.chat), to = (what: object) => there(a, t, r.base, r.id, what), { branch } = work.of(a, t.chat)!
    for (let tries = 0; ; tries++) {
      // What others changed there comes here first, so that nothing of it is lost when this one's files go there.
      const others = beside(db, t), came = others.length ? await fetched(a, others[0]!, t) : undefined
      if (came && came.now === undefined) return // nobody wants this one any more
      if (came) { begin(db, others, came.now!); for (const x of others) { if (x !== others[0]) note(db, x, came.words); db.prepare("UPDATE trips SET behind = 0 WHERE command = ?").run(x.command); if (x.state === "done") commands.tell(a, x.command) } }
      // As it is now, since what an earlier command changed can have come here after this one was asked for.
      const mine = await ask({ do: "save" }, { signal: closing.signal }), start = mine === null ? t.start : stateIn(mine), there = await to({ do: "known" }), has = known(there), files = object(there, "answer").copy === true ? [] : await listed(ask, to)
      await ask({ do: "pack", commit: start, known: has }, { signal: closing.signal, part: async (x) => { await to({ do: "part", ...object(x, "part") }) } })
      const { fresh, late, kept } = object(await to({ do: "lay", commit: start, branch, files, ...(came ? { was: came.now } : {}) }), "answer")
      if (keptAs(kept)) note(db, t, `On that computer: ${keptAs(kept)}`)
      if (late !== true) {
        begin(db, [...others, t], start)
        const told = [files.length ? `These came along, though they aren't in Git: ${files.join(", ")}.` : "", r.setup ? `The repository's set-up command hasn't run on that computer: ${r.setup}` : ""].filter(Boolean)
        return commands.release(a, t.command, fresh === true && told.length ? `This was the first command of this task there. ${told.join(" ")}` : "")
      }
      if (!await again(a, db, t, tries, changing)) return
    }
  }
  /**
   * What was changed there since `start` comes into the task's copy. Gives the state there, and what the bot has to know, which is in this one's note by then. Without `now`: it was given up, and `words` says what had come by then.
   * `by`: the one whose files go there next. Then it goes on also for one that nobody waits for any more, or its files would be written over.
   */
  async function fetched(a: Access, t: Trip, by: Trip = t): Promise<{ now?: string; words: string } | undefined> {
    const db = chats.open(a), { r, ask } = work.here(a, t.chat), off = new AbortController(), looks = setInterval(() => { if (!goesOn(db, by)) off.abort() }, lookMs).unref(), signal = AbortSignal.any([closing.signal, off.signal])
    const some = (x: unknown, what: string) => list(x, what, (f) => text(f, "file")), came = (x: Record<string, unknown>) => { const files = some(x.files, "files"), more = Number(x.more); return files.length ? `${brought} ${files.join(", ")}${more ? ` and ${more} more` : ""}.` : "" }
    let now: string
    try {
      const saved = await there(a, t, r.base, r.id, { do: "save" })
      if (saved === null) return undefined
      now = stateIn(saved)
      // Over the other computer's connection, so the parts are handed on as they come.
      await runnerAsks.ask(a, t.runner, "code", { do: "pack", repository: { id: r.id, base: r.base, files: [], address: "https://localhost/" }, chat: t.chat, commit: now, known: known(await ask({ do: "known" }, { signal })) }, { signal, part: async (x) => { await ask({ do: "part", trip: t.command, ...object(x, "part") }, { signal }) } })
    } catch (e) { if (off.signal.aborted && !closing.signal.aborted) return { words: "" }; throw e } finally { clearInterval(looks) }
    let words = ""
    // Since an earlier try, of which nobody heard the end.
    let broken = find(db, t.command)?.taking === 1
    /** What came is saved in the same step in which it is known, so that no stop or restart can lose it. */
    const heard = (said: string) => { const line = [broken ? unsure : "", said].filter(Boolean).join(" "); words = [words, line].filter(Boolean).join("\n"); broken = false; db.prepare("UPDATE trips SET taking = 0, note = trim(note || char(10) || ?, char(10)) WHERE command = ?").run(line, t.command) }
    for (let tries = 0; goesOn(db, by); tries++) {
      // This isn't cut short: files are put in place, and what came is told.
      db.prepare("UPDATE trips SET taking = 1 WHERE command = ?").run(t.command)
      const x = object(await ask({ do: "take", trip: t.command, start: t.start, commit: now }, { signal: closing.signal }).catch((e) => { if (e instanceof Away && !broken) db.prepare("UPDATE trips SET taking = 0 WHERE command = ?").run(t.command); throw e }), "answer")
      if (x.late === true) { heard([came(x), keptAs(x.kept)].filter(Boolean).join(" ")); if (await again(a, db, by, tries, changing)) continue; break }
      const apart = some(x.apart, "apart"), rest = Number(x.restApart)
      heard([came(x), keptAs(x.kept), apart.length ? `The same places were changed here meanwhile, so these weren't written over: ${apart.join(", ")}${rest ? ` and ${rest} more` : ""}. The other version is in your copy as the commit ${now.slice(0, 12)}. See one with git show ${now.slice(0, 12)}:${apart[0]}, and put together what both are for.` : ""].filter(Boolean).join(" "))
      return { now, words }
    }
    return { words }
  }
  /** Gives what the bot has to know, or nothing if it was given up, with what had come by then in `t`. */
  async function bring(a: Access, db: Db, t: Trip): Promise<string | undefined> {
    const came = await fetched(a, t)
    if (!came) return ""
    if (came.now === undefined) return undefined
    const others = beside(db, t)
    begin(db, others, came.now)
    for (const x of others) db.prepare("UPDATE trips SET behind = 0 WHERE command = ?").run(x.command)
    return came.words || find(db, t.command)?.note.includes(brought) ? "" : "It changed no files that Git knows of."
  }
  const note = (db: Db, t: Trip, words: string) => { db.prepare("UPDATE trips SET note = trim(note || char(10) || ?, char(10)) WHERE command = ?").run(words, t.command) }

  async function run(a: Access, id: string): Promise<void> {
    const db = chats.open(a)
    const end = (t: Trip, note: string, behind = false) => { db.prepare("UPDATE trips SET state = 'done', note = trim(note || char(10) || ?, char(10)), behind = ? WHERE command = ? AND state = ?").run(note, Number(behind), id, t.state); commands.tell(a, id) }
    for (let tries = 0; ;) {
      closing.signal.throwIfAborted()
      const t = find(db, id)
      if (!t || t.state === "done") return
      if (t.stop && t.state === "back") { end(t, `This was stopped while what it changed in files was on its way back. ${t.taking ? `${unsure} ` : ""}${onlyThere}`, true); return }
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
          else {
            const words = await bring(a, db, now)
            if (words !== undefined) end(now, words)
          }
        })
        tries = 0
        commands.slowed(a, id)
      } catch (e) {
        closing.signal.throwIfAborted()
        // A lost connection is no reason to give up, whichever of the two computers it was to.
        if (e instanceof OutcomeUnknown || e instanceof Away) { await again(a, db, t, tries++, failing); continue }
        const why = e instanceof Refused ? e.message.replace(/\.?$/, ".") : "It failed."
        if (!(e instanceof Refused)) console.error(`A command's files didn't arrive: ${whatFailed(e)}`)
        if (t.state === "going") commands.refuse(a, id, `The task's files couldn't be brought there. ${why}`, () => { db.prepare("UPDATE trips SET state = 'done' WHERE command = ?").run(id) })
        else end(t, `What it changed in files didn't come back. ${why} ${find(db, id)?.taking ? `${unsure} ` : ""}${onlyThere}`, true)
      }
    }
  }
  /** Goes on with one. Nobody has to wait for it. */
  function start(a: Access, id: string): void {
    const at = `${a.space}/${id}`
    if (under.has(at) || closing.signal.aborted) return
    under.set(at, run(a, id).finally(() => { under.delete(at); commands.slowed(a, id) }).catch((e) => { if (!closing.signal.aborted) console.error(`A command's trip ended: ${whatFailed(e)}`) }))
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
