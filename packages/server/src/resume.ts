// Whether the person asked, in their own words, for a task that was stopped to go on. A file, a page or a bot's
// own wish is never that. Where their words could mean the task and don't make it clear, they are asked.
import { copied, letter, loose, not } from "./memory/quotes.ts"
import { wordsOf } from "./memory/words.ts"

const word = (all: string) => `(?<!${letter})(?:${all})(?!${letter})`
/** "Go on", in the languages that people use most. Where this misses one, the person gets a button. */
const goOn = new RegExp(`${word("resume|continue|go on|carry on|keep going|keep working|pick up|restart|reopen|unpause|weiter|weitermachen|setze?|fortsetzen|fortfahren|ga door|ga verder|doorgaan|hervat|continúa|continúe|continua|sigue|siga|reanuda|retoma|reprends|reprenez|continuez|poursuis|poursuivez|retome|prossegue|riprendi|prosegui|kontynuuj|wznów|продолжи|продолжай|продолжите|возобнови|продовжуй|продовж|віднови|fortsätt|återuppta|fortsett|fortsæt|gjenoppta|genoptag|jatka|devam et|sürdür|lanjutkan|teruskan|tiếp tục|تابع|استمر|واصل|استأنف|जारी रखो|जारी रखें")}|继续|繼續|接着|接著|恢复|恢復|重启|重啟|(?:続けて|再開して)(?![たしるま]|い(?!ただけ(?!た|まし)))|계속해|재개해`, "u")
/** What can stand before that and changes nothing: "ok, can you please". */
const polite = new RegExp(`${word("please|ok|okay|yes|yeah|yep|sure|now|then|so|and|also|just|again|alright|great|thanks|hey|hi|(?:can|could|would|will) you|i want(?: you)? to|i(?:'d| would) like(?: you)? to|you (?:can|may|should)|let'?s|let|the|task|my|go ahead|bitte|ja|jetzt|dann|und|kannst du|könntest du|mach|macht|machen sie|mit|der|die|das|den|dem|aufgabe|alsjeblieft|graag|kun je|met|de|het|por favor|sí|ahora|puedes|con|la|el|tarea|s'il te plaît|s'il vous plaît|stp|oui|peux tu|peux-tu|avec|le|tâche|sim|agora|podes|você pode|com|a|o|tarefa|per favore|puoi|proszę|tak|пожалуйста|да|можешь|будь ласка|так|snälla|vær så snill|kan du|lütfen|tolong|làm ơn|hãy")}|请|請|好的?|现在|現在|可以|帮我|幫我|让|讓|把|将|將|你|吧|那|就|任务|任務|の|を|タスク|좀|을|를`, "gu")
/** Asked like a question, and still meant. */
const asksYou = new RegExp(`${word("(?:can|could|would|will) you|kannst du|könntest du|kun je|puedes|peux tu|peux-tu|podes|você pode|puoi|możesz|можешь|kan du")}|吗|嗎|可以|能`, "u")
/** Not now, or only if something else is so. */
const later = new RegExp(`${word("tomorrow|tonight|later|when|once|after|until|unless|if|before|next|morgen|später|wenn|sobald|nachdem|falls|mañana|luego|cuando|si|demain|quand|amanhã|depois|quando|se|domani|dopo|завтра|потом|когда|если")}|明天|以后|以後|之后|之後|如果|等|明日|あとで|後で|내일|나중`, "u")
const agrees = new RegExp(`^(?:${word("yes|yeah|yep|sure|ok|okay|please|do|do it|do that|go ahead|ja|gerne|sí|si|claro|oui|d'accord|sim|sì|va bene|tak|да|давай|так|jo|kyllä|evet|ya|iya|có|vâng|ừ|نعم|हाँ")}|好的?|可以|行|是的?|对|對|嗯|はい|うん|お願い(?:します)?|네|응|그래)`, "u")
/** Their own words can be beside ones that they show the bot. */
const shown = /```[\s\S]*?(?:```|(?![\s\S]))|^\s*>.*$/gm

type Says = "asks" | "maybe" | "no"
/** `code`: how a bot names it. */
export type Named = { title: string; code: string }

/** How much of a title is in a text: 0 to 1. One that is only of words that are everywhere has to be there as it is. */
function names(text: string, { title, code }: Named): number {
  if (copied(text, code) || copied(text, title)) return 1
  const words = wordsOf(loose(title)), has = words.filter((w) => new RegExp(word(w.length > 4 ? `${w.slice(0, -2)}${letter}{0,4}` : w), "u").test(text) || (!/[a-z]/i.test(w) && w.length > 1 && text.includes(w)))
  return has.length < Math.min(2, words.length) ? has.length / (words.length * 4 || 1) : has.length / words.length
}
/** What one message says about this task. `others`: more tasks that it could mean. `before`: what the bot had said just before. */
export function asksToGoOn(message: string, it: Named, others: Named[] = [], before = ""): Says {
  const all = loose(message.replace(shown, " \n").replace(/\n/g, ". ")), own = all.replace(/(["«»]).*?\1/g, (q) => (goOn.test(q) ? " " : q)), known = names(own, it)
  const only = (text: string) => names(text, it) >= 0.5 && !others.some((o) => names(text, o) >= names(text, it))
  let says: Says = known > 0 ? "maybe" : "no", refused = false
  for (const sentence of own.split(/(?<=[.!?;。！？；])/)) for (const part of sentence.split(/[,，、]| - /)) {
    const at = goOn.exec(part)
    if (!at) continue
    if (not.test(part)) { refused = true; continue }
    const first = part.slice(0, at.index), rest = wordsOf(part.replace(goOn, " ").replace(polite, " "))
    if (!rest.length) says = "maybe" // "go on with it"
    if (!only(part)) continue
    const lead = [loose(it.title), it.code, ...wordsOf(loose(it.title))].reduce((t, w) => t.replaceAll(w, " "), first).replace(polite, " ")
    if (!/[\p{L}\p{N}]/u.test(lead) && !not.test(sentence) && !later.test(sentence) && (!/[?？]\s*$/.test(sentence) || asksYou.test(first))) return "asks"
    says = "maybe"
  }
  if (refused) return "no"
  if (known > 0 || not.test(own) || !own.trim()) return says
  // "Yes", or "yes, go on with it", to a question that names it.
  const open = !wordsOf(own.replace(goOn, " ").replace(polite, " ").replace(agrees, " ")).length, asked = loose(before).split(/(?<=[.!?。！？])/).findLast((s) => /[?？]\W*$/.test(s))
  if (!open || !(agrees.test(own.trim()) || says === "maybe")) return says
  return asked && only(asked) && !later.test(own) && !/[?？]/.test(own) ? "asks" : "maybe"
}
