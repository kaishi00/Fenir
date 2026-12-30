// How many skills a bot's list has to name, with a real model: the fewest with
// which it opens the right one and none for nothing, and what that costs.
//   node scripts/stage3/skills-list.ts --dir <data folder> --account "Z.ai" --model glm --out list
// It works on a copy of that folder, as measure.ts does, and downloads the model
// for search by meaning into it.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { parseArgs } from "node:util"
import type { ModelRef } from "@fenir/protocol"
import type { Tool } from "../../packages/server/src/answers.ts"
import type { Options as MeaningOptions } from "../../packages/server/src/memory/meaning.ts"
import { ceiling } from "../../packages/server/src/skills/use.ts"
import { manySkills, ordinary, wanted } from "./skills-cases.ts"
import { onCopy, openTrial, spent, type Options as TrialOptions, type Person, type Used } from "./trial.ts"

/** `listed`: how many the list names. `standsOut`: how much one has to, to go along with a message, or null for none. */
export type Setting = { listed: number; standsOut: number | null }
/** The smallest first. */
const settings: Setting[] = [0, 5, 10, 15].flatMap((listed) => [null, 0.3, 0.225].map((standsOut) => ({ listed, standsOut })))
/** What counts as good enough (docs/plans/stage-3-skills.md, E1). */
const finds = 0.9, forNothing = 0.02
/** A message in a chat: what it took all together, and what the skills before one was opened are in it. */
type Cost = { first: boolean; input: number; cached: number | null; firstMs: number }
export type Tried = Setting & {
  skills: number
  /** `listed`: whether the list named it. `opened`: which it opened. `looked`: with which words it searched, and `shown`: whether that search, or Fenir with the message, named it. */
  asked: { name: string; listed: boolean; opened: string[]; looked: string[]; shown: boolean }[]
  nothing: { text: string; opened: string[]; looked: boolean }[]
  costs: Cost[]
  /** Whether it was good enough. Null if it wasn't tried to the end for another reason. */
  good: boolean | null
}
export type Measured = { tried: Tried[]; /** The same messages to a bot without skills. */ without: Cost[]; best: Setting | null; failed: string[]; tokens: Used; stopped: boolean }
export type Options = TrialOptions & {
  owner: string; model: ModelRef
  settings?: Setting[]; /** How many skills there are. */ counts?: number[]; asks?: typeof wanted; others?: string[]
  /** What stands in for the model of search by meaning. */
  meaning?: MeaningOptions
  /** Only the requests that need a skill, all of them in each setting. That says less, and which wording or list is worth the whole test. */
  findOnly?: boolean
}

/** Every `n`th, so that they are of all kinds. */
const spread = <T>(all: T[], n: number): T[] => Array.from({ length: Math.min(n, all.length) }, (_, i) => all[Math.floor((i * all.length) / Math.min(n, all.length))]!)
const middle = (x: number[]): number => x.toSorted((a, b) => a - b)[Math.floor(x.length / 2)] ?? 0
/** So much of an answer without a skill says that it won't open one any more. */
const begun = 400
const wrong = (a: Tried["asked"][number]) => !a.opened.includes(a.name)

