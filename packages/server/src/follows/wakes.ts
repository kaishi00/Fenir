// A bot looks by itself at what is due. The clock of the schedules says when. It is a task of the Bot Chat that no list has, with the bot's own rights and nothing that
// the person wrote: what is due only has it look. What comes of it is saved in one step, once. What it found while something was forgotten is thrown away, and it begins anew.
import { createHash, randomUUID } from "node:crypto"
import type { Choice, Follows } from "@fenir/protocol"
import type { Tool } from "../answers.ts"
import { allBots, choiceOf, findBot } from "../bots.ts"
import { fenirSays, type Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { codeOf as taskCode } from "../context.ts"
import { zoneNow } from "../days.ts"
import { whatFailed } from "../log.ts"
import type { Meaning } from "../memory/meaning.ts"
import type { Models } from "../models.ts"
import { askedBefore, gotOutside, markOf } from "../outside.ts"
import { takeBack } from "../schedules/store.ts"
import { clockIn } from "../schedules/times.ts"
import { NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import type { Tasks, Wakes } from "../tasks.ts"
import { asksNoMore, asksThere, comesAt, fail, finishedIn, isExact, isStale, newsFor, outcomeOf, rest, settle, spaced, tried, wakeOf, type Wake } from "./look.ts"
import { finishTool, isPlan, isWake, mayUse } from "./is.ts"
import { isUnsure, newestSaid, packOf, sinceOf } from "./pack.ts"
import { codeOf, failedFor, followsUp, openIn, rowOf, waitAfter, type FollowRow } from "./store.ts"
import { dayMs } from "./when.ts"

// No number of looks or of tasks ends this work. What does: the same once more, looks that bring nothing new (see `spaced`), a person's
// Stop, and the tokens that the person lets any of their tasks use, which they can change or leave open.
/** Once so many tasks for one thing failed in a row, the next waits an hour, then 2, 4 and so on, up to a day. */
const failsInARow = 2
/** After something went wrong on the server. */
const againMs = 10 * 60_000

function idOf(...of: (string | number)[]): string {
  const h = createHash("sha256").update(of.join(" ")).digest("hex")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
/** What the person said about it: what it hangs on, or if that is the bot's promise, what it answered with that, and what they said of it later. */
function askedFor(db: Db, f: FollowRow): string[] {
  const m = db.prepare("SELECT chat, sender, created FROM messages WHERE id = ?").get(f.message) as { chat: string; sender: string; created: number }
  const later = db.prepare("SELECT m.id FROM follow_sources s JOIN messages m ON m.id = s.message WHERE s.follow = ? AND m.sender = 'person' ORDER BY m.created").all(f.id).map((x) => x.id as string)
  return [...new Set([...(m.sender === "person" ? [f.message] : askedBefore(db, m.chat, m.created)), ...later])]
}
const opened = "t.state IN ('queued', 'running', 'waiting')"

/** `halt`: ends the answer that is being written in a chat which is gone. */
/** After so many looks in a row that failed, the bot's page says so. They go on. */
const failsToSay = 3

export function openWakes(server: Server, chats: Chats, tasks: Tasks, models: Pick<Models, "find">, meaning: Pick<Meaning, "ready" | "of">, o: { now?: () => number; halt?: (a: Access, chat: string) => void } = {}) {
  const { now = Date.now } = o
  /** By space and bot: those for which it is put together now, or that wait after something went wrong. */
  const busy = new Set<string>(), later = new Map<string, number>()
  let closed = false
  const key = (a: Access, bot: string) => `${a.space}/${bot}`

  /** With which model it looks: less thinking is enough for that, if the model has less. Null: it may not use the one there is, so what is due waits. */
  function modelOf(a: Access, db: Db, bot: string): Choice | null {
    const b = db.prepare("SELECT follow_model AS model FROM bots WHERE id = ?").get(bot) as { model: string | null }
    const ref = b.model === null ? choiceOf(findBot(db, bot)) : JSON.parse(b.model) as Choice
    if (!ref || !mayUse(db, bot, ref.account)) return null
    const found = models.find(a, ref), last = db.prepare("SELECT w.state, w.low, c.account, c.model FROM wakes w JOIN chats c ON c.id = w.chat WHERE w.bot = ? ORDER BY w.at DESC, w.rowid DESC LIMIT 1").get(bot)
    // Of a model at someone's own address nobody knows whether it can think less. If it couldn't, the next look goes without that.
    const no = found?.guessed && last?.state === "failed" && last.low === 1 && last.account === ref.account && last.model === ref.model
    return found?.efforts.includes("low") && ref.effort !== "off" && ref.effort !== "minimal" && !no ? { ...ref, effort: "low" } : ref
  }

  /** What may be looked at, each with when. */
  function waiting(a: Access, db: Db, bot: string): { f: FollowRow; at: number }[] {
    if (!followsUp(db, bot) || busy.has(key(a, bot)) || db.prepare("SELECT 1 FROM wakes WHERE bot = ? AND state = 'dropped'").get(bot)) return []
    // While it looks at something, only what has a set time begins beside that. The rest is looked at together afterwards.
    const at = now(), zone = zoneNow(db), open = db.prepare("SELECT i.follow, t.state FROM wake_items i JOIN wakes w ON w.chat = i.wake JOIN tasks t ON t.chat = w.chat WHERE w.bot = ? AND w.state = 'open'").all(bot) as { follow: string; state: string }[], looks = new Set(open.map((i) => i.follow)), looking = open.some((i) => i.state !== "waiting")
    return openIn(db, bot, at).filter((f) => f.next !== null && !looks.has(f.id) && (!looking || isExact(f)) && !isUnsure(db, f)).map((f) => ({ f, at: Math.max(comesAt(f, zone, at), later.get(key(a, bot)) ?? 0) }))
  }
  /** What is due, and what can as well be looked at now: only what has no moment before which it makes no sense, was never looked at and would come up within a day. */
  function dueOf(a: Access, db: Db, bot: string): FollowRow[] {
    const at = now(), all = waiting(a, db, bot), due = all.filter((x) => x.at <= at).map((x) => x.f)
    if (!due.length) return []
    return [...due.sort((x, y) => Number(isExact(y)) - Number(isExact(x)) || x.next! - y.next!), ...all.map((x) => x.f).filter((f) => !due.includes(f) && f.earliest === null && f.looked === null && f.next! - at <= dayMs)]
  }

  async function begin(a: Access, bot: string): Promise<void> {
    const db = chats.open(a), forgotNow = () => db.prepare("SELECT forgot FROM bots WHERE id = ?").get(bot)?.forgot as number | undefined
    const all = dueOf(a, db, bot), model = modelOf(a, db, bot), forgot = forgotNow(), heard = newestSaid(db, bot)
    if (!all.length || !model) return
    busy.add(key(a, bot))
    try {
      const some = await sinceOf(db, bot, all, meaning)
      if (closed || !db.isOpen) return
      transaction(db, () => {
        // Whatever changed while that was compared is put together anew.
        if (forgotNow() !== forgot || !followsUp(db, bot)) return
        const is = db.prepare("SELECT version FROM follows WHERE id = ?"), there = db.prepare("SELECT 1 FROM messages WHERE id = ?")
        if (some.some((d) => is.get(d.f.id)?.version !== d.f.version || d.since.some((m) => !there.get(m.id)))) return
        const at = now(), home = findBot(db, bot).chat, { text, due, outside } = packOf(db, home, some, zoneNow(db), at), id = randomUUID()
        tasks.startIn(db, a, { id, from: home, goal: text, title: "Follow-up", outside, by: "fenir", model, long: true, asked: [] }) // it holds more than the person's words, so none of it counts as theirs
        db.prepare("INSERT INTO wakes (chat, bot, at, forgot, items, exact, low, heard) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, bot, at, forgot!, due.length, Number(due.some((d) => isExact(d.f))), Number(model.effort === "low"), heard)
        for (const d of due) db.prepare("INSERT INTO wake_items (wake, follow, version, since) VALUES (?, ?, ?, ?)").run(id, d.f.id, d.f.version, JSON.stringify(d.since.map((m) => m.id)))
      })
    } finally { busy.delete(key(a, bot)) }
    tasks.next(a)
  }

  /** Throws away what a look did that can't count any more. */
  function undo(db: Db, w: Wake): void {
    db.prepare("UPDATE wakes SET state = 'dropped', ended = ? WHERE chat = ?").run(now(), w.chat)
    takeBack(db, w.chat)
    asksNoMore(db, w)
  }
  function drop(db: Db, w: Wake): void {
    undo(db, w)
    tasks.settle(db, w.chat, "stopped")
  }
  /** It came to nothing. What it would only have liked to do goes with it, since nobody would see why. */
  function lose(db: Db, w: Wake, busy?: { until?: number | undefined }): void { takeBack(db, w.chat, true); fail(db, w, now(), busy) }
  /** The person's Stop. What it set stays, and what it would have liked to do goes. */
  function stopped(db: Db, w: Wake): void { takeBack(db, w.chat, true); rest(db, w, now()) }
  const said = (db: Db, chat: string) => db.prepare("SELECT 1 FROM messages WHERE chat = ? AND sender = 'person' LIMIT 1").get(chat) !== undefined
  const tidying = new Set<string>()
  /** Ends what can't count any more: looks, with the tasks that they started, and tasks for something that is gone or for a bot that follows up on nothing now. */
  function tidy(a: Access): boolean {
    if (closed || tidying.has(a.space)) return false
    tidying.add(a.space)
    let some = false
    try {
      const db = chats.open(a)
      for (const w of db.prepare("SELECT * FROM wakes WHERE state = 'open'").all() as Wake[]) if (isStale(db, w)) {
        tasks.stop(a, w.chat, "bot") // which ends its answer
        transaction(db, () => { if (wakeOf(db, w.chat)?.state === "open") drop(db, w) })
      }
      for (const { task, bot, wake, there, unwanted } of db.prepare(`SELECT h.task, h.bot, h.wake, EXISTS (SELECT 1 FROM follows WHERE id = h.follow) AS there, EXISTS (SELECT 1 FROM follows WHERE id = h.follow AND state = 'dismissed') AS unwanted FROM helps h JOIN tasks t ON t.chat = h.task WHERE ${opened}`).all() as { task: string; bot: string; wake: string; there: number; unwanted: number }[])
        if (!there || wakeOf(db, wake)?.state === "dropped" || ((unwanted || !followsUp(db, bot)) && !said(db, task))) { tasks.stop(a, task, "bot"); some = true }
      for (const { chat } of db.prepare("SELECT chat FROM wakes WHERE state = 'dropped'").all() as { chat: string }[]) {
        db.prepare("DELETE FROM helps WHERE wake = ?").run(chat)
        chats.remove(a, chat)
        o.halt?.(a, chat)
        some = true
      }
    } finally { tidying.delete(a.space) }
    return some
  }

  const own: Wakes = {
    is: isWake,
    may(db, chat) {
      const w = wakeOf(db, chat)!
      if (w.state !== "open") return false
      if (isStale(db, w)) { drop(db, w); return false }
      return true
    },
    over: (db, chat, message) => isStale(db, wakeOf(db, chat)!) || finishedIn(db, message) !== undefined,
    ended(db, chat, message, end, stuck) {
      const w = wakeOf(db, chat)!, at = now()
      if (w.state !== "open") return true
      if (isStale(db, w)) { drop(db, w); return true }
      if (end.state === "stopped" && end.pause !== "steer") { stopped(db, w); tasks.settle(db, chat, "stopped"); return true }
      const failed = (): true => { lose(db, w, end.wait ? { until: end.until } : end.passes); tasks.settle(db, chat, "failed"); return true }, input = finishedIn(db, message)
      if (input && end.state === "done") {
        // Between the last step and now the person can have said something too.
        const news = newsFor(db, w)
        if (news) { fenirSays(db, chat, { kind: "meanwhile" }, { now: at, text: news.text, wakes: true, outside: news.outside }); return true }
        let out
        try { out = outcomeOf(db, w, input, at) } catch (e) { if (e instanceof Refused) return failed(); throw e }
        settle(db, w, out, message, at)
        tasks.settle(db, chat, "done")
        return true
      }
      if (end.pause === "part" || end.pause === "steer" || end.pause === "limit") return undefined
      if (end.wait || end.pause || stuck || (end.state !== "done" && end.state !== "too-long")) return failed()
      const asked = db.prepare("SELECT 1 FROM messages WHERE chat = ? AND card ->> 'kind' = 'how'").get(chat)
      if (asked) return failed()
      fenirSays(db, chat, { kind: "how" }, { now: at, wakes: true })
      return true
    },
    waits(db, chat) { const w = wakeOf(db, chat)!; if (w.state === "open") { lose(db, w); tasks.settle(db, chat, "failed") } },
    cut(db, chat, by) { const w = wakeOf(db, chat)!; if (w.state === "open") (isStale(db, w) ? undo : by === "person" ? stopped : lose)(db, w) },
    asks(db, chat, message) { const w = wakeOf(db, chat); if (w?.state === "open") asksThere(db, w, message, now()) },
    mayNot(db, chat) {
      // What the person wrote to has their word for it.
      const { account, parent, bot } = db.prepare("SELECT iif(c.model IS NULL, b.account, c.account) AS account, c.parent, c.bot FROM chats c JOIN bots b ON b.id = c.bot WHERE c.id = ?").get(chat) as { account: string | null; parent: string; bot: string }
      if (mayUse(db, bot, account) || said(db, chat)) return undefined
      const began = db.prepare("SELECT task FROM helps WHERE task IN (?, ?)").get(chat, parent)?.task as string | undefined // itself, or the one that it helps
      if (began === undefined || said(db, began)) return undefined
      return "Its bot may not use your plan by itself any more. Write to it here if it is to go on with that, or choose another model first."
    },
    lost: (db, task) => {
      const h = db.prepare("SELECT f.state FROM helps h LEFT JOIN follows f ON f.id = h.follow WHERE h.task = ?").get(task)
      return h !== undefined && (h.state === null || (h.state === "dismissed" && !said(db, task)))
    },
  }
  tasks.wakes(own)

  const words = (description: string) => ({ type: "string", description })
  const writing = (db: Db, chat: string) => db.prepare("SELECT id FROM messages WHERE chat = ? AND state = 'writing'").get(chat)!.id as string
  const mine = (db: Db, chat: string): Wake => { const w = wakeOf(db, chat); if (w?.state !== "open") throw new Refused("This is over."); return w }
  const tools: Tool[] = [
    {
      name: finishTool, work: "wake", reads: false,
      description: "Ends this look. Call it last and alone, once you have seen what everything else gave.",
      input: {
        type: "object", required: ["items"], properties: {
          message: words("What the person reads. Leave it out if there is nothing to tell"),
          items: { type: "array", description: "Each thing that was due", items: { type: "object", required: ["code", "now"], properties: {
            code: words("Such as f-1a2b3c4d"), now: { type: "string", enum: ["open", "closed"], description: "closed: it is settled, or no use any more" },
            told: words("If your message is about it: what it tells them, in a few words"),
            news: { type: "string", enum: ["new", "needed", "same"], description: "With told. new: something happened, you found out something that they don't know, or you started work. needed: they have to do, decide or answer something by now. same: they know it already, or it is unchanged" }, at: words("If open: when to look next, a day or a local time such as 2027-01-08T15:00"),
            what: words("Only if it is about something else now, such as another day: what it is, anew"), look: words("If open: what to check then"), announced: words("Only if something is announced for that time: what"), known: words("If open: where it stands, in a few words"),
          } } },
        },
      },
      async run(a, chat, input) {
        const db = chats.open(a), answer = writing(db, chat)
        if (Number(db.prepare("SELECT count(*) AS n FROM parts WHERE message = ?1 AND call IS NOT NULL AND nr > (SELECT max(nr) FROM parts WHERE message = ?1 AND call IS NULL)").get({ 1: answer })!.n) > 1) throw new Refused("Call it alone, after you have seen what the others gave.")
        const w = mine(db, chat), news = transaction(db, () => newsFor(db, w))
        if (news) { if (news.outside) gotOutside(db, answer); return { text: news.text, failed: true, waits: true } }
        tried(db, w, input, answer, now())
        spaced(db, w, outcomeOf(db, w, input, now()), now())
        return { text: "This look has ended." }
      },
    },
    {
      name: "start_help", work: "wake", reads: false, acts: () => true,
      description: "Starts longer work for something that is due, beside this look. It runs by itself with your rights, sees only the goal and what the person said about it, and what comes of it arrives in your Bot Chat. Tell them in your message that you started it.",
      input: { type: "object", properties: { code: words("What it is for, such as f-1a2b3c4d"), title: words("A few words"), goal: words("What to do, with all that it needs to know, and how to tell that it is done"), new: words("If one for this has worked before: what is new since then") }, required: ["code", "title", "goal"] },
      async run(a, chat, input) {
        const db = chats.open(a), w = mine(db, chat), code = typeof input.code === "string" ? input.code.trim() : "", title = typeof input.title === "string" ? input.title : "", goal = typeof input.goal === "string" ? input.goal : ""
        if (isStale(db, w)) throw new Refused("This didn't run.")
        const id = transaction(db, () => {
          const follow = db.prepare("SELECT follow FROM wake_items WHERE wake = ?").all(chat).map((i) => i.follow as string).find((f) => codeOf(f) === code)
          if (!follow) throw new Refused(`There is no "${code}" here.`)
          const f = rowOf(db, follow), before = db.prepare(`SELECT h.at, ${opened} AS open, t.state, (SELECT by FROM task_states WHERE chat = t.chat ORDER BY nr DESC LIMIT 1) AS by FROM helps h JOIN tasks t ON t.chat = h.task WHERE h.follow = ? AND h.wake <> '' ORDER BY h.at DESC`).all(follow) as { at: number; open: number; state: string; by: string }[]
          if (f.state !== "open" && f.state !== "told") throw new Refused("This is closed, so nothing is wanted for it.")
          if (db.prepare("SELECT version FROM wake_items WHERE wake = ? AND follow = ?").get(chat, follow)!.version !== f.version) return newsFor(db, w, false)!
          const id = idOf(chat, follow, before.length)
          if (before.some((h) => h.open)) throw new Refused("A task for this is under way already.")
          const theirs = before.length ? db.prepare("SELECT 1 FROM follow_sources s JOIN messages m ON m.id = s.message WHERE s.follow = ?1 AND m.sender = 'person' AND m.created > ?2 UNION SELECT 1 FROM wake_items i, json_each(i.since) s JOIN messages m ON m.id = s.value WHERE i.wake = ?3 AND i.follow = ?1 AND m.created > ?2").get({ 1: follow, 2: before[0]!.at, 3: chat }) !== undefined : true
          if (!theirs && before[0]!.state === "stopped" && before[0]!.by === "person") throw new Refused("The person stopped the task for this, so start another only once they want that.")
          const { failed, ended } = failedFor(db, follow), from = failed < failsInARow ? 0 : ended + waitAfter(failed)
          if (!theirs && from > now()) throw new Refused(`The last ${failed} tasks for this failed, so another can begin from ${clockIn(from, zoneNow(db))} on. Look again then, and tell the person what is in the way if it helps them.`)
          if (!theirs && !failed && !(typeof input.new === "string" && input.new.trim())) throw new Refused('You started a task for this before. Say in "new" what is new since then, or leave it.')
          const { model: usual, parent } = { model: tasks.modelFor(a, w.bot) ?? choiceOf(findBot(db, w.bot)), parent: db.prepare("SELECT parent FROM chats WHERE id = ?").get(chat)!.parent as string }
          const allowed = usual && mayUse(db, w.bot, usual.account) ? usual : chats.modelOf(a, chat)
          tasks.startIn(db, a, { id, from: parent, by: "bot", title, goal, asked: askedFor(db, f), outside: f.outside > 0 || markOf(db, writing(db, chat)) > 0, model: allowed })
          db.prepare("INSERT INTO helps (task, follow, wake, bot, at) VALUES (?, ?, ?, ?, ?)").run(id, follow, chat, w.bot, now())
          return id
        })
        if (typeof id !== "string") { if (id.outside) gotOutside(db, writing(db, chat)); return { text: id.text, failed: true } }
        chats.saved(a.space)
        tasks.next(a)
        return { text: `Started: ${taskCode(id)}. The person can open and stop it. What comes of it arrives in your Bot Chat by itself, so don't wait for it.`, did: { kind: "task", id } }
      },
    },
  ]

  return {
    tools,
    /** When the first thing is due for a person's bots. Null: nothing is, or what is due waits for something else. */
    next(a: Access): number | null {
      const db = chats.open(a)
      const all = allBots(db).flatMap((b) => (modelOf(a, db, b.id) ? waiting(a, db, b.id).map((x) => x.at) : []))
      return all.length ? Math.min(...all) : null
    },
    /** Lets the bots look for which something is due. `then`: called once one has begun or can't. */
    look(a: Access, then: () => void): void {
      tidy(a)
      const db = chats.open(a)
      for (const { id } of allBots(db)) if (modelOf(a, db, id) && dueOf(a, db, id).length)
        void begin(a, id).catch((e) => {
          if (closed || e instanceof NotFound) return
          later.set(key(a, id), now() + againMs)
          console.error(`A bot couldn't look at what is due: ${whatFailed(e)}`)
        }).finally(() => { if (!closed) then() })
    },
    /** Something changed for a person: ends what can't count any more. False if none of their bots follows up on anything, so that this costs nothing then. */
    changed(a: Access): boolean {
      const db = chats.open(a)
      if (!db.prepare("SELECT 1 FROM bots WHERE follows = 1 UNION SELECT 1 FROM wakes WHERE state IN ('open', 'dropped') UNION SELECT 1 FROM helps").get()) return false
      if (tidy(a)) tasks.next(a)
      return true
    },
    /** With which model a bot looks, null for its own, and whether it may use a plan for that. */
    choose(a: Access, bot: string, c: { model?: Choice | null; plan?: boolean }): void {
      const db = chats.open(a)
      transaction(db, () => {
        findBot(db, bot)
        if (c.model !== undefined) db.prepare("UPDATE bots SET follow_model = ? WHERE id = ?").run(c.model && JSON.stringify(c.model), bot)
        if (c.plan !== undefined) db.prepare("UPDATE bots SET follow_plan = ? WHERE id = ?").run(Number(c.plan), bot)
        // What waited for that goes on. What waits for a model that is at its limit has a time, and keeps it.
        if (c.plan) for (const { chat, account } of db.prepare("SELECT t.chat, iif(c.model IS NULL, b.account, c.account) AS account FROM tasks t JOIN chats c ON c.id = t.chat JOIN bots b ON b.id = c.bot WHERE c.bot = ? AND t.state = 'waiting' AND t.why = 'model' AND t.until IS NULL AND EXISTS (SELECT 1 FROM helps WHERE task IN (t.chat, c.parent))").all(bot) as { chat: string; account: string | null }[]) if (account !== null && isPlan(account)) tasks.freed(db, chat)
      })
      chats.saved(a.space)
      if (c.plan) tasks.next(a)
    },
    /** How that is set for a bot, and how it goes. */
    of(a: Access, bot: string): Pick<Follows, "model" | "plan" | "waits" | "failing" | "tokens"> {
      const db = chats.open(a), its = findBot(db, bot), set = db.prepare("SELECT follow_model AS model, follow_plan AS plan FROM bots WHERE id = ?").get(bot) as { model: string | null; plan: number | null }
      const model = set.model === null ? null : JSON.parse(set.model) as Choice, uses = model ?? choiceOf(its)
      const last = db.prepare("SELECT state FROM wakes WHERE bot = ? AND state NOT IN ('open', 'dropped') ORDER BY at DESC, rowid DESC LIMIT ?").all(bot, failsToSay)
      const { tokens } = db.prepare(`SELECT total(iif(input IS NULL, estimate, input) + coalesce(output, 0)) AS tokens FROM requests WHERE started > ?1 AND counted <> 'none' AND chat IN (
        SELECT chat FROM wakes WHERE bot = ?2 UNION SELECT task FROM helps WHERE bot = ?2 UNION SELECT c.id FROM chats c JOIN helps h ON h.task = c.parent WHERE h.bot = ?2)`).get({ 1: now() - 30 * dayMs, 2: bot }) as { tokens: number }
      return { model, plan: set.plan === 1, waits: !uses ? "model" : mayUse(db, bot, uses.account) ? null : "plan", failing: last.length === failsToSay && last.every((w) => w.state === "failed"), tokens }
    },
    close(): void { closed = true },
  }
}
export type OpenWakes = ReturnType<typeof openWakes>
