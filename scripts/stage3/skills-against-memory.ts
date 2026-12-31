// Whether a skill does better than memory alone, for each kind of work, with a
// real model. A person says once how they want something and has it remembered.
// What a bot does with that is its own: a memory holds one short fact, so for a
// long method it can also be the old chat that it finds again.
// Another bot is told the same, and saves it as a skill too. Then both are asked
// for it five times, in new sessions.
//   node scripts/stage3/skills-against-memory.ts --dir <data folder> --account "Z.ai" --model glm --out against
// It works on a copy of that folder, as measure.ts does. The reports need web
// search to be on in it.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { parseArgs } from "node:util"
import type { ModelRef } from "@fenir/protocol"
import { alsoTold } from "./cases.ts"
import { tasks as every, type Kind, type Task } from "./skills-tasks.ts"
import type { Options as MeaningOptions } from "../../packages/server/src/memory/meaning.ts"
import { unmeant } from "../../packages/server/src/memory/near.ts"
import { onCopy, openTrial, spent, type Options as TrialOptions, type Person, type Used } from "./trial.ts"

export type Way = "memory" | "skill"
const ways: Way[] = ["memory", "skill"]
export type Run = { task: string; kind: Kind; way: Way; ask: string; answer: string; /** What wasn't as they want it. */ missed: string[]; opened: boolean; /** Whether it looked in its memories and old chats. */ looked: boolean; tokens: number; /** Of them, new ones of the input. Null if the provider didn't say. */ fresh: number | null; steps: number; firstMs: number }
export type Verdict = { kind: Kind; better: boolean; why: string }
export type Measured = { runs: Run[]; verdicts: Verdict[]; /** What the bots saved. */ saved: { task: string; /** What the one without a skill said to it, and each call it made. */ said: string; calls: string[]; memories: string[]; skill: string | null }[]; /** Tasks that couldn't be tried, since web search is off. */ without: string[]; failed: string[]; tokens: Used; stopped: boolean }
export type Options = TrialOptions & { owner: string; model: ModelRef; tasks?: Task[]; /** How often each way. */ times?: number; meaning?: MeaningOptions }

const right = (runs: Run[]) => runs.filter((r) => !r.missed.length).length
const average = (runs: Run[], f: (r: Run) => number) => runs.reduce((n, r) => n + f(r), 0) / (runs.length || 1)
/** Right more often, or as often with at least a fifth fewer tokens or steps, over a kind's tasks together, and right less often in none of them. */
export function verdict(kind: Kind, runs: Run[], tasks: string[], times: number): Verdict {
  const of = (way: Way, task?: string) => runs.filter((r) => r.kind === kind && r.way === way && (!task || r.task === task)), m = of("memory"), s = of("skill")
  const no = (why: string) => ({ kind, better: false, why }), yes = (why: string) => ({ kind, better: true, why })
  if (m.length < tasks.length * times || s.length < tasks.length * times) return no("not tried to the end")
  const worse = tasks.find((t) => right(of("skill", t)) < right(of("memory", t)))
  if (worse) return no(`right less often in ${worse}`)
  if (right(s) > right(m)) return yes(`right ${right(s)} times instead of ${right(m)}`)
  const less = (["tokens", "steps"] as const).find((what) => average(s, (r) => r[what]) <= 0.8 * average(m, (r) => r[what]))
  return less ? yes(`right as often, with ${Math.round(100 - (100 * average(s, (r) => r[less])) / average(m, (r) => r[less]))}% fewer ${less}`) : no("right as often, and not much cheaper")
}

