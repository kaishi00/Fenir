// Whether the person asked, in their own words, for a task that was stopped to go on. A file, a page or a bot's
// own wish is never that. Where their words could mean the task and don't make it clear, they are asked.
import { letter, loose, not } from "./memory/quotes.ts"
import { wordsOf } from "./memory/words.ts"

const word = (all: string) => `(?<!${letter})(?:${all})(?!${letter})`
/** "Go on", in the languages that people use most. Where this misses one, the person gets a button. */
const goOn = new RegExp(`${word("resume|continue|go on|carry on|keep going|keep working|pick up|restart|reopen|unpause|weiter|weitermachen|setze?(?=.* fort(?!\\p{L}))|fortsetzen|fortfahren|ga door|ga verder|doorgaan|hervat|continúa|continúe|continua|sigue|siga|reanuda|retoma|reprends|reprenez|continuez|poursuis|poursuivez|retome|prossegue|riprendi|prosegui|kontynuuj|wznów|продолжи|продолжай|продолжите|возобнови|продовжуй|продовж|віднови|fortsätt|återuppta|fortsett|fortsæt|gjenoppta|genoptag|jatka|devam et|sürdür|lanjutkan|teruskan|tiếp tục|تابع|استمر|واصل|استأنف|जारी रखो|जारी रखें")}|继续|繼續|接着|接著|恢复|恢復|重启|重啟|(?:続けて|再開して)(?![たしるま]|い(?!ただけ(?!た|まし)))|계속해(?!서)|재개해`, "u")
/** What can stand before that and changes nothing: "ok, can you please". */
const polite = new RegExp(`${word("please|ok|okay|yes|yeah|yep|sure|now|then|so|and|also|just|again|alright|great|thanks|hey|hi|(?:can|could|would|will) you|i want(?: you)? to|i(?:'d| would) like(?: you)? to|you (?:can|may|should)|let'?s|let|the|task|my|go ahead|bitte|ja|jetzt|dann|und|kannst du|könntest du|mach|macht|machen sie|mit|der|die|das|den|dem|aufgabe|alsjeblieft|graag|kun je|met|de|het|por favor|sí|ahora|puedes|con|la|el|tarea|s'il te plaît|s'il vous plaît|stp|oui|peux tu|peux-tu|avec|le|tâche|sim|agora|podes|você pode|com|a|o|tarefa|per favore|puoi|proszę|tak|пожалуйста|да|можешь|будь ласка|так|snälla|vær så snill|kan du|lütfen|tolong|làm ơn|hãy")}|请|請|好的?|现在|現在|可以|帮我|幫我|让|讓|把|将|將|你|吧|那|就|任务|任務|の|を|タスク|좀|을|를`, "gu")
/** What only points at it: "that task from before". */
const points = new RegExp(`${word("before|previous|earlier|dies(?:e[rmns]?)?|damit|eben|vorhin|von|letzten?|vorigen?|es[aeo]|est[aeo]|aquell[ao]|de|antes|anterior|últim[ao]|cet|cette|ça|cela|celui|celle|là|avant|précédente?|dernière|dernier|ess[ae]|iss[oa]|nisso|nessa|última|quell[ao]|quel|quest[ao]|ciò|di|prima|precedente|ultima|attività|compito|die|dat|deze|dit|taak|daarmee|ermee|vorige|to|tę|tym|tamto|zadanie|zadaniem|poprzednie|эт[ауи]|эт(?:о|от|ой|им)|т[аоу]|тот|той|тем|над|с|задач[аиу]|задачей|задание|заданием|предыдущ\\p{L}+|ц[еяю]|цим|те|ту|завдання|завданням|задачу|den|det|denna|denne|dette|detta|uppgiften|oppgaven|opgaven|förra|forrige|se|sitä|tätä|tehtävää|bu|şu|o|bunu|şunu|onu|görev[ei]?|önceki|med|dengan|với|ile|itu|ini|tugas|tadi|yang|sebelumnya|đó|này|việc|nhiệm vụ|trước|المهمة|تلك|هذه|ذلك|السابقة|वह|उस|यह|इस|काम|कार्य|को|그|이|저|그거|그것|이거|이것|아까|방금|전에|하던|작업|작업을|주세요|주십시오|줘요?")}|刚才|剛才|刚刚|剛剛|之前|先前|上次|[那这這上]一?[个個]|它|做|的|さっき|先ほど|[こそあ][のれ]|前の|作業|ください|下さい`, "gu")
/** A task, called that. "It" can be anything that they talk about. */
const aTask = new RegExp(`${word("task|aufgabe|taak|tarea|tâche|tarefa|attività|compito|задач[аиу]|задачей|задание|заданием|завдання|завданням|zadanie|zadaniem|uppgiften|oppgaven|opgaven|tehtävää|görev[ei]?|tugas|nhiệm vụ|المهمة|कार्य|작업|작업을")}|任务|任務|タスク`, "u")
/** What an ask can begin with where the name comes before "go on". Without one, "X keeps going wrong" says how it is. */
const begins = new RegExp(`${word("mach|macht|machen sie|setze?|let|(?:can|could|would|will) you|i want|i(?:'d| would) like|kannst du|könntest du|kun je|kan du|puedes|puoi|podes|peux[ -]tu")}|请|請|让|讓|把|将|將|帮我|幫我|を|[을를]`, "u")
/** What can stand between "go on" and the name. */
const between = new RegExp(`${word("with|on|working|work|doing|from|stopped|paused|von|an|sur|sobre|su|над|с|со|з|із|på|dengan|với|ile|fort|pls|plz|today|immediately|right away|asap|sofort|heute|hoy|aujourd'hui")}|做|跑|处理|處理|执行|執行|运行|運行|完成|进行|進行|完|下去|的|一下|ください|下さい|ほしい|欲しい|주세요|주십시오|줘요?`, "gu")
/** What can follow the name where more is said about the same ask: "for May", "and tell me". Anything else could make it a sentence about the task. */
const goesOn = new RegExp(`^[^\\p{L}\\p{N}]*(?:$|${word("for|and|but|with|without|using|from|where|to|so|then|because|since|again|über|für|und|aber|mit|ohne|weil|para|y|pero|con|sin|pour|et|mais|avec|sans|e|ma|per|com|mas|en|maar|voor|для|и|но|с")}|并|並|然后|然後|还有|還有|但|[^\\p{L}\\p{N}]*[(:，。、；])`, "u")
/** Asked like a question, and still meant. */
const asksYou = new RegExp(`${word("(?:can|could|would|will) you|kannst du|könntest du|kun je|puedes|peux tu|peux-tu|podes|você pode|puoi|możesz|можешь|kan du")}|吗|嗎|可以|能`, "u")
/** Not now, or only if something else is so. */
const later = new RegExp(`${word("tomorrow|tonight|later|when|once|after|until|unless|if|before|next|morgen|soon|(?:this|every) (?:week|month)|weekend|mornings?|afternoon|evening|night|heute abend|abends?|nachmittags?|vormittags?|nachts?|früh|wochenende|später|wenn|sobald|nachdem|falls|mañana|tarde|noche|luego|cuando|si|soir|matin|après-midi|week-end|demain|quand|amanhã|noite|manhã|depois|quando|se|domani|stasera|stamattina|sera|mattina|pomeriggio|dopo|завтра|вечером|утром|ночью|днём|днем|потом|когда|если")}|明天|今晚|晚上|早上|早晨|上午|下午|中午|周末|週末|夕方|今夜|朝|오늘 밤|저녁|아침|오후|以后|以後|之后|之後|如果|等|明日|あとで|後で|내일|나중`, "u")
const agrees = new RegExp(`^(?:${word("yes|yeah|yep|sure|ok|okay|please|do|do it|do that|go ahead|ja|gerne|sí|si|claro|oui|d'accord|sim|sì|va bene|tak|да|давай|так|jo|kyllä|evet|ya|iya|có|vâng|ừ|نعم|हाँ")}|好的?|可以|行|是的?|对|對|嗯|はい|うん|お願い(?:します)?|네|응|그래)`, "u")
/** Other words for it, that only count in such a question. */
const starts = new RegExp(word("start|run|pick|get|bring|finish|starten|starte|lancer|relancer|avviare|iniciar|arrancar"), "u")
/** What else is in such a question. */
const asker = new RegExp(`${word("shall|should|do|you|want|me|to|i|may|soll|ich|darf|damit|möchtest|du|dass|quieres|que|lo|veux|je|dois|es|sie|ihn|kann|kan|zal|ik|nun|ermee|het|moet|them|up|back|going|running|wieder|erneut|nochmal|de nuevo|otra vez|à nouveau|like|can|right|away|here")}|要|我|想|吗|嗎|它|这个|這個`, "gu")
/** In a question, this offers something else. */
const either = new RegExp(`${word("or|oder|o|ou|или|або|albo|lub|eller|veya|atau")}|还是|還是|それとも|아니면`, "u")
/** A time of day, a day, or after some time. */
const at = new RegExp(`${word("(?:at|um|à|a las|às|alle|kl) \\d{1,2}|\\d{1,2}(?::\\d{2})?\\s?(?:am|pm|a\\.m|p\\.m|uhr|h|o'clock)|\\d{1,2}:\\d{2}|noon|midnight|(?:in|after|en|dans|em|tra|через) (?:\\d+|an?|one|two|half an|einer|una|une) \\p{L}+|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch")}|\\d+\\s?[点點时時시]|[一二三四五六七八九十]+[点點]|星期|[下这這]?[周週][一二三四五六日]|(?:小时|小時|分钟|分鐘|天)[后後]`, "u")
/** Takes back what was just said: "never mind", "leave it stopped". */
const back = new RegExp(`${word("cancel|never ?mind|scratch|hold off|hold on|wait|stop|(?:leave|keep) (?:it|that|this|them|taskthis)|(?:leave|keep|stay|stays) (?:it )?(?:stopped|paused)|abbrechen|lass es|doch nicht|déjalo|cancela|laisse|annule|deixa|lascia|отмена|оставь")}|算了|取消|等等|停|やめ|그만`, "u"), empty = new RegExp(word("actually|on second thought|or|rather|sorry|oh|hmm|it|that|this|do|stopped|paused|for|there|as|is|yet|doch|alone"), "gu")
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
const letters = /[\p{L}\p{N}]/u
/** What one message says about this task. `others`: more tasks that it could mean. `before`: what the bot had said just before. `only`: no other is stopped, so "that task" is enough (Eric, 2027-01-01). */
export function asksToGoOn(message: string, it: Named, others: Named[] = [], before = "", only = false): Says {
  const read = (text: string) => placed(loose(text), it, others)
  const own = read(message.replace(shown, " \n").replace(/\n/g, ". ")).replace(new RegExp(`(["«»]).*?\\1|(?<!${letter})'.*?'(?!${letter})`, "gu"), (q) => (goOn.test(q) ? " " : q))
  const plain = (text: string) => wordsOf(text.replace(goOn, " ").replace(points, " ").replace(polite, " ").replace(back, " ").replace(empty, " ").replace(not, " ").replaceAll(self, " "))
  /** Whether it means this task: by its name, or by most of it and nothing that isn't in it. "some": it could. */
  const means = (text: string): "it" | "some" | "other" | undefined => {
    if (text.includes("taskboth")) return "some"
    if (text.includes(self)) return "it"
    if (text.includes(another)) return "other"
    const mine = shares(text.replace(goOn, " ").replace(polite, " "), it.title)
    if (mine.part < 0.5) return undefined
    return (mine.part === 1 || !mine.else.length) && !others.some((o) => shares(text, o.title).part >= mine.part) ? "it" : "some"
  }
  // "Summarize this:", and below it a mail that says "please continue the task". Only the name of the task makes that theirs.
  const lines = message.replace(shown, " ").split("\n").map(read), first = lines.findIndex((l) => goOn.test(l) && aTask.test(l)), below = lines.slice(0, Math.max(0, first)).some((l) => plain(l).length > 0)
  const known = means(own), some = shares(own, it.title).part > 0 || wordsOf(loose(it.title)).some((w) => wordsOf(own).includes(w))
  let says: Says = known === "it" || known === "some" || some ? "names" : "no"
  for (const sentence of own.split(/(?<=[.!?;。！？；])/)) for (const part of sentence.split(/[,，、]| - /)) {
    const verb = goOn.exec(part), which = means(part), alone = !plain(part).length
    if (which !== "other" && alone && (not.test(part) || back.test(part))) { says = "refuses"; continue }
    if (!verb) continue
    // "Resume it and don't change the prices" is still an ask, though not a plain one.
    if (not.test(part)) { if (which === "it") says = !not.test(part.slice(0, verb.index)) && part.indexOf(self) > verb.index && goesOn.test(part.slice(part.indexOf(self) + self.length)) ? "maybe" : "refuses"; continue }
    if (which === "other") continue
    const now = !not.test(sentence) && !later.test(sentence.replace(/ from before(?! \p{L})/gu, " ")) && !at.test(sentence) && (!/[?？]\s*$/.test(sentence) || (asksYou.test(part.slice(0, verb.index)) && !either.test(sentence)))
    if (which !== "it") {
      const that = only && !below && !which && aTask.test(part) && !letters.test([goOn, points, polite, between, empty].reduce((s, r) => s.replace(r, " "), part))
      if (which || alone || some) says = that && now && means(read(before)) !== "other" ? "asks" : "maybe"
      continue
    }
    const first = part.slice(0, verb.index), lead = [self, ...wordsOf(loose(it.title))].reduce((s, w) => s.replaceAll(w, " "), first).replace(polite, " ")
    const at0 = part.indexOf(self), after = part.slice(verb.index + verb[0].length), bare = (s: string) => s.replace(polite, " ").replace(between, " ")
    // "Let it continue to fail" says how it goes on.
    const clear = at0 < 0 ? !shares(part.replace(goOn, " ").replace(polite, " ").replace(between, " "), it.title).else.length
      : at0 < verb.index ? (begins.test(first) || /^(?:weitermachen|fortsetzen)$/.test(verb[0])) && !after.includes("的") && !/^\s*to(?!\p{L})/u.test(after) && goesOn.test(bare(after)) : !letters.test(bare(after.slice(0, after.indexOf(self)))) && (goesOn.test(after.slice(after.indexOf(self) + self.length)) || goesOn.test(bare(after.slice(after.indexOf(self) + self.length))))
    says = clear && !letters.test(lead) && now ? "asks" : "maybe"
  }
  if (says === "asks" || says === "refuses" || known === "it" || not.test(own) || !own.trim()) return says
  // "Yes", or "yes, go on with it", to a question whether it should go on.
  const open = !wordsOf(own.replace(goOn, " ").replace(polite, " ").replace(agrees, " ")).length, asked = read(before).split(/(?<=[.!?。！？])/).findLast((s) => /[?？]\W*$/.test(s))
  if (!open || !(agrees.test(own.trim()) || says === "maybe") || later.test(own) || at.test(own) || /[?？]/.test(own)) return says
  if (!asked) return says
  const which = means(asked)
  // "It was stopped. Shall I go on with it?" doesn't say for certain what "it" is.
  // Only what comes after "go on" can make that something else, as in "go on with the audit". A button too many costs less than a yes that does nothing.
  const again = goOn.exec(asked) ?? starts.exec(asked), rest = again && (/^(?:weitermachen|fortsetzen|fortfahren|doorgaan)$/.test(again[0]) ? asked : asked.slice(again.index + again[0].length))
  if (!which && rest !== null && !letters.test(rest.replace(goOn, " ").replace(starts, " ").replace(polite, " ").replace(between, " ").replace(empty, " ").replace(asker, " ")) && means(read(before)) === "it") return "maybe"
  if (!which || which === "other") return says
  return goOn.test(asked) && which === "it" && !not.test(asked) && !back.test(asked) && !later.test(asked) && !at.test(asked) && !either.test(asked) ? "asks" : "maybe"
}
