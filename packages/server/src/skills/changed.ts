// A skill was edited, turned off, taken from a bot or deleted. What a chat has
// read of it goes with that: no request that follows holds the old text, nor what
// a model made of it where nobody sees it. What the person sees stays.
import { again, showAgain } from "../chats.ts"
import { dropSummaries } from "../memory/forget.ts"
import type { Db } from "../storage.ts"
import { isGone, type SkillRef } from "./shown.ts"

/** `gone`: it isn't available any more, or else it has another text now. `bots`: only for these. In the transaction that changes it. */
export function changedIn(db: Db, skill: string, { gone, bots }: { gone: boolean; bots?: string[] }): void {
  const only = bots ? JSON.stringify(bots) : null, inBots = "(?2 IS NULL OR c.bot IN (SELECT value FROM json_each(?2)))"
  const refs = db.prepare(`SELECT p.message, p.nr, p.skill, m.chat, m.created FROM parts p JOIN messages m ON m.id = p.message JOIN chats c ON c.id = m.chat WHERE p.skill IS NOT NULL AND (?1 IN (p.skill ->> 'open', p.skill ->> 'saved') OR EXISTS (SELECT 1 FROM json_each(p.skill, '$.found') WHERE value = ?1)) AND ${inBots}`).all({ 1: skill, 2: only }) as { message: string; nr: number; skill: string; chat: string; created: number }[]
  const picked = db.prepare(`SELECT s.message, m.chat, m.created FROM skill_picks s JOIN messages m ON m.id = s.message JOIN chats c ON c.id = m.chat WHERE s.skill = ?1 AND ${inBots}`).all({ 1: skill, 2: only }) as { message: string; chat: string; created: number }[]
  /** By chat, from when on it can have read it. */
  const first = new Map<string, number>(), since = (m: { chat: string; created: number }) => { first.set(m.chat, Math.min(m.created, first.get(m.chat) ?? Infinity)) }
  const write = db.prepare("UPDATE parts SET skill = ?, result = ? WHERE message = ? AND nr = ?"), result = db.prepare("SELECT result FROM parts WHERE message = ? AND nr = ?")
  for (const r of refs) {
    const ref = JSON.parse(r.skill) as SkillRef
    if (!("found" in ref)) since(r)
    if ("saved" in ref) {
      // The call has the text that it saved. Nothing of that is left to change later.
      db.prepare("UPDATE parts SET skill = NULL, input = ? WHERE message = ? AND nr = ?").run(JSON.stringify({ text: "[changed since]" }), r.message, r.nr)
      if (gone) db.prepare("UPDATE parts SET result = ? WHERE message = ? AND nr = ?").run(isGone, r.message, r.nr)
      continue
    }
    if (!gone) continue
    // For good, so that turning it on again puts nothing back into a chat.
    if ("open" in ref) write.run(null, isGone, r.message, r.nr)
    else write.run(JSON.stringify({ ...ref, found: ref.found.filter((x) => x !== skill) } satisfies SkillRef), result.get(r.message, r.nr)!.result!, r.message, r.nr)
  }
  for (const p of picked) {
    since(p)
    again(db, p.message, p.chat) // it names it
  }
  showAgain(db, skill, ...db.prepare("SELECT id FROM skill_saves WHERE skill = ?").all(skill).map((r) => r.id as string))
  if (gone) {
    db.prepare(`UPDATE skill_picks SET skill = NULL WHERE skill = ?1 AND message IN (SELECT m.id FROM messages m JOIN chats c ON c.id = m.chat WHERE ${inBots})`).run({ 1: skill, 2: only })
    db.prepare(`DELETE FROM skill_hints WHERE skill = ?1 AND message IN (SELECT m.id FROM messages m JOIN chats c ON c.id = m.chat WHERE ${inBots})`).run({ 1: skill, 2: only })
  }
  for (const [chat, created] of first) {
    // Without its hidden notes a provider can refuse a turn that asked for tools, so context.ts gives such steps as a text.
    db.prepare("UPDATE parts SET kept = NULL WHERE call IS NULL AND message IN (SELECT id FROM messages WHERE chat = ? AND created >= ?)").run(chat, created)
    db.prepare("UPDATE messages SET kept = NULL WHERE chat = ? AND created >= ? AND kept IS NOT NULL").run(chat, created)
    dropSummaries(db, chat, created)
    db.prepare("DELETE FROM shorter WHERE message IN (SELECT id FROM messages WHERE chat = ? AND created >= ?)").run(chat, created) // what a model kept of its older steps
    db.prepare("UPDATE chats SET skills = skills + 1 WHERE id = ?").run(chat)
  }
}
