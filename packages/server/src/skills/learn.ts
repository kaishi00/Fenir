// "/learn" in a chat, alone or with what it is about: the bot looks back at what
// was done here and suggests what to keep of it. Only the message that asks for
// it pays for that. No other request says anything about learning. Asking in
// one's own words to save or change a skill counts too.

/** Any app can send it, since it is a message as every other. */
export const learns = (text: string): boolean => /^\s*\/learn(?=\s|$)/i.test(text)
// One that only looks like it costs that one request a note and a tool, and the person still decides on a card. So these may take in too much.
const inEnglish = /\b(?:sav(?:e|ing)|keep|stor(?:e|ing)|turn|mak(?:e|ing)|creat(?:e|ing)|writ(?:e|ing)|add|updat(?:e|ing)|chang(?:e|ing)|improve|fix)\b[^.?!\n]{0,80}\b(?:skill|workflow)\b/i
const inChinese = /(?:存|記|记|做|写|寫|变|變|建|加|更新|改)[^。？！\n]{0,30}(?:技能|工作流)|(?:技能|工作流|流程)[^。？！\n]{0,10}(?:存|記|记)|(?:存|記|记)[^。？！\n]{0,10}流程/
/** Whether someone asks in their own words, English or Chinese, for something to be saved as a skill, or for one to be changed. In a long text only its beginning and end count, since the rest is likely pasted. */
export const asksForSkill = (text: string): boolean => (text.length > 600 ? [text.slice(0, 300), text.slice(-300)] : [text]).some((t) => inEnglish.test(t) || inChinese.test(t))

/** What goes with a message in which the person asked in their own words. */
export const skillNote = (able: boolean): string => able ? `If the person asks you here to save something as a skill, or to change one, suggest it with save_skill. They decide on a card. To change one, or if you have one for that work already, open it first. Put in only what they said or what worked in the end, with what they corrected. If they mean something else, leave this aside.`
  : "If the person asks you here to save something as a skill, tell them in one line that you can't with this model: they can pick another one and ask again, or write it themselves on the page Skills."
/** `able`: whether the model has the tools for it. */
export const learnNote = (able: boolean): string => able ? `With /learn the person asks you to keep what is worth it from this chat. What they write after it says what it is about.
Look for what nobody could guess: what they corrected, and what worked in the end after other ways didn't. Look at what you have on it already, with search_memory and in your skills.
- A fact, a wish or a lesson of one line belongs in your memory.
- A procedure of several steps that worked here, or that they told you, and that will be needed again is a skill. Suggest one with save_skill, or a better version of the one you have for that work, which you open first. The person decides on a card.
- If neither is worth it, keep nothing and say so in one line. That is a good answer.`
  : "The person asks you with /learn to keep something from this chat, but you have no tools with this model. Tell them so in one line: they can pick another model and ask again, or write a skill themselves on the page Skills."
