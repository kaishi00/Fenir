// "/learn" in a chat, alone or with what it is about: the bot looks back at what
// was done here and suggests what to keep of it. Only the message that asks for
// it pays for that. No other request says anything about learning.
import type { Db } from "../storage.ts"

/** Any app can send it, since it is a message as every other. */
export const learns = (text: string): boolean => /^\s*\/learn(?=\s|$)/i.test(text)
/** Whether the last thing that the person said in a chat asks for it. */
export const learnsNow = (db: Db, chat: string): boolean => learns((db.prepare("SELECT text FROM messages WHERE chat = ? AND sender = 'person' ORDER BY created DESC LIMIT 1").get(chat)?.text as string | undefined) ?? "")

/** `able`: whether the model has the tools for it. */
export const learnNote = (able: boolean): string => able ? `With /learn the person asks you to keep what is worth it from this chat. What they write after it says what it is about.
Look for what nobody could guess: what they corrected, and what worked in the end after other ways didn't. Look at what you have on it already, with search_memory and in your skills.
- A fact, a wish or a lesson of one line belongs in your memory.
- A procedure of several steps that worked here, or that they told you, and that will be needed again is a skill. Suggest one with save_skill, or a better version of the one you have for that work, which you open first. The person decides on a card.
- If neither is worth it, keep nothing and say so in one line. That is a good answer.`
  : "The person asks you with /learn to keep something from this chat, but you have no tools with this model. Tell them so in one line: they can pick another model and ask again, or write a skill themselves on the page Skills."
