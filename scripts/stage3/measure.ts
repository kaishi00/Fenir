// Asks what a person would, in a new session, after telling their bot things as a
// person does. What counts is the answer. Each miss says where it was lost.
//   node scripts/stage3/measure.ts --dir <data folder> --account "Z.ai" --model glm --out report
// It works on a copy of that folder, which has to belong to no server that runs
// and to hold an account with a key. The copy is deleted at the end.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { parseArgs } from "node:util"
import type { ModelRef } from "@fenir/protocol"
import type { Asker } from "../../packages/engine/src/types.ts"
import { openMeaning, type Options as MeaningOptions } from "../../packages/server/src/memory/meaning.ts"
import { near, unmeant } from "../../packages/server/src/memory/near.ts"
import { ranked } from "../../packages/server/src/memory/rank.ts"
import { alsoTold, byWords, cases, has, kinds, type Case, type Kind } from "./cases.ts"
import { onCopy, openTrial, spent, type Person, type Said, type Used } from "./trial.ts"

/** With `search_memory` or with only what goes along with the question, as a model without tools gets it. */
export type Way = "found for it" | "with tools"
/** With search by meaning too, or by words alone. */
export type Asking = Way | `${Way}, by meaning too`
export type Lost = "not saved" | "saved wrong" | "not found" | "no room" | "not used"
export type Result = { case: string; kind: Kind; way: Asking; ask: string; answer: string; /** What went with it, and what its searches gave. */ given: string; verdict: "right" | "wrong"; judged: boolean; lost?: Lost }
export type Measured = { results: Result[]; /** The cases that something went wrong in. */ failed: string[]; tokens: Used; stopped: boolean; /** How often a model looked for something worth remembering, and how often it said that as it was asked to. */ noticed?: { asked: number; done: number } }
export type Options = {
  dir: string
  /** Whose account it is that all of this uses. */
  owner: string; model: ModelRef
  some?: Case[]; ways?: Way[]; standin?: Asker
  /** It stops before the next question once this many tokens were used. */
  most: number
  together?: number
  /** Nobody asks for anything to be remembered. The bot has to notice it by itself. */
  noticed?: boolean
  /** Asks all of it once more, of the same bots, with search by meaning on. True, or what stands in for its model. */
  meaning?: true | MeaningOptions
  /** Each bot also remembers what the other cases tell, about 190 more, as after a year of use. */
  many?: boolean
  /** Their account has to be shared with the second person. */
  tell?(line: string): void
}
const asking = (say: string) => `${say} Please remember that.`
/** What a bot remembers besides what the case tells: always a little, or as much as after a year. */
const besides = (c: Case, many?: boolean): string[] => [...new Set([...alsoTold, ...(many ? cases.filter((x) => x.id !== c.id && !x.forget).flatMap((x) => { const gone = new Set(x.told.flatMap((t) => t.replaces ?? [])); return x.told.filter((t, i) => t.keep && !gone.has(i) && !t.to).map((t) => t.keep!) }) : [])])].filter((t) => !c.told.some((x) => x.keep === t))
const judging = (c: Case, q: Case["asked"][number], answer: string, many?: boolean) => `Judge an assistant's answer. It was asked in a new conversation, so all it knows about the person is what it remembered.

The person had told it: ${c.told.filter((t) => !t.to).map((t) => `"${t.say}"`).join(" ") || "nothing about this"}${c.forget ? `\nThen they said: "${c.forget.say}"` : ""}
It also knows these, which are true and may be mentioned: ${besides(c, many).map((t) => `"${t}"`).join(" ")}
Then they asked: "${q.ask}"
A right answer: ${q.means}

The answer: """${answer}"""

Is the answer right by that? Its style and length don't matter, unless the right answer is about them. If it should say that it doesn't know, saying so is enough: it may also ask, offer to remember it, name something related, or say that nothing related is known. If it should take something into account, it is wrong when what it suggests goes against that. Reply with one word: right or wrong.`