export async function measure(o: Options): Promise<Measured> {
  const counts = o.counts ?? [200, 1000], asks = o.asks ?? wanted, others = o.others ?? spread(ordinary, 150)
  const pairs = Array.from({ length: Math.ceil(others.length / 2) }, (_, i) => others.slice(2 * i, 2 * i + 2)), tried: Tried[] = [], without: Cost[] = []
  let me!: Person
  const trial = openTrial(o, () => [me]), { api, db, say, failed, tell } = trial, bots = new Map<number, string>(), names = new Map<string, string>()
  /** What the bot did with its skills in a chat where only that counts. Once one is open, nothing more is asked there. */
  const doing = new Map<string, { opened: string[]; looked: string[]; shown: string[] }>()
  const watched = (t: Tool): Tool => (t.name !== "skill" ? t : { ...t, async run(a, chat, input, signal) {
    const given = await t.run(a, chat, input, signal), on = doing.get(chat)
    if (!on || !given.skill) return given
    if ("found" in given.skill) { on.looked.push(String(input.words)); on.shown.push(...given.skill.found.map((id) => names.get(id)!)) }
    if (!("open" in given.skill)) return given
    on.opened.push(names.get(given.skill.open)!)
    await new Promise((end) => { if (signal.aborted) end(null); else signal.addEventListener("abort", end, { once: true }) })
    return given
  } })
  const start = (s: Setting) => trial.start({ tools: (own) => own.map(watched), skills: { listed: s.listed, standsOut: s.standsOut ?? Infinity }, ...(o.meaning ? { meaning: o.meaning } : {}) })
  const makeBot = async () => { const id = randomUUID(); await api(me, "POST", "/v1/bots", { id, name: "Fenir", model: o.model, notices: false }); return id }

  /** Two ordinary messages in one chat, and what each took. */
  async function talk(bot: string, texts: string[], costs: Cost[], nothing?: Tried["nothing"]): Promise<void> {
    const chat = randomUUID(), did = []
    try {
      for (const [i, text] of texts.entries()) {
        const said = await say(me, bot, text, chat), opened = said.did.flatMap((d) => (d.kind === "skill" && d.what === "used" ? [names.get(d.skill)!] : []))
        did.push(...said.did)
        nothing?.push({ text, opened, looked: db(me).prepare("SELECT 1 FROM parts WHERE message = ? AND name = 'skill'").get(said.last) !== undefined })
        // Only its first request: more of them come from what it does, which isn't about the list.
        const r = db(me).prepare("SELECT coalesce(input, estimate) AS input, cached FROM requests WHERE message = ? ORDER BY started, rowid LIMIT 1").get(said.last) as { input: number; cached: number | null }
        costs.push({ first: !i, ...r, firstMs: said.firstMs })
      }
    } finally { if (did.length || db(me).prepare("SELECT 1 FROM chats WHERE id = ?").get(chat)) await trial.undone(me, bot, { chat, did }) }
  }

  await start({ listed: 0, standsOut: null })
  me = trial.enter(o.owner)
  try {
    for (const n of counts) bots.set(n, await makeBot())
    const plain = await makeBot(), all = manySkills(Math.max(...counts)), ids: string[] = []
    // Following one costs next to nothing, since what is tried ends once it is open.
    for (const [i, s] of all.entries()) {
      const id = randomUUID()
      await api(me, "POST", "/v1/skills", { id, ...s, instructions: "For this test, only answer: It is open.", bots: counts.filter((n) => i < n).map((n) => bots.get(n)!) })
      names.set(id, s.name)
      ids.push(id)
    }
    // The first ones are those that the list names, so some are on it and most aren't. Being opened in a test doesn't move one up.
    db(me).exec("UPDATE skills SET pinned = 0; CREATE TRIGGER skill_uses_none AFTER INSERT ON skill_uses BEGIN DELETE FROM skill_uses WHERE rowid = NEW.rowid; END")
    for (const [i, id] of ids.entries()) db(me).prepare("UPDATE skills SET changed = ? WHERE id = ?").run(ids.length - i, id)
    await api(me, "PUT", "/v1/meaning", { on: true })
    await trial.until("Reading what the skills mean", async () => {
      const s = await api(me, "GET", "/v1/meaning")
      if (s.problem) throw new Error(`Search by meaning didn't start: ${s.problem}`)
      return s.ready && Number(db(me).prepare("SELECT count(*) AS n FROM skill_meanings").get()!.n) >= ids.length
    })
    trial.begin()
    await trial.each(pairs.slice(0, 15), (p) => p[0]!, (p) => talk(plain, p, without))

    let best: Setting | null = null
    for (const s of o.settings ?? settings) {
      if (best || trial.stopped) break
      await trial.stop()
      await start(s)
      let good = true
      for (const n of counts) {
        if (!good || trial.stopped) break
        const t: Tried = { ...s, skills: n, asked: [], nothing: [], costs: [], good: null }, bot = bots.get(n)!, before = failed.length
        tried.push(t)
        // Once it can't be good enough any more, the rest isn't asked: finding first, since that needs fewer.
        const misses = () => t.asked.filter(wrong).length > (1 - finds) * asks.length + 1e-9, needless = () => t.nothing.filter((x) => x.opened.length).length >= forNothing * others.length
        await trial.each(asks, (a) => a.name, async (a) => {
          const chat = randomUUID(), on = { opened: [], looked: [], shown: [] } as { opened: string[]; looked: string[]; shown: string[] }
          doing.set(chat, on)
          const said = await say(me, bot, a.ask, chat, (text) => on.opened.length > 0 || text.length > begun)
          doing.delete(chat)
          const named = db(me).prepare("SELECT skill FROM skill_hints WHERE message = ?").all(said.message).map((r) => names.get(r.skill as string)!)
          t.asked.push({ name: a.name, listed: all.findIndex((x) => x.name === a.name) < s.listed, opened: on.opened, looked: on.looked, shown: [...on.shown, ...named].includes(a.name) })
          await trial.undone(me, bot, said)
        }, () => !o.findOnly && misses())
        if (!o.findOnly && !misses()) await trial.each(pairs, (p) => p[0]!, (p) => talk(bot, p, t.costs, t.nothing), needless)
        if (misses() || needless()) t.good = false
        else if (o.findOnly) t.good = null
        else if (!trial.stopped && failed.length - before <= (asks.length + pairs.length) / 20) t.good = true // one that failed on the way says nothing about the list
        good = t.good === true || (o.findOnly === true && !trial.stopped)
        tell(`${about(s)}, ${n} skills: ${t.asked.filter((x) => !wrong(x)).length} of ${t.asked.length} found, ${t.good ? "good enough" : t.good === false ? "not good enough" : "not tried to the end"}, ${trial.used().input + trial.used().output} tokens so far`)
      }
      if (good && !trial.stopped && !o.findOnly) best = s
    }
    return { tried, without, best, failed, tokens: trial.used(), stopped: trial.stopped }
  } finally { await trial.stop() }
}