export async function measure(o: Options): Promise<Measured> {
  const times = o.times ?? 5, runs: Run[] = [], saved: Measured["saved"] = []
  let me!: Person
  const trial = openTrial(o, () => [me]), { api, db, say, failed, tell } = trial
  // A file that it makes would hold what the checks look for in the answer.
  await trial.start({ tools: (own) => own.filter((t) => t.name !== "make_file"), ...(o.meaning ? { meaning: o.meaning } : {}) })
  me = trial.enter(o.owner)
  try {
    const web = await api(me, "GET", "/v1/web").then((w) => w.on === true, () => false), all = (o.tasks ?? every).filter((t) => web || !t.web), without = (o.tasks ?? every).filter((t) => !all.includes(t)).map((t) => t.id)
    if (without.length) tell(`Web search is off there, so these can't be tried: ${without.join(", ")}`)
    const bots = new Map<string, Record<Way, string>>()
    await trial.meant(me, () => true)
    trial.begin()
    await trial.each(all, (t) => t.id, async (t) => {
      const made = {} as Record<Way, string>, kept: Measured["saved"][number] = { task: t.id, said: "", calls: [], memories: [], skill: null }
      for (const way of ways) {
        const bot = made[way] = randomUUID()
        await api(me, "POST", "/v1/bots", { id: bot, name: "Fenir", model: o.model, notices: false })
        for (const text of alsoTold.slice(0, 20)) await api(me, "POST", `/v1/bots/${bot}/memory`, { id: randomUUID(), text })
        const { chat, last, text } = await say(me, bot, `${t.method} Please remember that. I don't need one now.`)
        if (way === "memory") Object.assign(kept, { said: text, calls: db(me).prepare("SELECT name, input, result, failed FROM parts WHERE message = ? AND call IS NOT NULL ORDER BY nr").all(last).map((r) => `${r.name} ${r.input}${r.failed ? `, refused: ${r.result}` : ""}`) })
        if (way === "memory") kept.memories = db(me).prepare("SELECT text FROM memories WHERE bot = ? AND chat = ? AND replaced_by IS NULL").all(bot, chat).map((r) => r.text as string)
        else {
          const { did } = await say(me, bot, "/learn how I want that done, as a skill", chat)
          for (const d of did) if (d.kind === "skill-card") await api(me, "POST", `/v1/skill-cards/${d.id}`, { answer: "done" })
          const s = db(me).prepare("SELECT s.id FROM skills s JOIN skill_bots b ON b.skill = s.id WHERE b.bot = ?").get(bot)
          if (!s) throw new Error("the bot saved no skill")
          kept.skill = (await api(me, "GET", `/v1/skills/${s.id}/file?path=SKILL.md`)).text
        }
      }
      saved.push(kept)
      bots.set(t.id, made)
    })
    tell(`${bots.size} of ${all.length} are told, ${trial.used().input + trial.used().output} tokens so far`)
    await trial.meant(me, () => !unmeant(db(me)))
    // Both ways of a time one after the other, so that a slow hour or an early end counts for both.
    const list = Array.from({ length: times }, (_, n) => all.filter((t) => bots.has(t.id)).map((t) => ({ t, n }))).flat()
    await trial.each(list, ({ t, n }) => `${t.id} ${n + 1}`, async ({ t, n }) => {
      const ask = t.asks[n % t.asks.length]!, both: Run[] = []
      for (const way of n % 2 ? ways.toReversed() : ways) {
        const bot = bots.get(t.id)![way], said = await say(me, bot, ask.say), used = db(me).prepare("SELECT count(*) AS steps, total(coalesce(input, estimate)) + total(output) AS tokens, CASE WHEN count(*) = count(cached) THEN total(input) - total(cached) END AS fresh FROM requests WHERE message = ?").get(said.last) as Pick<Run, "steps" | "tokens" | "fresh">
        const given = { text: said.text, seen: db(me).prepare("SELECT result FROM parts WHERE message = ?").all(said.last).map((r) => r.result ?? "").join("\n"), today: new Date().toISOString().slice(0, 10) }
        both.push({ task: t.id, kind: t.kind, way, ask: ask.say, answer: said.text, missed: Object.entries(ask.checks).filter(([, ok]) => !ok(given)).map(([name]) => name), opened: said.did.some((d) => d.kind === "skill"), looked: db(me).prepare("SELECT 1 FROM parts WHERE message = ? AND name = 'search_memory'").get(said.last) !== undefined, ...used, firstMs: said.firstMs })
        await trial.undone(me, bot, said)
      }
      runs.push(...both)
    })
    const kinds = [...new Set(all.map((t) => t.kind))]
    return { runs, verdicts: kinds.map((k) => verdict(k, runs, all.filter((t) => t.kind === k).map((t) => t.id), times)), saved, without, failed, tokens: trial.used(), stopped: trial.stopped }
  } finally { await trial.stop() }
}

