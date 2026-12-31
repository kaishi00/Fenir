// Whether the person asked, in their own words, for a task that was stopped to go on. A file, a page or a bot's
// own wish is never that. Where their words could mean the task and don't make it clear, they are asked.
import { letter, loose, not } from "./memory/quotes.ts"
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
/** A time of day, a day, or after some time. */
const at = new RegExp(`${word("(?:at|um|à|a las|às|alle|kl) \\d{1,2}|\\d{1,2}(?::\\d{2})?\\s?(?:am|pm|a\\.m|p\\.m|uhr|h|o'clock)|\\d{1,2}:\\d{2}|noon|midnight|(?:in|after|en|dans|em|tra|через) (?:\\d+|an?|one|two|half an|einer|una|une) \\p{L}+|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch")}|\\d+\\s?[点點时時시]|[一二三四五六七八九十]+[点點]|星期|[下这這]?[周週][一二三四五六日]|(?:小时|小時|分钟|分鐘|天)[后後]`, "u")
/** Takes back what was just said: "never mind", "leave it stopped". */
const back = new RegExp(`${word("cancel|never ?mind|scratch|hold off|hold on|wait|stop|(?:leave|keep) (?:it|that|this|them|taskthis)|(?:leave|keep|stay|stays) (?:it )?(?:stopped|paused)|abbrechen|lass es|doch nicht|déjalo|cancela|laisse|annule|deixa|lascia|отмена|оставь")}|算了|取消|等等|停|やめ|그만`, "u"), empty = new RegExp(word("actually|on second thought|or|rather|sorry|oh|hmm|it|that|this|do|stopped|paused|for|there|as|is|yet|doch"), "gu")
/** Their own words can be beside ones that they show the bot. */
const shown = /(`{3,}|~{3,})[\s\S]*?(?:\1|(?![\s\S]))|^\s*>.*$|^(?: {4}|\t).*$/gm

/** "names": it speaks of the task and says nothing of going on, in the languages known here. "refuses": it is to stay stopped. */
export type Says = "asks" | "maybe" | "names" | "refuses" | "no"
/** `code`: how a bot names it. */
export type Named = { title: string; code: string }

/** A title can hold anything that this reads as a sign, so it is one word here wherever it is whole. */
const self = "taskthis", another = "taskother"
function placed(text: string, it: Named, others: Named[]): string {
  const same = others.some((o) => loose(o.title) === loose(it.title)), all = [[it.code, self], [it.title, same ? "taskboth" : self], ...others.flatMap((o) => [[o.code, another], ...(same && loose(o.title) === loose(it.title) ? [] : [[o.title, another]])])] as [string, string][]
  return all.map(([name, as]) => [loose(name), as] as const).filter(([name]) => name).sort(([a], [b]) => b.length - a.length)
    .reduce((s, [name, as]) => s.replace(new RegExp(`(?<!${letter}(?=${letter}))${RegExp.escape(name)}(?!(?<=${letter})${letter})`, "gu"), ` ${as} `), text).replace(/\s+/g, " ")
}
/** How many of a title's words are in a text, and what else is in it. */
function shares(text: string, title: string): { part: number; else: string[] } {
  const words = wordsOf(loose(title)), said = wordsOf(text), like = (w: string, s: string) => s === w || (w.length > 4 && s.startsWith(w.slice(0, -2)) && s.length <= w.length + 2) || (!/[a-z]/i.test(w) && w.length > 1 && s.includes(w))
  const has = words.filter((w) => said.some((s) => like(w, s)))
  return { part: has.length < 2 ? 0 : has.length / words.length, else: said.filter((s) => !words.some((w) => like(w, s))) }
}
/** What one message says about this task. `others`: more tasks that it could mean. `before`: what the bot had said just before. */
export function asksToGoOn(message: string, it: Named, others: Named[] = [], before = ""): Says {
  const read = (text: string) => placed(loose(text), it, others)
  const own = read(message.replace(shown, " \n").replace(/\n/g, ". ")).replace(new RegExp(`(["«»]).*?\\1|(?<!${letter})'.*?'(?!${letter})`, "gu"), (q) => (goOn.test(q) ? " " : q))
  const plain = (text: string) => wordsOf(text.replace(goOn, " ").replace(polite, " ").replace(back, " ").replace(empty, " ").replace(not, " ").replaceAll(self, " "))
  /** Whether it means this task: by its name, or by most of it and nothing that isn't in it. "some": it could. */
  const means = (text: string): "it" | "some" | "other" | undefined => {
    if (text.includes("taskboth")) return "some"
    if (text.includes(self)) return "it"
    if (text.includes(another)) return "other"
    const mine = shares(text.replace(goOn, " ").replace(polite, " "), it.title)
    if (mine.part < 0.5) return undefined
    return (mine.part === 1 || !mine.else.length) && !others.some((o) => shares(text, o.title).part >= mine.part) ? "it" : "some"
  }
  const known = means(own), some = shares(own, it.title).part > 0 || wordsOf(loose(it.title)).some((w) => wordsOf(own).includes(w))
  let says: Says = known === "it" || known === "some" || some ? "names" : "no"
  for (const sentence of own.split(/(?<=[.!?;。！？；])/)) for (const part of sentence.split(/[,，、]| - /)) {
    const verb = goOn.exec(part), which = means(part), alone = !plain(part).length
    if (which !== "other" && alone && (not.test(part) || back.test(part)) && (says !== "no" || which || verb)) { says = "refuses"; continue }
    if (!verb) continue
    if (not.test(part)) { if (which === "it") says = "refuses"; continue }
    if (which === "other") continue
    if (which !== "it") { if (which || alone || some) says = "maybe"; continue }
    const first = part.slice(0, verb.index), lead = [self, ...wordsOf(loose(it.title))].reduce((s, w) => s.replaceAll(w, " "), first).replace(polite, " ")
    says = !/[\p{L}\p{N}]/u.test(lead) && !not.test(sentence) && !later.test(sentence) && !at.test(sentence) && (!/[?？]\s*$/.test(sentence) || asksYou.test(first)) ? "asks" : "maybe"
  }
  if (says === "asks" || says === "refuses" || known === "it" || not.test(own) || !own.trim()) return says
  // "Yes", or "yes, go on with it", to a question whether it should go on.
  const open = !wordsOf(own.replace(goOn, " ").replace(polite, " ").replace(agrees, " ")).length, asked = read(before).split(/(?<=[.!?。！？])/).findLast((s) => /[?？]\W*$/.test(s))
  if (!open || !(agrees.test(own.trim()) || says === "maybe") || later.test(own) || at.test(own) || /[?？]/.test(own)) return says
  const which = asked && means(asked)
  if (!which || which === "other") return says
  return goOn.test(asked) && which === "it" && !not.test(asked) && !back.test(asked) && !later.test(asked) && !at.test(asked) && !new RegExp(word("or|oder|o|ou|или"), "u").test(asked) ? "asks" : "maybe"
}