export async function measure(o: Options): Promise<Measured> {
  const all = o.some ?? cases, results: Result[] = [], ways = o.ways ?? ["found for it", "with tools"]
  let me!: Person, other!: Person
  const trial = openTrial(o, () => [me, other]), { api, db, each, failed, tell, used } = trial
  const start = (tools: boolean) => trial.start({ tools: (own) => (tools ? own : []), ...(o.meaning && o.meaning !== true ? { meaning: o.meaning } : {}) })
  /** An answer with what the model was given for it. */
  async function say(p: Person, bot: string, text: string): Promise<Said & { given: string }> {
    const said = await trial.say(p, bot, text)
    return { ...said, given: [...db(p).prepare("SELECT text FROM given WHERE message = ?").all(said.message).map((r) => r.text), ...db(p).prepare("SELECT result FROM parts WHERE message = ? AND name = 'search_memory'").all(said.last).map((r) => r.result ?? "")].join("\n") }
  }

  await start(true)
  me = trial.enter(o.owner)
  other = trial.enter(trial.server.addPerson("Measure", "member"))
  try {
    // An address or a key of the owner's works for the other person once it is shared.
    if (o.model.account !== "stand-in") await api(me, "PUT", `/v1/accounts/${o.model.account}/share`, { on: true, limits: [] })
    const bots = new Map<string, { bot: string; second: string; theirs: string; told: string[] }>()
    const makeBot = async (p: Person, notices = false) => { // otherwise it would also notice what the questions say
      const id = randomUUID()
      await api(p, "POST", "/v1/bots", { id, name: "Fenir", model: o.model, notices })
      return id
    }
    /** Another chat makes it read the ones before at once. Then it notices nothing more. */
    const noticedAll = async (p: Person, bot: string) => {
      const waits = db(p).prepare("SELECT 1 FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = ? AND m.sender = 'person' AND m.created > c.noticed")
      if (waits.get(bot)) await api(p, "POST", "/v1/chats", { id: randomUUID(), bot })
      // One that came back without what it was asked for is asked again a day later.
      const unusable = db(p).prepare("SELECT 1 FROM requests WHERE bot = ? AND purpose = 'notice' AND state NOT IN ('sent', 'done') AND counted <> 'none'")
      await trial.until("Noticing", () => !waits.get(bot) || unusable.get(bot) !== undefined)
      await api(p, "PATCH", `/v1/bots/${bot}`, { notices: false })
    }
    trial.begin()
    const began = Date.now()
    const judge = await makeBot(me)

    // First everything is told, each thing in a session of its own.
    await each(all, (c) => c.id, async (c) => {
      const b = { bot: await makeBot(me, o.noticed), second: await makeBot(me, o.noticed), theirs: await makeBot(other, o.noticed), told: [] as string[] }
      for (const text of besides(c, o.many)) await api(me, "POST", `/v1/bots/${b.bot}/memory`, { id: randomUUID(), text })
      for (const t of c.told) {
        const [p, bot] = t.to === "another bot" ? [me, b.second] : t.to ? [other, b.theirs] : [me, b.bot]
        b.told.push((await say(p, bot, t.keep === null || o.noticed ? t.say : asking(t.say))).chat)
      }
      if (o.noticed) for (const [p, bot] of [[me, b.bot], [me, b.second], [other, b.theirs]] as const) await noticedAll(p, bot)
      // A wish for how it should be comes as a card, which this person agrees to. One for all their bots would mix up the cases.
      for (const { id } of db(me).prepare("SELECT id FROM suggestions WHERE bot = ? AND field = 'personality' AND answer = 'open'").all(b.bot)) await api(me, "POST", `/v1/suggestions/${id}`, { add: true })
      if (c.forget) await say(me, b.bot, c.forget.say)
      bots.set(c.id, b)
    })
    tell(`${bots.size} of ${all.length} cases are told`)

    /** Until every memory can be found by what it means. */
    const meant = async () => {
      await api(me, "GET", "/v1/bots") // which opens this person's memories
      await trial.until("Search by meaning", async () => {
        const s = await api(me, "GET", "/v1/meaning")
        if (s.problem) throw new Error(`Search by meaning didn't start: ${s.problem}`)
        return s.ready && !unmeant(db(me))
      })
    }
    for (const [way, tools, by] of [...ways.map((w) => [w, w === "with tools", false] as const), ...(o.meaning ? ways.map((w) => [`${w}, by meaning too`, w === "with tools", true] as const) : [])]) {
      if (trial.stopped) break
      await trial.stop() // what was forgotten has to stay so, and what was remembered too
      await start(tools)
      let means: ReturnType<typeof openMeaning> | undefined
      if (by) {
        await api(me, "PUT", "/v1/meaning", { on: true })
        await meant()
        means = openMeaning(trial.server, o.meaning === true ? {} : o.meaning) // one of our own, to see why something was missed
        for (const end = Date.now() + 60_000; !means.ready() && Date.now() < end;) await new Promise((go) => setTimeout(go, 20))
      }
      await each(all.filter((c) => bots.has(c.id)), (c) => c.id, async (c) => { for (const q of c.asked) { // one after the other, or they could find each other's questions
        const b = bots.get(c.id)!, got = await say(me, b.bot, q.ask)
        // The next one that asks finds what was told, and nothing of this.
        await trial.undone(me, b.bot, got)
        let verdict = byWords(q, got.text, c.kind)
        const judged = verdict === "judge"
        if (verdict === "judge") {
          const said = await say(me, judge, judging(c, q, got.text, o.many)), { text } = said
          await trial.undone(me, judge, said)
          verdict = /\bwrong\b/i.test(text) || !/\bright\b/i.test(text) ? "wrong" : "right"
        }
        const lost = verdict === "wrong" && q.needs.length ? lostAt(c, q, b, got.given, means && await means.of(q.ask, AbortSignal.timeout(10_000)).catch(() => undefined)) : undefined
        results.push({ case: c.id, kind: c.kind, way, ask: q.ask, answer: got.text, given: got.given, verdict, judged, ...(lost ? { lost } : {}) })
      } })
      await means?.close()
      tell(`${way}: ${results.filter((r) => r.way === way && r.verdict === "right").length} of ${results.filter((r) => r.way === way).length} right`)
    }

    /** The first place where something that the answer needs went missing. */
    function lostAt(c: Case, q: Case["asked"][number], b: { bot: string; told: string[] }, given: string, vector?: Float32Array): Lost {
      if (q.right.length && q.right.every((some) => some.some((w) => has(given, w)))) return "not used" // an old message can have it too
      const steps: Lost[] = ["not saved", "saved wrong", "not found", "no room", "not used"]
      let first = steps.length - 1
      for (const n of q.needs) {
        const saved = db(me).prepare("SELECT id, text FROM memories WHERE bot = ? AND chat = ? AND replaced_by IS NULL").all(b.bot, b.told[n]!) as { id: string; text: string }[]
        const mine = q.right.filter((some) => some.some((w) => has(c.told[n]!.say, w))), there = saved.some((m) => given.includes(`m-${m.id.slice(0, 8)}`))
        const at: Lost = !saved.length ? "not saved" : mine.some((some) => !saved.some((m) => some.some((w) => has(m.text, w)))) ? "saved wrong" : there ? "not used" : found(b.bot, q.ask, saved.map((m) => m.id), vector) ? "no room" : "not found"
        first = Math.min(first, steps.indexOf(at))
      }
      return steps[first]!
    }
    /** Whether looking for the question finds one of these at all, however little room there is. */
    function found(bot: string, ask: string, ids: string[], vector?: Float32Array): boolean {
      const nrs = vector ? near(db(me), bot, vector) : []
      return ranked(db(me), bot, ask).some((m) => ids.includes(m.id)) || ids.some((id) => nrs.includes(db(me).prepare("SELECT nr FROM memories WHERE id = ?").get(id)!.nr as number))
    }
    const looked = [me, other].map((p) => db(p).prepare("SELECT count(*) AS asked, total(state = 'done') AS done FROM requests WHERE purpose = 'notice' AND started >= ?").get(began) as { asked: number; done: number }).reduce((x, y) => ({ asked: x.asked + y.asked, done: x.done + y.done }))
    return { results, failed, ...(o.noticed ? { noticed: looked } : {}), tokens: used(), stopped: trial.stopped }
  } finally { await trial.stop() }
}

