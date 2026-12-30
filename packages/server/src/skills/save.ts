// A bot saves how something is done, because the person asked for it in this
// chat. What it may not do by itself becomes a card, and the person's tap on
// that does it. Either can be taken back.
import { randomUUID } from "node:crypto"
import type { Did, Skill } from "@fenir/protocol"
import type { Tool } from "../answers.ts"
import { showAgain, type Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import type { Meaning } from "../memory/meaning.ts"
import { forgotIn } from "../memory/readable.ts"
import { looksSecret } from "../memory/secrets.ts"
import { given, saidIn } from "../memory/tools.ts"
import { markOf } from "../outside.ts"
import { NotFound, transaction, type Access, type Db } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { closest, sameWork } from "./find.ts"
import { rewritten } from "./header.ts"
import { lineOf, onePart, type SkillRef } from "./shown.ts"
import { filesIn, filesOf, sameName, slug, textOf, type Row, type Skills } from "./store.ts"
import { writing, type SkillUse } from "./use.ts"

type Card = Extract<Did, { kind: "skill-card" }>
/** What a card would save. `was`: the version it was made from, for one that is there already. */
type Wanted = { name: string; description?: string; text?: string; was?: number }
type Save = { id: string; message: string; skill: string; made: number; version: number | null; wanted: string | null; answer: "done" | "declined" | null; undone: number }
const main = "SKILL.md"

const rules = `Not saved yet. A good skill:
- name: what the work is, such as weekly-report.
- description: what it does and when to use it, in the person's words. You see no more of it until you open it.
- text: the steps in order, what the result has to have, and what went wrong before. Only what you wouldn't know without it, and as short as that allows. Nothing that is only true today, and nothing about the person that belongs in your memory.
- quote: the person's exact words in this chat that ask you to save it.`
const saveOnly = {
  name: "skill", description: "If the person asks you to: saves how some work is done, to open when it comes up again. Give only a name first, to get the rules.",
  input: { type: "object", properties: { do: { type: "string", enum: ["save"] }, name: { type: "string" }, description: { type: "string" }, text: { type: "string" }, quote: { type: "string" } }, required: ["do", "name"] },
}

/** Saves of a bot, by the ID that its answer shows. What a card holds goes once it is answered. */
export const savesOf = (db: Db, bot: string): Save[] => db.prepare("SELECT s.* FROM skill_saves s JOIN messages m ON m.id = s.message JOIN chats c ON c.id = m.chat WHERE c.bot = ?").all(bot) as Save[]

export function openSkillSaves(chats: Chats, skills: Skills, use: SkillUse, meaning?: Meaning) {
  const get = (db: Db, id: string) => db.prepare("SELECT * FROM skill_saves WHERE id = ?").get(id) as Save | undefined
  const nameOf = (db: Db, skill: string) => (db.prepare("SELECT name FROM skills WHERE id = ?").get(skill)?.name as string | undefined) ?? null
  chats.showsDid("skill", (a, id) => {
    const db = chats.open(a), s = get(db, id), skill = s?.skill ?? id
    return { kind: "skill", skill, name: nameOf(db, skill), what: s ? (s.made ? "made" : "changed") : "used", version: s?.version ?? null, undone: s?.undone === 1 }
  })
  const card = (db: Db, s: Save): Card => {
    const w = s.wanted === null ? undefined : JSON.parse(s.wanted) as Wanted
    return { kind: "skill-card", id: s.id, what: s.made ? "made" : "changed", skill: s.skill, name: w?.name ?? nameOf(db, s.skill), description: w?.description ?? null, text: w?.text ?? null, answer: s.answer ?? "open", version: s.version, undone: s.undone === 1 }
  }
  chats.showsDid("skill-card", (a, id) => { const db = chats.open(a), s = get(db, id); return s && card(db, s) })

  const filesFor = (db: Db, w: Wanted, r?: Pick<Row, "id" | "version">) => {
    if (!r) return filesOf(w.name, w.description!, w.text!)
    const now = filesIn(db, r.id, r.version).find((f) => f.path === main)!
    return [{ path: main, data: Buffer.from(rewritten(textOf(now.data)!, { description: w.description }, w.text!)) }]
  }
  /** Saves it, with what `also` says about that. */
  function put(a: Access, db: Db, bot: string, skill: string, w: Wanted, also: (saved: Skill) => void): Skill {
    const o = { by: "bot" as const, also }
    if (w.was === undefined) return skills.add(a, skill, filesFor(db, w), { ...o, origin: "bot", made: bot, bots: [bot] })
    return skills.update(a, skill, filesFor(db, w, { id: skill, version: w.was }), { ...o, was: w.was, only: true })
  }

  async function save(a: Access, chat: string, input: Record<string, unknown>, signal: AbortSignal): Promise<Awaited<ReturnType<Tool["run"]>>> {
    const db = chats.open(a), { bot } = chats.get(a, chat), now = writing(db, chat), name = slug(given(input, "name") ?? ""), description = given(input, "description")?.replace(/\s+/g, " ").trim(), text = given(input, "text"), quote = given(input, "quote")
    if (!name) throw new Refused('Say in "name" what the work is, such as weekly-report.')
    const known = () => db.prepare("SELECT s.* FROM skills s JOIN skill_bots b ON b.skill = s.id WHERE b.bot = ?").all(bot) as Row[]
    const forgot = forgotIn(db, chat), vector = await meaning?.of(`${name.replaceAll("-", " ")}. ${description ?? ""}`.slice(0, 600), AbortSignal.any([signal, AbortSignal.timeout(2000)])).catch(() => undefined)
    signal.throwIfAborted()
    if (forgotIn(db, chat) !== forgot) throw new Refused("Not saved: something was forgotten in the meantime.") // it may be about that
    const all = known(), there = all.find((r) => sameName(r.name, name)), vectors = new Map(use.meanings(db, bot).map((m) => [m.id, m.vector])), others = all.filter((r) => r !== there && !r.off).map((r) => ({ ...r, vector: vectors.get(r.id) }))
    if (text === undefined) {
      const near = closest(db, others, `${name.replaceAll("-", " ")} ${description ?? ""}`, vector).slice(0, 3)
      return { text: `${rules}${there ? `\nYou have one of this name. Open it and save it with your changes: ${lineOf(there).slice(2)}` : ""}${near.length ? `\nSkills of yours that are near. If one is for the same work, change that one:\n${near.map((s) => lineOf(s)).join("\n")}` : ""}` }
    }
    if (!saidIn(db, chat, quote)) throw new Refused('Not saved: "quote" has to be the person\'s exact words in this chat that ask you to save it.')
    if (looksSecret([name, description ?? "", text].join("\n"))) throw new Refused("Not saved: that holds a password, key or number that must stay secret. Leave it out.")
    if (estimate(text) > onePart) throw new Refused("Not saved: that is too long to be read at once. Keep only what you wouldn't know without it.")
    if (there?.off) throw new Refused("Not saved: the person turned off your skill of this name. They can turn it on again on the Skills page.")
    if (there && !use.isOpen(db, chat, now.start, there.id)) throw new Refused("Not saved: you have a skill of this name. Open it first, so that nothing in it is lost.")
    if (!there) {
      if (!description) throw new Refused('Not saved: say in "description" what it does and when to use it.')
      const same = sameWork(others, `${name.replaceAll("-", " ")} ${description}`, vector)
      if (same && !given(input, "different")) throw new Refused(`Not saved: you have one for much the same work. Open it, and save it under its name with your changes. If this is other work, say in "different" how.\n${lineOf(same)}`)
    }
    const w: Wanted = { name: there?.name ?? name, ...(description ? { description } : {}), text, ...(there ? { was: there.version } : {}) }, skill = there?.id ?? randomUUID(), id = randomUUID(), ref: SkillRef = { saved: skill }
    const add = (version: number | null, wanted: Wanted | null) => db.prepare("INSERT INTO skill_saves (id, message, skill, made, version, wanted) VALUES (?, ?, ?, ?, ?, ?)").run(id, now.id, skill, Number(!there), version, wanted && JSON.stringify(wanted))
    // Whoever wrote something from outside may want this. And what the person wrote or brought is theirs to change.
    if (markOf(db, now.id) > 0 || use.hasImported(db, chat, now.start) || (there && !(there.origin === "bot" && there.bot === bot))) {
      const files = filesFor(db, w, there)
      skills.look(a, files) // so that a card can be done
      if (there && files[0]!.data.equals(filesIn(db, there.id, there.version)[0]!.data)) return { text: "It says that already." }
      // One that nobody sees, since the answer was stopped before it showed it, doesn't count.
      if (savesOf(db, bot).some((s) => s.answer === null && s.wanted !== null && db.prepare("SELECT 1 FROM messages, json_each(did) WHERE messages.id = ? AND value ->> 'id' = ?").get(s.message, s.id) && isWanted(JSON.parse(s.wanted) as Wanted, w))) throw new Refused("The person has a card for this already and hasn't answered it yet.")
      add(null, w)
      return { text: "Not saved yet: the person sees a card with it now, and it counts once they agree.", did: { kind: "skill-card", id }, skill: ref }
    }
    let version = there?.version
    put(a, db, bot, skill, w, (saved) => { version = saved.version; add(version, null) })
    if (there && version === there.version) return { text: "It says that already." }
    return { text: `Saved as ${w.name}. The person sees that and can take it back.`, did: { kind: "skill", id }, skill: ref }
  }
  const run: Tool["run"] = (a, chat, input, signal) => (input.do === "save" ? save(a, chat, input, signal) : use.tool.run(a, chat, input, signal))

  return {
    /** The whole tool, or for a bot without skills one that only saves. */
    tools: [{ ...use.tool, run }, { ...saveOnly, there: (a, chat) => !use.tool.there!(a, chat), run }] satisfies Tool[] as Tool[],
    /** The person's answer to a card, which counts once: a second one gets the first. */
    answer(a: Access, id: string, answer: "done" | "declined"): Card {
      const db = chats.open(a), s = get(db, id)
      if (!s || (s.wanted === null && s.answer === null)) throw new NotFound()
      if (s.answer === null) {
        const w = JSON.parse(s.wanted!) as Wanted, end = (version: number | null, wanted: Wanted | null) => { db.prepare("UPDATE skill_saves SET answer = ?, version = ?, wanted = ? WHERE id = ?").run(answer, version, wanted && JSON.stringify(wanted), id); showAgain(db, id) }
        if (answer === "declined") transaction(db, () => end(null, { name: w.name }))
        else {
          const { bot } = db.prepare("SELECT c.bot FROM messages m JOIN chats c ON c.id = m.chat WHERE m.id = ?").get(s.message) as { bot: string }
          if (w.was !== undefined && nameOf(db, s.skill) === null) throw new Refused("This skill was deleted.")
          put(a, db, bot, s.skill, w, (saved) => end(saved.version, null))
          if (get(db, id)!.answer === null) transaction(db, () => end(null, null)) // the person has made it say that meanwhile, so there is nothing to take back
        }
        chats.saved(a.space)
      }
      return card(db, get(db, id)!)
    },
    /** Takes a save back, as long as it is the last thing that happened to the skill. Null: with it the skill is gone. */
    undo(a: Access, skill: string, version: number): Skill | null {
      const db = chats.open(a), s = db.prepare("SELECT * FROM skill_saves WHERE skill = ? AND version = ? ORDER BY undone").get(skill, version) as Save | undefined
      if (!s) throw new NotFound()
      const there = skills.list(a).find((x) => x.id === skill) ?? null
      if (s.undone || !there) return there
      if (there.version !== version) throw new Refused("This skill was changed after that, so this can't be taken back any more. Its page has the older versions.")
      const also = () => { db.prepare("UPDATE skill_saves SET undone = 1 WHERE id = ?").run(s.id); showAgain(db, s.id) }
      if (s.made) skills.remove(a, skill, also)
      else skills.takeBack(a, skill, version, also)
      chats.saved(a.space)
      return skills.list(a).find((x) => x.id === skill) ?? null
    },
  }
}
const isWanted = (x: Wanted, y: Wanted) => x.name === y.name && x.description === y.description && x.text === y.text && x.was === y.was
export type SkillSaves = ReturnType<typeof openSkillSaves>
