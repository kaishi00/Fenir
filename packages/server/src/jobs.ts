// The files that a chat's commands left on the computers that ran them. A bot
// can give its person one of them, and have one that the person gave it put there. They go with the chat. What is still to be removed is saved when the chat is deleted,
// and that computer is told until it has done it.
import { randomUUID } from "node:crypto"
import { setTimeout as pause } from "node:timers/promises"
import { integer, object, text } from "@fenir/protocol"
import { Refused, type Commands } from "./commands.ts"
import type { Chats } from "./chats.ts"
import { devices } from "./zip.ts"
import { reach, type RunnerAsks } from "./runner-asks.ts"
import { NotFound, type Access, type Server } from "./storage.ts"

/** Bytes that go to a computer at once. */
const pieceBytes = 1 << 19
const againMs = 60_000, longestMs = 3_600_000, startsMs = 20_000

/** A file's name as every system can have it. */
export function onDisk(name: string): string {
  const clean = name.normalize("NFC").replace(/[\p{Cc}/\\:<>"|?*]/gu, "_").replace(/[. ]+$/, "").replace(/^ +/, "") || "file", end = /\.[\p{L}\p{N}]{1,16}$/u.exec(clean)?.[0] ?? "", whole = devices.test(clean) ? `_${clean}` : clean
  let first = whole.slice(0, whole.length - end.length)
  while (Buffer.byteLength(first + end) > 200) first = [...first].slice(0, -1).join("")
  return first + end
}

export function openJobs(server: Server, chats: Pick<Chats, "onRemove">, commands: Pick<Commands, "ready" | "gone">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, o: { jobsAgainMs?: number } = {}) {
  const isHousehold = (runner: string) => server.db.prepare("SELECT 1 FROM runners WHERE id = ? AND kind = 'household'").get(runner) !== undefined
  const line = new Map<string, Promise<void>>(), later = new Map<string, NodeJS.Timeout>()

  /** Whether something is left to do. */
  async function once(runner: string, space: string): Promise<boolean> {
    const a = server.runnerAccess(runner, space), db = server.space(a)
    let left = false
    for (const { job } of db.prepare("SELECT job FROM gone_jobs WHERE runner = ?").all(runner)) try {
      await runnerAsks.ask(a, runner, "jobs", { do: "drop", job })
      db.prepare("DELETE FROM gone_jobs WHERE runner = ? AND job = ?").run(runner, job!)
    } catch { left = true }
    return left
  }
  /** One at a time for each person and computer. Nobody waits for it. */
  function clear(runner: string, space: string, waitMs = o.jobsAgainMs ?? againMs): void {
    const key = `${runner} ${space}`
    clearTimeout(later.get(key))
    line.set(key, (line.get(key) ?? Promise.resolve()).then(async () => {
      if (!await once(runner, space) || !runnerAsks.connected(runner)) return // or it goes on when that computer is back
      clearTimeout(later.get(key))
      later.set(key, setTimeout(() => clear(runner, space, Math.min(2 * waitMs, longestMs)), waitMs).unref())
    }).catch(() => {}))
  }

  chats.onRemove((db, a, of) => {
    // A job has its chat's ID, also if a command was asked for without naming the chat, or that of a schedule of the bot.
    const jobs = `WITH RECURSIVE its (id) AS (SELECT id FROM chats WHERE ${of.bot !== undefined ? "bot = ?1 UNION SELECT id FROM schedules WHERE bot = ?1" : "id = ?1 UNION SELECT c.id FROM chats c JOIN its p ON c.parent = p.id"})`
    const open = db.prepare(`${jobs} SELECT id FROM commands WHERE state <> 'settled' AND command ->> 'job' IN its`).all((of.bot ?? of.chat)!).map((r) => r.id as string)
    const its = db.prepare(`${jobs}
      INSERT OR IGNORE INTO gone_jobs (job, runner) SELECT DISTINCT command ->> 'job', runner FROM commands
      WHERE state <> 'queued' AND command ->> 'job' IN its UNION SELECT chat, runner FROM taken WHERE chat IN its RETURNING runner`).all((of.bot ?? of.chat)!)
    return () => {
      commands.gone(open)
      for (const runner of new Set(its.map((r) => r.runner as string))) {
        if (runnerAsks.connected(runner)) clear(runner, a.space)
        else if (isHousehold(runner))
          try { commands.ready(a) } catch (e) { if (!(e instanceof Refused)) throw e } // it runs only when it is needed, as now
      }
    }
  })

  /** Where this chat's commands ran, the last one first, on computers that are still this person's to use. One that was refused or stopped before it started
   *  never had an output. `whole` stays where one was forgotten. */
  const where = (a: Access, chat: string): string[] => {
    const all = server.space(a).prepare(`SELECT runner FROM commands WHERE state <> 'queued' AND command ->> 'job' = ?
      AND (state = 'settled' AND output IS NULL AND whole IS NULL AND outcome ->> 'kind' IN ('refused', 'stopped')) IS NOT TRUE GROUP BY runner ORDER BY max(created) DESC`).all(chat).map((r) => r.runner as string)
    for (const { runner } of server.space(a).prepare("SELECT DISTINCT runner FROM taken WHERE chat = ?").all(chat)) if (!all.includes(runner as string)) all.push(runner as string)
    return all.filter((r) => server.runnerSpaces(r).includes(a.space))
  }
  /** Fenir's own computer runs only when it is needed, as now. Whether it is there then. */
  async function there(a: Access, runner: string): Promise<boolean> {
    if (!runnerAsks.connected(runner) && isHousehold(runner)) {
      commands.ready(a)
      for (const end = Date.now() + startsMs; !runnerAsks.connected(runner) && Date.now() < end;) await pause(100)
    }
    return runnerAsks.connected(runner)
  }
  return {
    /** Fetches a file that its commands left. `size` hears first how large it is, and `put` gets its bytes, one piece after the other. What either throws ends it. */
    async fetch(a: Access, chat: string, file: string, { size, put, signal, from }: { /** Only from this computer, where the command ran that it is given with. */ from?: string | undefined; size(n: number): void; put(piece: Buffer): Promise<void>; signal: AbortSignal }): Promise<void> {
      const all = where(a, chat).filter((r) => from === undefined || r === from)
      if (!all.length) throw new Refused("This chat's folder is empty, since no command has run in it.")
      let away = false, none: Refused | undefined
      for (const runner of all) {
        if (!await there(a, runner)) { away = true; continue } // another can have it
        let wrong: { e: unknown } | undefined, most: number | undefined, got = 0
        try {
          await runnerAsks.ask(a, runner, "jobs", { do: "hand", job: chat, file }, { signal, part: async (p) => {
            try {
              if (most === undefined) return size(most = integer(object(p, "part").size, "size"))
              const piece = Buffer.from(text(p, "piece"), "base64")
              if (!piece.length || (got += piece.length) > most) throw new Error("Not a valid message: piece")
              await put(piece)
            } catch (e) { wrong = { e }; throw e }
          } })
          if (most === undefined || got !== most) throw new Error("Not a valid message: size")
          return
        } catch (e) {
          if (wrong) throw wrong.e
          signal.throwIfAborted()
          if (!(e instanceof Refused)) throw new Refused(`${JSON.stringify(file.slice(0, 200))} didn't arrive.`)
          none = new Refused(`${e.message}.`)
          if (most !== undefined) throw none
        }
      }
      throw !away ? none! : new Refused(none ? `${none.message} This chat also has one on a computer that isn't connected.` : "The computer that has this chat's folder isn't connected.")
    },
    /** Puts a file of the person into this chat's folder on Fenir's own computer, where its next command runs. Gives how it is called there, which is another name if something else has its own. */
    async take(a: Access, chat: string, f: { id: string; name: string; size: number; read(from: number, size: number): Promise<Buffer> }, signal: AbortSignal): Promise<string> {
      const runner = await reach(commands, runnerAsks, a, signal), db = server.space(a), what = { do: "take", job: chat, file: randomUUID(), name: onDisk(f.name), size: f.size }, said = JSON.stringify(f.name.slice(0, 200))
      if (!db.prepare("SELECT 1 FROM chats WHERE id = ?").get(chat)) throw new NotFound()
      db.prepare("INSERT OR IGNORE INTO taken (chat, file, runner) VALUES (?, ?, ?)").run(chat, f.id, runner) // before any of it is there
      try {
        for (let from = 0; ;) {
          const piece = await f.read(from, Math.min(pieceBytes, f.size - from)), got = object(await runnerAsks.ask(a, runner, "jobs", { ...what, from, bytes: piece.toString("base64") }, { signal }), "file")
          from += piece.length
          if (got.name !== undefined) return text(got.name, "name")
          if (got.size !== from || !piece.length) throw new Refused(`${said} changed on its way`)
        }
      } catch (e) {
        void runnerAsks.ask(a, runner, "jobs", { ...what, from: 0, end: true }).catch(() => {}) // what came of it
        signal.throwIfAborted()
        throw new Refused(`${said} couldn't be put into the folder, so nothing ran. ${e instanceof Refused ? `${e.message.replace(/\.$/, "")}.` : "Try it again."}`)
      }
    },
    /** Whether there can be files of its commands. */
    ran: (a: Access, chat: string): boolean => where(a, chat).length > 0,
    /** Removes the files of its commands, and nothing else. Done when it answers: nothing is removed later, when the chat may have new ones. */
    async empty(a: Access, chat: string): Promise<void> {
      if (server.space(a).prepare("SELECT 1 FROM commands WHERE state <> 'settled' AND command ->> 'job' = ?").get(chat)) throw new Refused("A command of this chat still runs. Stop it first")
      const all = where(a, chat)
      let some = false
      // All of them first, so that nothing goes if one isn't there.
      for (const runner of all) {
        if (!await there(a, runner)) throw new Refused("The computer that has them isn't connected, so they are still there")
      }
      for (const runner of all) try {
        await runnerAsks.ask(a, runner, "jobs", { do: "clear", job: chat })
        server.space(a).prepare("DELETE FROM taken WHERE chat = ? AND runner = ?").run(chat, runner)
        some = true
      } catch (e) { throw some && e instanceof Refused ? new Refused(`${e.message}. What another computer had of this chat is cleared`) : e }
    },
    /** A runner is connected, and may have been away while something was deleted. */
    came(runner: string): void { for (const space of server.runnerSpaces(runner)) clear(runner, space) },
  }
}
export type Jobs = ReturnType<typeof openJobs>