export function report(m: Measured, who: string): string {
  const row = (task: string) => ways.map((way) => { const some = m.runs.filter((r) => r.task === task && r.way === way), fresh = some.every((r) => r.fresh !== null) ? Math.round(average(some, (r) => r.fresh!)).toLocaleString("en") : "?"; return `${right(some)} of ${some.length} | ${Math.round(average(some, (r) => r.tokens)).toLocaleString("en")} (${fresh} new) | ${average(some, (r) => r.steps).toFixed(1)} | ${(average(some, (r) => r.firstMs) / 1000).toFixed(1)} s` }).join(" | ")
  const quoted = (t: string) => t.split("\n").map((l) => `  > ${l}`).join("\n"), missed = m.runs.filter((r) => r.missed.length)
  return [
    `# A skill against memory alone\n\n${who}. ${spent(m.tokens)}${m.stopped ? " **It stopped early, since that was as much as it could use.**" : ""}${m.without.length ? ` Not tried, because web search is off: ${m.without.join(", ")}.` : ""}${m.failed.length ? ` Something went wrong in: ${m.failed.join(", ")}.` : ""}`,
    `Both bots were told how the person wants it and asked to remember that. They have what they kept of it, below, and that old chat to look in. One has it as a skill too. A skill is better if it is right more often, or as often with at least 20% fewer tokens or steps, over a kind's tasks together, and right less often in none.\n\n${m.verdicts.map((v) => `- **${v.kind}: ${v.better ? "the skill is better" : "no"}**, ${v.why}`).join("\n")}`,
    `| | Memory: right | Tokens | Steps | First word | Skill: right | Tokens | Steps | First word | Opened | Looked back, without and with |\n|${" --- |".repeat(11)}\n${[...new Set(m.runs.map((r) => r.task))].sort().map((t) => { const s = m.runs.filter((r) => r.task === t && r.way === "skill"); return `| ${t} | ${row(t)} | ${s.filter((r) => r.opened).length} of ${s.length} | ${m.runs.filter((r) => r.task === t && r.way === "memory" && r.looked).length}, ${s.filter((r) => r.looked).length} |` }).join("\n")}`,
    `## What the bots saved\n\n${m.saved.map((s) => `- **${s.task}**\n${quoted(`${s.memories.map((x) => `- ${x}`).join("\n") || "Remembered nothing."}\n\nIt said: ${s.said}\n${s.calls.map((c) => `- ${c}`).join("\n")}\n\n${s.skill ?? "No skill."}`)}`).join("\n\n")}`,
    ...(missed.length ? [`## Every answer that wasn't right\n\n${missed.map((r) => `- **${r.task}**, ${r.way}${r.way === "skill" && !r.opened ? ", not opened" : ""}: ${r.missed.join(", ")}\n${quoted(`${r.ask}\n\n${r.answer}`)}`).join("\n\n")}`] : []),
  ].join("\n\n") + "\n"
}

if (import.meta.main) {
  const { values: v } = parseArgs({ options: { dir: { type: "string" }, account: { type: "string" }, model: { type: "string" }, out: { type: "string", default: "skills-against-memory" }, tasks: { type: "string" }, times: { type: "string", default: "5" }, most: { type: "string", default: "2000000" }, together: { type: "string", default: "4" } } })
  if (!v.dir || !v.account) throw new Error("Usage: skills-against-memory.ts --dir <data folder> --account <a part of its name> [--model <a part of its name>] [--tasks format.contacts,plan.trip] [--times <each way>] [--together <at once>] [--most <tokens>] [--out <file without its end>]")
  const only = v.tasks?.split(",")
  await onCopy(v.dir, v.account, v.model, async (dir, owner, model, name) => {
    const m = await measure({ dir, owner, model, most: Number(v.most), together: Number(v.together), times: Number(v.times), tell: console.log, tasks: every.filter((t) => !only || only.includes(t.id)) })
    fs.writeFileSync(`${v.out}.json`, JSON.stringify(m, null, 1))
    fs.writeFileSync(`${v.out}.md`, report(m, `${name}, ${new Date().toISOString().slice(0, 10)}`))
    console.log(`${v.out}.md`)
  })
}
