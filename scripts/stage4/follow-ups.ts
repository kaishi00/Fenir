// Whether bots that follow up by themselves help, with a real model and all of Fenir's own code: two made-up fortnights are told to a server
// whose clock is moved on, hour by hour. Only the web is made up. It judges nothing finally: a person reads what the bots wrote.
//   FENIR_ADDRESS=<OpenAI's format> FENIR_KEY=<key> node scripts/stage4/follow-ups.ts --model glm-5.4 --most 700000 --out trial
// `--dry` asks a stand-in, to see that all of it works. `--lives A` plays one. The folder that it uses is new, and deleted at the end.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { parseArgs } from "node:util"
import type { Tool } from "../../packages/server/src/answers.ts"
import { openServer } from "../../packages/server/src/storage.ts"
import { dueIn, standin } from "../../packages/server/test/standin.ts"
import { openTrial, spent, type Person } from "../stage3/trial.ts"
import { lives, type At, type Life } from "./follow-ups-lives.ts"

const { values: v } = parseArgs({ options: { model: { type: "string", default: "glm-5.4" }, most: { type: "string", default: "700000" }, out: { type: "string", default: "follow-ups" }, lives: { type: "string", default: "A,B" }, dry: { type: "boolean", default: false } } })
const hour = 3_600_000, zone = "Europe/Berlin", most = Number(v.most), { FENIR_ADDRESS: address, FENIR_KEY: key } = process.env
delete process.env.FENIR_KEY // no command that a bot runs gets it
if (!v.dry && !address) throw new Error("FENIR_ADDRESS says where the model is, and FENIR_KEY its key")
/** When that is. The clocks don't change in either fortnight. */
const when = (l: Life, [day, h]: At): number => Date.parse(`${l.start}T00:00:00+01:00`) + (day * 24 + h) * hour
const clockOf = (ms: number): string => new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(ms)

/** A search and a page as Fenir gives them, from the pages that this life has. */
function madeUp(l: Life, now: () => number, asked: string[]): (own: Tool[]) => Tool[] {
  const at = (p: Life["pages"][number]) => p.text.findLast(([from]) => when(l, from) <= now())![1]
  return (own) => own.filter((t) => t.name !== "browser" && t.name !== "run").map((t): Tool => t.name === "search_web" ? { ...t, there: () => true, run: async (_a, _chat, { words, goal }) => {
    const all = [words, goal].flat().join(" ").toLowerCase(), hits = l.pages.map((p) => ({ p, n: p.words.split(" ").filter((w) => all.includes(w)).length })).filter((h) => h.n > 1).sort((x, y) => y.n - x.n).slice(0, 3)
    asked.push(`${clockOf(now())} searched: ${[words].flat().join(", ")}`)
    return { text: hits.length ? hits.map(({ p }, i) => `${i + 1}. ${p.title}\n${p.address}\n${at(p).slice(0, 160)}`).join("\n\n") : "This search found nothing." }
  } } : t.name === "read" ? { ...t, run: async (a, chat, input, signal, news, sees) => {
    if (!/^https?:/i.test(String(input.what).trim())) return t.run(a, chat, input, signal, news, sees)
    const p = l.pages.find((p) => p.address === String(input.what).trim())
    asked.push(`${clockOf(now())} opened: ${String(input.what)}`)
    return { text: p ? `${p.title}\n\n${at(p)}` : "This page doesn't exist." }
  } } : t)
}

