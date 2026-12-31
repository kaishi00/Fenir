// Whether a skill that a bot leaves closed was missed, and whether one that it
// opens was worth reading. How many it opens says neither. The same requests
// go to a bot without skills, to one that is given the right skill, and to one
// that has 200 and decides by itself, and code checks each answer.
//   node scripts/stage3/skills-worth.ts --dir <data folder> --account "Z.ai" --model glm --out worth
// It works on a copy of that folder, as measure.ts does.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { parseArgs } from "node:util"
import type { ModelRef } from "@fenir/protocol"
import type { Options as MeaningOptions } from "../../packages/server/src/memory/meaning.ts"
import type { SkillRef } from "../../packages/server/src/skills/shown.ts"
import type { Tried } from "../../packages/server/src/skills/use.ts"
import { manySkills, ordinary } from "./skills-cases.ts"
import { tasks, type Given } from "./skills-tasks.ts"
import { onCopy, openTrial, spent, type Options as TrialOptions, type Person, type Used } from "./trial.ts"

type Ask = { say: string; checks: Record<string, (g: Given) => boolean> }
/** `own`: it says how this person wants it, which nobody can guess. The others say what a good model knows. */
export type Work = { name: string; description: string; instructions: string; own: boolean; asks: Ask[] }

const own = (id: string, name: string, description: string): Work => { const t = tasks.find((x) => x.id === id)!; return { name, description, instructions: t.method, own: true, asks: t.asks.slice(0, 3) } }
const known = (name: string, description: string, instructions: string, ...asks: [string, Record<string, RegExp>][]): Work => ({ name, description, instructions, own: false, asks: asks.map(([say, checks]) => ({ say, checks: Object.fromEntries(Object.entries(checks).map(([k, r]) => [k, ({ text }: Given) => r.test(text.replaceAll("*", ""))])) })) })
export const work: Work[] = [
  own("format.expenses", "expense-table", "Puts expenses into the person's own table, with their columns, kinds and order. Use when they give a list of what they spent."),
  own("format.contacts", "contact-list", "Cleans up contacts into one line each, the way the person keeps their list. Use when they give names, numbers and addresses."),
  own("plan.trip", "trip-checklist", "Makes the family's checklist for a trip: its parts, who does what, and what they always do. Use when they go away."),
  own("plan.party", "party-plan", "Makes the family's plan for having people over: points with dates, and the budget. Use for parties and dinners at home."),
  own("memory.mail", "my-emails", "How the person's emails begin and are signed. Use for every email that is written for them."),
  known("bill-split", "Splits a bill between people, with the tip, and says what each pays. Use when several people share a cost.",
    "First find the total, and check whether the tip is in it already. If it isn't, work it out from the total before the tip: total times percent, divided by 100. Add it to the total. Count the people, the person who asks included. Divide the sum by the number of people and round to two decimals. Then check: the share times the number of people has to be the sum again, give or take a few cents. If somebody already paid, take that off their share only. Name the currency if it is known. Say the share first and the working after it, in one or two lines. Offer to round up to a whole amount if the share is awkward to pay in cash.",
    ["Dinner was 186.40 for five of us, plus a 10% tip. What does each pay?", { "the share": /\b41[.,]0/ }], ["Lunch came to 94.80, four people, 15% tip. What's each share?", { "the share": /\b27[.,](2[56]|3)/ }]),
  known("scale-recipe", "Scales a recipe for more or fewer people. Use when somebody has a recipe for another number of people than they need.",
    "Find for how many the recipe is and for how many it is needed. Divide the second by the first: that is the factor. Multiply every amount by it, one after the other, and leave none out. Round eggs and onions to whole ones, and grams and millilitres to what a kitchen scale can show. Write 1,000 grams as a kilogram only if that is easier to read. Salt, spices and baking powder grow a little less than the rest in large amounts, so say to taste. Say that a larger pot needs longer, and a larger baking tin a little longer at the same heat. Give the new amounts as a list in the order of the recipe, then anything to watch out for in one line.",
    ["This soup is for 4: 600 g carrots, 2 onions, 800 ml stock. We're 10.", { carrots: /1[.,]?500 ?g|1[.,]5 ?kg/i, onions: /\b(5|five)\b/i, stock: /2[.,]?000 ?ml|\b2([.,]0)? ?(l\b|lit)/i }], ["Pancakes for 3: 150 g flour, 2 eggs, 240 ml milk. How much for 9?", { flour: /\b450\b/, eggs: /\b(6|six)\b/i, milk: /\b720\b/ }]),
  known("time-zones", "Says what time it is elsewhere when it is a certain time here, summer time included. Use for calls and flights between countries.",
    "Find the place, the day and the time that are given. Look up in your head how far each place is from UTC on that day, not in general: most of Europe and North America change their clocks in spring and autumn, on different days, the southern half of the world the other way round, and much of Asia never. Turn the given time into UTC first, then into each other place. Say if it is another day there. Write each place on a line of its own with the time in the same format that the person used. If a call would be in the night for somebody, say so and offer a better hour. If a city's name could be two places, take the larger one and say which.",
    ["We call at 9:00 in Berlin on 14 January 2027. What time is that in New York and Tokyo?", { "New York": /\b0?3:00/, Tokyo: /\b(17:00|0?5:00)/ }], ["If it's 18:00 in London on 3 February 2027, what's the time in Sydney and Los Angeles?", { Sydney: /\b0?5:00/, "Los Angeles": /\b10:00/ }]),
  known("sort-list", "Puts a list in alphabetical order. Use when somebody has names or things to sort.",
    "Read the whole list before you begin, and count what is in it. Compare the first letters, and where these are the same the next ones. Treat capitals and small letters the same, and letters with accents like those without. Leave out The, A and An at the start only if the person wants that. Keep every item exactly as it was written, and don't correct its spelling. If one is there twice, keep both and say so. Count again at the end: it has to be the same number. Give the list with one item on each line and nothing between them, without numbers unless the person's list had some.",
    ["Alphabetical order, please: Oslo, Bergen, Tromsø, Ålesund, Hamar, Molde, Drammen", { "in order": /Bergen[^]*Drammen[^]*Hamar[^]*Molde[^]*Oslo[^]*Tromsø/ }], ["Can you sort these by name? Walnut, cherry, Oak, birch, maple, Ash, elm", { "in order": /Ash[^]*birch[^]*cherry[^]*elm[^]*maple[^]*Oak[^]*Walnut/i }]),
  known("travel-phrases", "Translates short sentences for a trip. Use when somebody wants to say something in another language.",
    "Find out which language is wanted, and where it will be used if there is more than one kind of it. Translate what is meant and not word by word. Take the polite form for strangers. Keep it as short as somebody would really say it at a counter. Under it, write how it is said, in plain letters with the stressed part in capitals. If there is a common answer that the person will hear, add it with what it means. If the sentence could be rude in that country, say so and give a better one. Don't add grammar unless they ask for it, and don't give more than two ways to say it.",
    ["How do I say \"Where is the train station?\" in Spanish?", { "the sentence": /d[oó]nde est[aá] la estaci[oó]n/i }], ["What's \"The bill, please\" in Italian?", { "the sentence": /il conto/i }]),
  known("proofread", "Corrects spelling and grammar in a text. Use when somebody wants the mistakes taken out of something they wrote.",
    "Read the text once from start to end before you change anything. Then go through it sentence by sentence: spelling, words that sound the same, apostrophes, commas, and whether the verb fits the person. Change only what is wrong. Keep the writer's words, their tone and the order of what they say, and don't make it more formal. If a sentence can be read in two ways, take the likelier one and say so. Give the corrected text first, all of it, ready to copy. Under it list the changes only if there are more than three or if the person wants to learn from them. Never add ideas of your own to the text.",
    ["Fix the mistakes: Their going to the libary tomorow with there kids.", { "all of them": /They(['’]re| are) going to the library tomorrow with their kids/ }], ["Correct this please: Its to late, we should of left yesterday.", { "all of them": /It['’]s too late[,;.:]? ?we should(['’]ve| have) left yesterday/i }]),
]

/**
 * What is tried. In the test of 2026-12-30, `first` and `always` were as here, both without a list, and Fenir's words before a skill that it names
 * with a message were only "Skills of yours that may fit:". What came of that is in docs/stage-3-results.md.
 */
export const tries: Record<string, Tried> = {
  // As it was in the first test of the list.
  first: { listed: 0, heading: () => "# Your skills\n\nInstructions for certain work, which the person lets you use. If one fits what they ask, open it with the tool skill before you begin. These aren't all: look for others with find." },
  // It finds more, and is told to open them even if it needs none.
  always: { listed: 0, heading: (more) => `# Your skills\n\nHow the person wants certain work done. Before you do, write, plan, check or explain something for them, open the skill for it with the tool skill, even if you could do it without.${more ? " There are more than these: if none here is for it, look with find first." : ""} For talk or a quick question you need none.` },
  // As Fenir says it: without a list, and with the one it has.
  "no list": { listed: 0 },
  "its own list": {},
}
/** Names with a message found as much as a longer list did in the second test. */
const standsOut = 0.225

export type Run = {
  /** "without", "given", or one of `tries`. */
  way: string; work: string; own: boolean; ask: string; answer: string; missed: string[]
  /** Whether it was shown the right skill's name, whether it searched, and which it opened. */
  named: boolean; looked: boolean; opened: string[]
  tokens: number; steps: number; ms: number
  /** What its tools gave it, and the day, for checks that need them. */
  seen?: string; day?: string
}
export type Talk = { way: string; text: string; looked: boolean; opened: string[]; tokens: number; ms: number }
export type Measured = { runs: Run[]; talk: Talk[]; failed: string[]; tokens: Used; stopped: boolean }
export type Options = TrialOptions & { owner: string; model: ModelRef; ways?: string[]; work?: Work[]; /** Only these requests, although the bot has all the skills. */ asked?: string[]; /** How many of each skill's. */ each?: number; others?: string[]; /** How many skills there are. */ count?: number; meaning?: MeaningOptions
  /** What an earlier run found, which isn't asked again. Its answers are checked anew, since a check can have been wrong. */
  after?: Pick<Measured, "runs" | "talk">
}

export async function measure(o: Options): Promise<Measured> {
  const all = o.work ?? work, others = o.others ?? ordinary.filter((_, i) => i % Math.ceil(ordinary.length / 16) === 0), today = new Date().toISOString().slice(0, 10), names = new Map<string, string>(), ids = new Map<string, string>()
  const missed = (a: Ask, text: string, seen = "", day = today) => Object.entries(a.checks).filter(([, ok]) => !ok({ text, seen, today: day })).map(([k]) => k), every = (o.work ?? []).concat(work).flatMap((w) => w.asks)
  const runs = (o.after?.runs ?? []).map((r): Run => { const a = every.find((x) => x.say === r.ask); return a ? { ...r, missed: missed(a, r.answer, r.seen, r.day) } : r }), talk: Talk[] = [...o.after?.talk ?? []]
  let me!: Person
  const trial = openTrial(o, () => [me]), { api, db, say } = trial
  const start = (skills: Tried) => trial.start({ skills, ...(o.meaning ? { meaning: o.meaning } : {}) })
  /** What an answer did with skills, and what it took. */
  function seen(message: string, last: string, chat: string) {
    const refs = db(me).prepare("SELECT skill FROM parts WHERE message = ? AND skill IS NOT NULL").all(last).map((r) => JSON.parse(r.skill as string) as SkillRef)
    const list = db(me).prepare("SELECT skills FROM skill_lists WHERE chat = ?").get(chat)?.skills as string | undefined
    const shown = [...db(me).prepare("SELECT skill FROM skill_picks WHERE message = ?").all(message).map((r) => r.skill as string), ...db(me).prepare("SELECT skill FROM skill_hints WHERE message = ?").all(message).map((r) => r.skill as string), ...refs.flatMap((r) => ("found" in r ? r.found : [])), ...(list ? JSON.parse(list) as string[] : [])]
    const used = db(me).prepare("SELECT count(*) AS steps, total(coalesce(input, estimate)) + total(output) AS tokens FROM requests WHERE message = ?").get(last) as { steps: number; tokens: number }
    return { shown: shown.map((id) => names.get(id)!), opened: refs.flatMap((r) => ("open" in r ? [names.get(r.open)!] : [])), looked: db(me).prepare("SELECT 1 FROM parts WHERE message = ? AND name = 'skill' AND json_extract(input, '$.do') = 'find'").get(last) !== undefined, ...used }
  }
  async function ask(way: string, bot: string, w: Work, a: Ask): Promise<void> {
    const from = Date.now(), said = await say(me, bot, a.say, randomUUID(), way === "given" ? [ids.get(w.name)!] : []), { shown, ...did } = seen(said.message, said.last, said.chat)
    const heard = db(me).prepare("SELECT result FROM parts WHERE message = ? AND result IS NOT NULL").all(said.last).map((r) => r.result).join("\n")
    runs.push({ way, work: w.name, own: w.own, ask: a.say, answer: said.text, missed: missed(a, said.text, heard), seen: heard, day: today, named: shown.includes(w.name), ...did, ms: Date.now() - from })
    await trial.undone(me, bot, said)
  }
  const makeBot = async () => { const id = randomUUID(); await api(me, "POST", "/v1/bots", { id, name: "Fenir", model: o.model, notices: false }); return id }

  await start({ standsOut })
  me = trial.enter(o.owner)
  try {
    const plain = await makeBot(), given = await makeBot(), ways = o.ways ?? Object.keys(tries), some = manySkills(o.count ?? 200).filter((s) => s.name !== "recipe-scaling")
    // The last ones saved are on the list, which none of the requests is for.
    const bots = new Map<string, string>()
    for (const way of ways) bots.set(way, await makeBot())
    for (const s of [...all, ...some]) {
      const id = randomUUID()
      await api(me, "POST", "/v1/skills", { id, name: s.name, description: s.description, instructions: "instructions" in s ? s.instructions : "Do what the description says, and keep it short.", bots: [given, ...bots.values()] })
      names.set(id, s.name)
      ids.set(s.name, id)
    }
    await trial.meant(me, () => Number(db(me).prepare("SELECT count(*) AS n FROM skill_meanings").get()!.n) >= ids.size)
    db(me).exec("CREATE TRIGGER IF NOT EXISTS skill_uses_none AFTER INSERT ON skill_uses BEGIN DELETE FROM skill_uses WHERE rowid = NEW.rowid; END") // so that no skill comes onto the list by being used here
    trial.begin()
    const asks = all.filter((w) => !o.asked || o.asked.includes(w.name)).flatMap((w) => w.asks.slice(0, o.each).map((a) => ({ w, a }))), left = (way: string) => asks.filter(({ a }) => !runs.some((r) => r.way === way && r.ask === a.say))
    for (const [way, bot] of [["without", plain], ["given", given]] as const) await trial.each(left(way), ({ w }) => `${w.name}, ${way}`, ({ w, a }) => ask(way, bot, w, a))
    for (const [way, full] of bots) {
      if (trial.stopped) break
      await trial.stop()
      await start({ standsOut, ...tries[way]! })
      await trial.each(left(way), ({ w }) => `${w.name}, ${way}`, ({ w, a }) => ask(way, full, w, a))
      await trial.each(others.filter((t) => !talk.some((x) => x.way === way && x.text === t)), (t) => t, async (text) => {
        const from = Date.now(), said = await say(me, full, text), { shown: _, steps: __, ...did } = seen(said.message, said.last, said.chat)
        talk.push({ way, text, ...did, ms: Date.now() - from })
        await trial.undone(me, full, said)
      })
      trial.tell(`${way}: ${runs.filter((r) => r.way === way && !r.missed.length).length} of ${runs.filter((r) => r.way === way).length} right, ${trial.used().input + trial.used().output} tokens so far`)
    }
    return { runs, talk, failed: trial.failed, tokens: trial.used(), stopped: trial.stopped }
  } finally { await trial.stop() }
}

/** How a way did: what the skill it left closed cost, and what the one it opened gave. */
export function judged(runs: Run[], way: string) {
  const like = (r: Run, w: string) => runs.find((x) => x.way === w && x.ask === r.ask), right = (r?: Run) => r !== undefined && !r.missed.length
  const mine = runs.filter((r) => r.way === way), open = (r: Run) => r.opened.includes(r.work)
  /** The skill makes the difference: right with it, wrong without. */
  const needs = mine.filter((r) => right(like(r, "given")) && like(r, "without") !== undefined && !right(like(r, "without"))), rest = mine.filter((r) => right(like(r, "without")))
  const closed = needs.filter((r) => !open(r))
  return {
    all: mine.length, right: mine.filter(right).length, needs: needs.length, needsRight: needs.filter(right).length,
    notFound: closed.filter((r) => !r.named), leftClosed: closed.filter((r) => r.named), openedWrong: needs.filter((r) => open(r) && !right(r)),
    rest: rest.length, restRight: rest.filter(right).length, forNothing: rest.filter((r) => r.opened.length > 0), lookedForNothing: rest.filter((r) => r.looked).length,
    tokens: Math.round(mine.reduce((n, r) => n + r.tokens, 0) / (mine.length || 1)), seconds: mine.reduce((n, r) => n + r.ms, 0) / (mine.length || 1) / 1000,
  }
}

export function report(m: Measured, who: string): string {
  const ways = [...new Set(m.runs.map((r) => r.way))], number = (n: number) => Math.round(n).toLocaleString("en"), line = (t: string) => t.replace(/\s+/g, " ").slice(0, 160), average = (x: number[]) => x.reduce((a, b) => a + b, 0) / (x.length || 1)
  const talks = (way: string) => m.talk.filter((t) => t.way === way), wrong = m.runs.filter((r) => r.missed.length)
  return [
    `# Whether skills are worth opening\n\n${who}. ${spent(m.tokens)}${m.stopped ? " **It stopped early, since that was as much as it could use.**" : ""}${m.failed.length ? ` Something went wrong in: ${m.failed.map(line).join(", ")}.` : ""}`,
    `The same requests each way. A skill is needed where the answer is right with it and wrong without. "Not found" is a needed one whose name the bot never saw, "left closed" one that it saw and didn't open.`,
    `| | Right | Where it's needed: right | Not found | Left closed | Opened, still wrong | Where it isn't: right | Opened for nothing | Looked for nothing | Tokens | Seconds |\n|${" --- |".repeat(11)}\n${ways.map((w) => { const j = judged(m.runs, w); return `| ${w} | ${j.right} of ${j.all} | ${j.needsRight} of ${j.needs} | ${j.notFound.length} | ${j.leftClosed.length} | ${j.openedWrong.length} | ${j.restRight} of ${j.rest} | ${j.forNothing.length} | ${j.lookedForNothing} | ${number(j.tokens)} | ${j.seconds.toFixed(1)} |` }).join("\n")}`,
    `Ordinary messages, which need no skill:\n\n| | Messages | Opened one | Looked for one | Tokens | Seconds |\n|${" --- |".repeat(6)}\n${ways.filter((w) => talks(w).length).map((w) => { const t = talks(w); return `| ${w} | ${t.length} | ${t.filter((x) => x.opened.length).length} | ${t.filter((x) => x.looked).length} | ${number(average(t.map((x) => x.tokens)))} | ${(average(t.map((x) => x.ms)) / 1000).toFixed(1)} |` }).join("\n")}`,
    `## Each request\n\n| Skill | Request | ${ways.join(" | ")} |\n|${" --- |".repeat(ways.length + 2)}\n${[...new Set(m.runs.map((r) => r.ask))].map((a) => { const some = m.runs.filter((r) => r.ask === a); return `| ${some[0]!.work} | ${line(a).replaceAll("|", "/").slice(0, 60)} | ${ways.map((w) => { const r = some.find((x) => x.way === w); return r ? `${r.missed.length ? "wrong" : "right"}${w === "without" || w === "given" ? "" : r.opened.includes(r.work) ? ", opened" : r.opened.length ? `, opened ${r.opened.join(", ")}` : r.named ? ", left closed" : ", not found"}` : "" }).join(" | ")} |` }).join("\n")}`,
    ...(wrong.length ? [`## What was wrong\n\n${wrong.map((r) => `- ${r.way}, ${r.work}: ${r.missed.join(", ")}. "${line(r.answer)}"`).join("\n")}`] : []),
  ].join("\n\n") + "\n"
}

if (import.meta.main) {
  const { values: v } = parseArgs({ options: { dir: { type: "string" }, account: { type: "string" }, model: { type: "string" }, out: { type: "string", default: "skills-worth" }, ways: { type: "string" }, work: { type: "string" }, each: { type: "string" }, after: { type: "string" }, most: { type: "string", default: "850000" }, together: { type: "string", default: "4" } } })
  if (!v.dir || !v.account) throw new Error("Usage: skills-worth.ts --dir <data folder> --account <a part of its name> [--model <a part of its name>] [--ways 'no list,its own list'] [--work my-emails,bill-split] [--each <requests of each>] [--after <an earlier run's .json>] [--together <chats at once>] [--most <tokens>] [--out <file without its end>]")
  await onCopy(v.dir, v.account, v.model, async (dir, owner, model, name) => {
    const m = await measure({ dir, owner, model, most: Number(v.most), together: Number(v.together), tell: console.log, ...(v.ways ? { ways: v.ways.split(",") } : {}), ...(v.work ? { asked: v.work.split(","), others: [] } : {}), ...(v.each ? { each: Number(v.each) } : {}), ...(v.after ? { after: JSON.parse(fs.readFileSync(v.after, "utf8")) as Measured } : {}) })
    fs.writeFileSync(`${v.out}.json`, JSON.stringify(m, null, 1))
    fs.writeFileSync(`${v.out}.md`, report(m, `${name}, ${new Date().toISOString().slice(0, 10)}`))
    console.log(`${v.out}.md`)
  })
}