const about = (s: Setting) => `${s.listed} in the list, ${s.standsOut === null ? "none with a message" : `with a message from ${s.standsOut}`}`

export function report(m: Measured, who: string): string {
  const of = (n: number, all: number) => (all ? `${n} of ${all}` : "")
  const cost = (all: Cost[], first: boolean) => {
    const some = all.filter((c) => c.first === first), known = some.filter((c) => c.cached !== null)
    return some.length ? `${middle(some.map((c) => c.input - (c.cached ?? 0)))} new, ${known.length === some.length ? middle(known.map((c) => c.cached!)) : "?"} cached, ${(middle(some.map((c) => c.firstMs)) / 1000).toFixed(1)} s` : ""
  }
  const rows = m.tried.map((t) => { const on = t.asked.filter((a) => a.listed), off = t.asked.filter((a) => !a.listed); return `| ${t.listed} | ${t.standsOut ?? "none"} | ${t.skills} | ${of(on.filter((a) => !wrong(a)).length, on.length)} | ${of(off.filter((a) => !wrong(a)).length, off.length)} | ${of(t.nothing.filter((x) => x.opened.length).length, t.nothing.length)} | ${of(t.nothing.filter((x) => x.looked).length, t.nothing.length)} | ${cost(t.costs, true)} | ${cost(t.costs, false)} | ${t.good === null ? "not to the end" : t.good ? "yes" : "no"} |` })
  const line = (t: string) => t.replace(/\s+/g, " ").slice(0, 200)
  const missed = m.tried.flatMap((t) => [...t.asked.filter(wrong).map((a) => `- ${about(t)}, ${t.skills} skills: ${a.name}, opened ${a.opened.join(", ") || "none"}, ${a.looked.length ? `looked for "${a.looked.map(line).join('", "')}"` : "didn't look"}, ${a.listed || a.shown ? "it was named" : "it wasn't named"}`), ...t.nothing.filter((x) => x.opened.length).map((x) => `- ${about(t)}, ${t.skills} skills: opened ${x.opened.join(", ")} for "${line(x.text)}"`)])
  return [
    `# How long the list of skills has to be\n\n${who}. ${spent(m.tokens)}${m.stopped ? " **It stopped early, since that was as much as it could use.**" : ""}${m.failed.length ? ` Not tried to the end, because something went wrong: ${m.failed.map(line).join(", ")}.` : ""}`,
    `**${m.best ? `The smallest that is good enough: ${about(m.best)}.` : "None was good enough."}** Good enough is the right skill for ${finds * 100}% of requests, and one for nothing with fewer than ${forNothing * 100}% of messages. Once a setting couldn't reach that, the rest wasn't asked. The skills take at most ${ceiling} tokens before one is open.`,
    `| In the list | With a message | Skills | Found, in the list | Found, not in it | Opened for nothing | Looked for nothing | First message | Later message | Good enough |\n|${" --- |".repeat(10)}\n| no skills | | 0 | | | | | ${cost(m.without, true)} | ${cost(m.without, false)} | |\n${rows.join("\n")}`,
    "Tokens and seconds until the first word are the middle one of all, of a message's first request.",
    ...(missed.length ? [`## Every miss\n\n${missed.join("\n")}`] : []),
  ].join("\n\n") + "\n"
}

if (import.meta.main) {
  const { values: v } = parseArgs({ options: { dir: { type: "string" }, account: { type: "string" }, model: { type: "string" }, out: { type: "string", default: "skills-list" }, most: { type: "string", default: "2400000" }, together: { type: "string", default: "4" }, few: { type: "boolean", default: false }, "find-only": { type: "boolean", default: false }, settings: { type: "string" }, counts: { type: "string" } } })
  if (!v.dir || !v.account) throw new Error("Usage: skills-list.ts --dir <data folder> --account <a part of its name> [--model <a part of its name>] [--few] [--find-only] [--settings 5/none,5/0.225] [--counts 200,1000] [--together <chats at once>] [--most <tokens>] [--out <file without its end>]")
  await onCopy(v.dir, v.account, v.model, async (dir, owner, model, name) => {
    const m = await measure({ dir, owner, model, most: Number(v.most), together: Number(v.together), tell: console.log, findOnly: v["find-only"],
      ...(v.settings ? { settings: v.settings.split(",").map((x) => { const [n, from] = x.split("/"); return { listed: Number(n), standsOut: from === "none" ? null : Number(from) } }) } : {}), ...(v.counts ? { counts: v.counts.split(",").map(Number) } : {}),
      ...(v.few ? { settings: [{ listed: 5, standsOut: 0.3 }], counts: [60], asks: spread(wanted, 5), others: spread(ordinary, 6) } : {}) })
    fs.writeFileSync(`${v.out}.json`, JSON.stringify(m, null, 1))
    fs.writeFileSync(`${v.out}.md`, report(m, `${name}, ${new Date().toISOString().slice(0, 10)}`))
    console.log(`${v.out}.md`)
  })
}