async function play(l: Life, left: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-follow-ups-"))
  try {
    // The clock goes on by itself between two hours, since what waits for a model goes by it.
    let set = when(l, [0, 7]), since = Date.now()
    const now = () => set + Date.now() - since, asked: string[] = [], seen: { at: string; told: string }[] = [], ai = v.dry ? standin({
      // It takes the first words of a chat for something to come back to the next morning, and tells of it.
      notices: (r) => { const all = r.messages.map((m) => ("text" in m ? m.text : "")).join("\n"), said = l.talks.flatMap((t) => t.said.map(([x]) => x)).findLast((x) => all.includes(x)); return JSON.stringify({ remember: [], talk: [], follow: said ? [{ what: said.slice(0, 40), why: "To see that it works", quote: said.slice(0, 30), when: new Date(now() + 24 * hour).toISOString().slice(0, 10) }] : [], change: [] }) },
      looks: (r) => ({ name: "finish", input: { message: "It looked.", items: dueIn(r).map((code) => ({ code, now: "closed", told: "It looked", news: "new" })) } }),
    }) : undefined
    { const s = openServer(dir); s.addPerson(l.person, "owner"); s.close() }
    let me!: Person
    const trial = openTrial({ dir, most: left, tell: console.log, ...(ai ? { standin: ai } : {}) }, () => [me]), { api, db } = trial
    await trial.start({ now, readEveryMs: 150, clockEveryMs: 150, settleMs: 100, tools: madeUp(l, now, asked) })
    me = trial.enter(trial.server.db.prepare("SELECT id FROM people").get()!.id as string)
    try {
      const ref = v.dry ? { account: "stand-in", model: "stand-in" } : { account: randomUUID(), model: v.model }
      if (!v.dry) await api(me, "POST", "/v1/accounts", { id: ref.account, kind: "address", provider: "openai", name: "Trial", address, ...(key ? { key } : {}) })
      await api(me, "PUT", "/v1/zone", { zone })
      await api(me, "PUT", "/v1/profile", { text: l.profile, was: "" })
      const bot = randomUUID()
      await api(me, "POST", "/v1/bots", { id: bot, name: l.bot, model: ref })
      const home = (await api(me, "GET", "/v1/bots")).bots.find((b: { id: string }) => b.id === bot).chat as string
      if (!(await api(me, "GET", `/v1/bots/${bot}/follows`)).on) throw new Error("It should follow up from the start")
      const calm = ai ? 250 : 1500, count = () => String(db(me).prepare("SELECT (SELECT count(*) FROM requests) || ' ' || (SELECT count(*) FROM requests WHERE ended IS NULL) || ' ' || (SELECT count(*) FROM wakes WHERE state = 'open') AS n").get()!.n)
      /** Until nobody works any more. A look that asks the person something, or waits for a later try, doesn't hold it up. */
      async function settled(): Promise<void> {
        for (let last = "", same = Date.now(), end = Date.now() + 900_000; Date.now() < end; await pause(50)) {
          const n = count()
          if (n !== last) { last = n; same = Date.now() }
          const busy = Number(n.split(" ")[1]) > 0 || db(me).prepare("SELECT 1 FROM tasks WHERE state = 'running'").get() !== undefined
          if (!busy && Date.now() - same >= calm) return
        }
        trial.tell(`${clockOf(now())}: it still works after 15 minutes`)
      }
      const told = new Set<string>()
      async function look(): Promise<void> {
        for (const m of (await api(me, "GET", `/v1/chats/${home}/messages`)).messages) if (m.from === "fenir" && !told.has(m.id)) { told.add(m.id); seen.push({ at: clockOf(m.created), told: `${m.card?.kind ?? ""}: ${m.text}` }); trial.tell(`${clockOf(m.created)} ${m.text.slice(0, 160)}`) }
      }
      trial.begin()
      let stopped = false
      try { for (let h = 7; h < 14 * 24 && !stopped; h++) {
        const clock = h % 24, day = (h - clock) / 24, talks = l.talks.filter((t) => t.at[0] === day && t.at[1] === clock)
        if ((clock < 7 || clock > 22) && !talks.length) continue
        set = when(l, [day, clock]); since = Date.now()
        // What is due comes first, as it would for somebody who writes a little later.
        await settled()
        await look()
        for (const t of talks) {
          const chat = t.chat === "bot-chat" ? home : randomUUID()
          for (const [said] of t.said) try { await trial.say(me, bot, said, chat) } catch (e) { if (trial.stopped) { stopped = true; break } trial.failed.push(`${clockOf(now())}: ${(e as Error).message}`) }
        }
        const u = trial.used()
        stopped ||= u.input + u.output >= left
      }
      if (!stopped) await settled()
      await look() } catch (e) { stopped = true; trial.failed.push(`It broke off: ${(e as Error).stack}`) } // what was paid for is kept
      const q = (sql: string) => db(me).prepare(sql).all().map((r) => ({ ...r }))
      return {
        life: l.name, stopped, failed: trial.failed, used: trial.used(), seen, asked,
        by: q(`SELECT CASE WHEN chat IN (SELECT chat FROM wakes) THEN 'looks' WHEN chat IN (SELECT task FROM helps) THEN 'work it started' ELSE purpose END AS what, count(*) AS requests, total(${v.dry ? "estimate" : "coalesce(input, estimate)"}) AS input, total(cached) AS cached, total(output) AS output FROM requests GROUP BY 1`),
        follows: q("SELECT f.what, f.why, quote_of.text AS said, f.state, f.earliest, f.exact, f.latest, f.next, f.looks, f.told FROM follows f JOIN messages quote_of ON quote_of.id = f.message ORDER BY f.created"),
        looks: q("SELECT w.chat, w.at, w.state, w.items FROM wakes w ORDER BY w.at").map((w) => ({ ...w, when: clockOf(Number(w.at)) })),
        helps: q("SELECT * FROM helps"), tasks: q("SELECT c.title, t.state FROM tasks t JOIN chats c ON c.id = t.chat"),
        talk: q("SELECT chat, created, sender, text FROM messages ORDER BY created"),
      }
    } finally { await trial.stop() }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

let left = most
for (const l of lives.filter((l) => v.lives.split(",").includes(l.name))) {
  const r = await play(l, left)
  left -= r.used.input + r.used.output
  // A first sorting, by words and days. What counts is a person who reads it.
  const sorted = l.truth.map((t) => { const hits = r.seen.filter((s) => s.told.startsWith("followed: ") && t.about.test(s.told)); return { key: t.key, settled: t.settled !== undefined, from: clockOf(when(l, t.from)), to: clockOf(when(l, t.to)), told: hits.map((s) => s.at), fact: !t.must || hits.some((s) => t.must!.test(s.told)), note: t.note } })
  fs.writeFileSync(`${v.out}-${l.name}.json`, JSON.stringify({ ...r, sorted }, null, 1))
  console.log(`\n${l.name}: ${spent(r.used)}${r.stopped ? " It stopped at its limit." : ""}`)
  console.table(r.by)
  console.table(sorted.map(({ note: _, ...x }) => ({ ...x, told: x.told.join("; ") })))
  if (r.failed.length) console.log(r.failed.join("\n"))
  if (left <= 0) break
}
