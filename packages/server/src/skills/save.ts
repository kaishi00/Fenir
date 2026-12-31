// What a bot suggests to save when the person asks for it, with "/learn" or in their own words: always a
// card, and the person's tap on that does it. It can be taken back.
import { randomUUID } from "node:crypto"
import type { Did, Skill } from "@fenir/protocol"
import type { Tool } from "../answers.ts"
import { showAgain, type Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import type { Meaning } from "../memory/meaning.ts"
import { forgotIn, readable } from "../memory/readable.ts"
import { looksSecret } from "../memory/secrets.ts"
import { given } from "../memory/tools.ts"
import { NotFound, transaction, type Access, type Db } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { sameWork } from "./find.ts"
import { rewritten } from "./header.ts"
import { asksForSkill, learns } from "./learn.ts"
import { lineOf, onePart, type SkillRef } from "./shown.ts"
import { filesIn, filesOf, sameName, slug, textOf, type Row, type Skills } from "./store.ts"
import { writing, type SkillUse } from "./use.ts"

type Card = Extract<Did, { kind: "skill-card" }>
/** What a card would save. `was`: the version it was made from, for one that is there already. */
type Wanted = { name: string; description?: string; text?: string; was?: number }
type Save = { id: string; message: string; skill: string; made: number; version: number | null; wanted: string | null; answer: "done" | "declined" | null; undone: number }
const main = "SKILL.md"

const tool = {
  name: "save_skill", description: "Suggests a skill to the person, a new one or a better version of one that you have open. Only for a procedure of several steps that worked here or that the person told you.",
  input: { type: "object", properties: {
    name: { type: "string", description: "What the work is, such as testflight-release. Of the one that you have, to change it" },
    description: { type: "string", description: "One short sentence for when to use it, in words they would use, such as: Use when a new version of the app goes to TestFlight" },
    text: { type: "string", description: "All that you will know of it then: the steps as they worked, in order, with the names, places and commands of this person, and what went wrong before. As short as that allows, and only what they said or the work here showed. No general advice, such as how to search or write, nothing about this chat or when not to use it, nothing only true today, no secret" },
    different: { type: "string", description: "If you have one for much the same work: how this is other work" },
  }, required: ["name", "text"] },
}

/** Whether something that is being answered asks for it, or else what was answered last. Several can wait for one answer, and more can have come since that began. */
export const learnsNow = (db: Db, chat: string): boolean => {
  const asked = db.prepare(`WITH before AS (SELECT id, text, sender, wakes, created FROM messages WHERE chat = ?1 AND created < coalesce((SELECT created FROM messages WHERE chat = ?1 AND state = 'writing'), 9e15)),
    last AS (SELECT max(created) AS at FROM before WHERE sender = 'person' OR wakes = 1)
    SELECT id, text FROM before, last WHERE sender = 'person' AND created <= at AND created > coalesce((SELECT max(created) FROM before, last WHERE sender = 'model' AND created < at), -1)`).all({ 1: chat }) as { id: string; text: string }[], clean = readable(db)
  return asked.map((m) => clean(m.id, m.text)).some((t) => learns(t) || asksForSkill(t)) // as the request has it
}

/** Saves of a bot, by the ID that its answer shows. What a card holds goes once it is answered. */
export const savesOf = (db: Db, bot: string): Save[] => db.prepare("SELECT s.* FROM skill_saves s JOIN messages m ON m.id = s.message JOIN chats c ON c.id = m.chat WHERE c.bot = ?").all(bot) as Save[]

export function openSkillSaves(chats: Chats, skills: Skills, use: SkillUse, meaning?: Meaning) {
  const get = (db: Db, id: string) => db.prepare("SELECT * FROM skill_saves WHERE id = ?").get(id) as Save | undefined
  const nameOf = (db: Db, skill: string) => (db.prepare("SELECT name FROM skills WHERE id = ?").get(skill)?.name as string | undefined) ?? null
  chats.showsDid("skill", (a, skill) => ({ kind: "skill", skill, name: nameOf(chats.open(a), skill) }))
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
    if (!learnsNow(chats.open(a), chat)) throw new Refused("Not suggested: the person didn't ask for it.")
    const db = chats.open(a), { bot } = chats.get(a, chat), now = writing(db, chat), name = slug(given(input, "name") ?? ""), description = given(input, "description")?.replace(/\s+/g, " ").trim(), text = given(input, "text")
    if (!name) throw new Refused('Say in "name" what the work is, such as weekly-report.')
    const known = () => db.prepare("SELECT s.* FROM skills s JOIN skill_bots b ON b.skill = s.id WHERE b.bot = ?").all(bot) as Row[]
    const forgot = forgotIn(db, chat), vector = await meaning?.of(`${name.replaceAll("-", " ")}. ${description ?? ""}`.slice(0, 600), AbortSignal.any([signal, AbortSignal.timeout(2000)])).catch(() => undefined)
    signal.throwIfAborted()
    if (forgotIn(db, chat) !== forgot) throw new Refused("Not suggested: something was forgotten in the meantime.") // it may be about that
    const all = known(), there = all.find((r) => sameName(r.name, name)), vectors = new Map(use.meanings(db, bot).map((m) => [m.id, m.vector])), others = all.filter((r) => r !== there && !r.off).map((r) => ({ ...r, vector: vectors.get(r.id) }))
    if (text === undefined) throw new Refused('Say in "text" how the work is done.')
    if (looksSecret([name, description ?? "", text].join("\n"))) throw new Refused("Not suggested: that holds a password, key or number that must stay secret. Leave it out.")
    if (estimate(text) > onePart) throw new Refused("Not suggested: that is too long to be read at once. Keep only what you wouldn't know without it.")
    if (there?.off) throw new Refused("Not suggested: the person turned off your skill of this name. They can turn it on again on the Skills page.")
    if (there && !use.isOpen(db, chat, now.start, there.id)) throw new Refused("Not suggested: you have a skill of this name. Open it first, so that nothing in it is lost.")
    if (!there) {
      if (!description) throw new Refused('Not suggested: say in "description" what it does and when to use it.')
      const same = sameWork(others, `${name.replaceAll("-", " ")} ${description}`, vector)
      if (same && !given(input, "different")) throw new Refused(`Not suggested: you have one for much the same work. Open it, and suggest your changes under its name. If this is other work, say in "different" how.\n${lineOf(same)}`)
    }
    const w: Wanted = { name: there?.name ?? name, ...(description ? { description } : {}), text, ...(there ? { was: there.version } : {}) }, skill = there?.id ?? randomUUID(), id = randomUUID(), ref: SkillRef = { saved: skill }
    const files = filesFor(db, w, there)
    skills.look(a, files) // so that the card can be done
    if (there && files[0]!.data.equals(filesIn(db, there.id, there.version)[0]!.data)) return { text: "It says that already." }
    // One that nobody sees, since the answer was stopped before it showed it, doesn't count.
    if (savesOf(db, bot).some((s) => s.answer === null && s.wanted !== null && db.prepare("SELECT 1 FROM messages, json_each(did) WHERE messages.id = ? AND value ->> 'id' = ?").get(s.message, s.id) && isWanted(JSON.parse(s.wanted) as Wanted, w))) throw new Refused("The person has a card for this already and hasn't answered it yet.")
    db.prepare("INSERT INTO skill_saves (id, message, skill, made, wanted) VALUES (?, ?, ?, ?, ?)").run(id, now.id, skill, Number(!there), JSON.stringify(w))
    return { text: "Not saved yet: the person sees a card with it now, and it counts once they agree.", did: { kind: "skill-card", id }, skill: ref }
  }

  return {
    /** Only for an answer to someone who asks for it. */
    tool: { ...tool, work: "learning", there: (a, chat) => learnsNow(chats.open(a), chat), run: save } satisfies Tool as Tool,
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