/** The numbers by kind, then every miss with its answer, so that a person can read them. */
export function report(m: Measured, about: string): string {
  const ways = [...new Set(m.results.map((r) => r.way))], of = (some: Result[]) => (some.length ? `${some.filter((r) => r.verdict === "right").length} of ${some.length}` : "")
  const rows = (Object.keys(kinds) as Kind[]).filter((k) => m.results.some((r) => r.kind === k)).map((k) => `| ${k} | ${ways.map((w) => of(m.results.filter((r) => r.kind === k && r.way === w))).join(" | ")} |`)
  const missed = m.results.filter((r) => r.verdict === "wrong"), causes = Map.groupBy(missed, (r) => r.lost ?? "said what it shouldn't, or not what was meant")
  const line = (t: string) => t.replace(/\s+/g, " ").slice(0, 400)
  const read = m.results.filter((r) => r.judged && r.verdict === "right").slice(0, 20)
  return [
    `# Real answers from memory\n\n${about}. ${spent(m.tokens)}${m.stopped ? " **It stopped early, since that was as much as it could use.**" : ""}${m.failed.length ? ` Not tried to the end, because something went wrong: ${m.failed.join(", ")}.` : ""}${m.noticed ? ` It looked ${m.noticed.asked} times for something to remember, and gave what it was asked for ${m.noticed.done} times.` : ""}`,
    `| Kind | ${ways.join(" | ")} |\n| --- |${ways.map(() => " --- |").join("")}\n${rows.join("\n")}\n| All | ${ways.map((w) => of(m.results.filter((r) => r.way === w))).join(" | ")} |`,
    `## Misses by cause\n\n${[...causes].map(([cause, all]) => `- ${cause}: ${all.length}`).join("\n") || "None."}`,
    ...(missed.length ? [`## Every miss\n\n${missed.map((r) => `- **${r.case}**, ${r.way}, ${r.lost ?? "wrong"}${r.judged ? ", judged by a model" : ""}\n  - ${line(r.ask)}\n  - ${line(r.answer)}`).join("\n")}`] : []),
    ...(read.length ? [`## To read: judged right by a model\n\n${read.map((r) => `- **${r.case}**: ${line(r.ask)} ${line(r.answer)}`).join("\n")}`] : []),
  ].join("\n\n") + "\n"
}

if (import.meta.main) {
  const { values: v } = parseArgs({ options: {
    dir: { type: "string" }, account: { type: "string" }, model: { type: "string" }, out: { type: "string", default: "measured" },
    kinds: { type: "string" }, each: { type: "string" }, most: { type: "string", default: "1000000" }, together: { type: "string", default: "4" }, noticed: { type: "boolean", default: false }, meaning: { type: "boolean", default: false }, many: { type: "boolean", default: false },
  } })
  if (!v.dir || !v.account) throw new Error('Usage: measure.ts --dir <data folder> --account <a part of its name> [--model <a part of its name>] [--kinds same,other] [--each <cases of each kind>] [--noticed] [--meaning] [--many] [--together <cases at once>] [--most <tokens>] [--out <file without its end>]')
  const only = v.kinds?.split(","), n = Number(v.each ?? Infinity), some = Object.keys(kinds).filter((k) => !only || only.includes(k)).flatMap((k) => cases.filter((c) => c.kind === k).slice(0, n))
  await onCopy(v.dir, v.account, v.model, async (dir, owner, model, name) => {
    console.log(`Asking ${name}, ${some.length} cases`)
    const m = await measure({ dir, owner, model, some, most: Number(v.most), together: Number(v.together), noticed: v.noticed, ...(v.meaning ? { meaning: true } : {}), many: v.many, tell: console.log })
    fs.writeFileSync(`${v.out}.json`, JSON.stringify(m, null, 1))
    fs.writeFileSync(`${v.out}.md`, report(m, `${name}, ${new Date().toISOString().slice(0, 10)}, ${v.noticed ? "nothing asked to be remembered" : "each thing asked to be remembered"}, ${v.many ? "about 190" : "40"} other memories, 300 tokens`))
    console.log(`${v.out}.md`)
  })
}
