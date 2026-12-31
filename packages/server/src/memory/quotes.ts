// Whether somebody wrote what a model says they did.
import { wordsOf } from "./words.ts"

/** A model copies words with other quotes, capitals and spaces. */
export const loose = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[‘’‚′]/g, "'").replace(/[“”„«»″]/g, '"').replace(/\s+/g, " ").trim()
/** `words` have to say something: "it" is in nearly every text. */
export const quoted = (text: string, words: string): boolean => wordsOf(words).length > 0 && loose(text).includes(loose(words))
/** In writing with spaces between words, words don't begin or end inside of one. */
export const letter = "(?![\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}])[\\p{L}\\p{M}\\p{N}]"
const within = new RegExp(`${letter}$`, "u"), begins = new RegExp(`^${letter}`, "u")
/** The same, but only as whole words: "I like tea" isn't in "I like teams". For words that aren't saved yet. */
export const quotedWhole = (text: string, words: string): boolean => quoted(text, words) && copied(text, words)
/** The same for words that needn't say anything by themselves, such as "yes, please" to a question. */
export function copied(text: string, words: string): boolean {
  if (!/[\p{L}\p{N}]/u.test(words)) return false
  const all = loose(text), it = loose(words), first = begins.test(it), last = within.test(it)
  for (let at = all.indexOf(it); at >= 0; at = all.indexOf(it, at + 1)) if (!(first && within.test(all.slice(Math.max(0, at - 2), at))) && !(last && begins.test(all.slice(at + it.length, at + it.length + 2)))) return true
  return false
}

/**
 * Whether words of the person ask to remember or to forget something, in the languages that people use most. "Do you
 * remember" asks for something else.
 */
const wish = new RegExp(`(?<!${letter})(remember(?!s|ed|ing)|memori[sz]e|keep in mind|merk[e]? (dir|es|das|euch)|behalte|onthoud|recuerda|recuérda|acuérdate|memoriza|souviens|retiens|mémorise|lembre|lembra|ricorda|ricordati|zapamiętaj|запомни|запомните|запам.ятай|kom ihåg|husk at|muista|hatırla|aklında tut|ingatlah|ingat bahwa|nhớ|تذكر|याद रख|记住|記住|记下|記下|覚えて|기억해)`, "u")
/** Said to the bot: "delete it" and not "I deleted it". Where this misses a request, the person gets a card. The other way round, something would be gone by mistake. */
const goes = new RegExp(`(?<!${letter})(?:forget|delete|remove|erase|vergiss|vergesst|vergessen sie|lösch|lösche|löschen sie|vergeet|verwijder|wis|olvida|olvídalo|borra|bórralo|elimina|oublie|oubliez|efface|effacez|supprime|supprimez|esquece|esqueça|apaga|apague|dimentica|scorda|cancella|zapomnij|usuń|забудь|забудьте|удали|удалите|видали|glöm|ta bort|glem|slett|slet|unohda|poista|unut|sil|lupakan|hapus|quên|xóa|انس|احذف|भूल जा|भूल जाओ|हटा दो|忘掉|忘了|忘记|忘記|删掉|删除|刪掉|刪除|(?:忘れ|削除し|消し)て(?![たしるま]|い(?!ただけ(?!た|まし)))|잊어 ?줘|삭제해 ?줘|지워 ?줘)(?!${letter})`, "u")
/** What turns it around, anywhere in the same sentence. */
const not = new RegExp(`n't(?!${letter})|(?<!${letter})(?:not|dont|never|no|nothing|without|nicht|nichts|kein|keine|nie|niemals|niet|nooit|geen|nunca|jamás|ne|pas|jamais|não|non|mai|не|ні|никогда|inte|aldrig|ikke|aldri|älä|değil|jangan|đừng|không|لا|मत|नहीं)(?!${letter})|(?<!${letter})n'|[不别別勿]|没有|沒有|ないで|지 ?마`, "u")
/** Whether something is said not to be so. */
export const denies = (text: string): boolean => not.test(loose(text))
/** What somebody tells or asks about it: "I forget things", "did you delete it?". */
const own = new RegExp(`(?<!${letter})(?:i|ich|ik|yo|je|eu|io|jag|jeg|я|ja|tôi) (?:${letter}+ )?(?:forget|delete|remove|erase|lösche|vergeet|verwijder|wis|efface|oublie|glem|slet|quên|xóa)(?!${letter})|(?<!${letter})(?:do|did|does|have|has|had) (?:you|he|she|they|we|it) (?:${letter}+ )?(?:forget|delete|remove|erase)(?!${letter})|(?<![把将將帮幫给給替其])(?:我(?:们|們)?(?!.{0,2}[要想請请讓让叫])|[他她它](?:们|們)?).{0,3}[忘删刪]|^忘了`, "u")
/** Whether words of the person ask to forget something. To speak of it isn't that. */
export const asksToForget = (words: string): boolean => loose(words).split(/(?<=[.!?;。！？])/).some((x) => goes.test(x) && !not.test(x) && !own.test(x.trim()))
const whether = /(^|[^\p{L}])((do|did|does|don't|didn't|can't) (you|i|we) (still )?(even )?|(don't|dont|not|never|nicht|nichts|no|não|non|niet|jamais) (ever )?)(remember|memori[sz]e|merken?|recuerdes|lembre|ricordare|onthoud|retiens|mémorise|souviens)|(^|[^\p{L}])ne (le |la |les |te )?(retiens|mémorise|souviens)(?! qu(?:e(?!\p{L})|'))/u
const asksToRemember = (words: string): boolean => loose(words).split(/(?<=[.!?;,。！？，])/).some((x) => wish.test(x) && !whether.test(x))
/** These words with what stands before them in their part of the sentence: who copies "remember it" can have left out a "don't". */
function withStart(message: string, words: string): string {
  const all = loose(message), it = loose(words), at = all.lastIndexOf(it)
  return at < 0 ? it : /[^.!?;,。！？，]*$/.exec(all.slice(0, at))![0] + it
}
/** Words for how it is asked and where it stands, which say nothing about what to remember. */
const nothing = new Set("page pages site website article link file document pdf text read look open check tell remember person user http https www com org net html htm seite artikel datei lies lesen merke merken please bitte yes yeah ok okay sure ja sí oui sim página artículo archivo lee leer article fichier lis lire pagina articolo leggi".split(" "))
const aboutOf = (message: string, asks: RegExp): string[] => wordsOf(loose(message).replace(asks, " ")).filter((w) => !nothing.has(w))
export const alike = (a: string, b: string) => a === b || (Math.min(a.length, b.length) > 4 && a.slice(0, Math.max(4, Math.min(a.length, b.length) - 2)) === b.slice(0, Math.max(4, Math.min(a.length, b.length) - 2)))
const share = (about: string[], text: string) => wordsOf(loose(text)).some((f) => about.some((w) => alike(w, f)))
/** Whether a message and a text have a telling word in common. */
export const isAbout = (message: string, text: string): boolean => share(wordsOf(loose(message)).filter((w) => !nothing.has(w)), text)
const word = (all: string) => new RegExp(`(?<!${letter})(?:${all})(?!${letter})`, "u")
/** What asks for a time, and what asks for something else as well. No word that is one of another language too, such as "i" and "was". */
const time = new RegExp(`${word("when|what (?:day|time|date)|dates?|wann|datum|termin|wanneer|cuándo|cuando|fecha|quand|quando|l?a data|data d[aeio]l?|kiedy|когда|дата|коли|när|når|hvornår|milloin|ne zaman|tarih|kapan|tanggal|khi nào|متى").source}|什么时候|什麼時候|何时|何時|几点|幾點|哪天|日期|いつ|日にち|언제|날짜`, "u")
const more = new RegExp(`${word("and|where|who|how|why|what(?! (?:day|time|date))|which|und|wo|wer|wie|waar|dónde|quién|qué|cómo|et|où|qui|onde|dove|chi|gdzie|и|где|кто|och|og|ve|dan|và").source}|(?:fecha|cuándo) .*\\by\\b|data .*\\be\\b|(?:datum|wanneer) .*\\ben\\b|和|跟|哪里|哪裡|どこ|어디`, "u")
/** A question for a time that a bare "remember it" is about. */
const whenIs = new RegExp(`(?:^|[.!?。！？] ?)(?:when(?:'s| is| are| does| do| will)|what (?:day|time|date)|wann|cuándo|quand|quando|когда)(?!${letter})`, "u")
/** Whether a message asks to remember when something is, and nothing else of it. Then a page can't have more kept with the same words. */
function asksWhen(message: string): boolean {
  const all = loose(message), at = wish.exec(all)
  if (!at) return false
  const rest = all.slice(at.index + at[0].length).split(/[.!?。！？]/)[0]!
  return aboutOf(rest, wish).length ? time.test(rest) && !more.test(rest) : whenIs.test(all) && !more.test(all.slice(0, at.index).replace(/[^?？]*$/, ""))
}
const days = [...new Set(["en", "de", "nl", "es", "fr", "pt", "it", "pl", "ru", "uk", "sv", "nb", "da", "fi", "tr", "id", "vi", "ar", "hi", "zh", "ja", "ko"].flatMap((l) => Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, i, i + 1))).flatMap((d) => [{ month: "long" }, { weekday: "long" }, { month: "long", day: "numeric" }].map((o) => loose(new Intl.DateTimeFormat(l, { ...(o as Intl.DateTimeFormatOptions), timeZone: "UTC" }).formatToParts(d).find((p) => p.type === "month" || p.type === "weekday")!.value)))))].filter((x) => !/^(may|march|\d+)$/.test(x))
/** Whether a text says a time: a number, a day, a month or a part of the day or year. */
const says = new RegExp(`\\p{N}|[月日号點点時时周週]|${word(`${days.join("|")}|(?:in|of|early|late|mid|next|this|every|each) (?:may|march)|today|tonight|tomorrow|week|weeks|weekend|weekends|month|monthly|year|yearly|daily|weekly|noon|midnight|morning|afternoon|evening|night|spring|summer|autumn|fall|winter|easter|christmas|new year'?s?|heute|morgen|woche|wochenende|mittag|mitternacht|abend|frühling|sommer|herbst|ostern|weihnachten|hoy|mañana|semana|mediodía|noche|primavera|verano|otoño|invierno|demain|semaine|midi|minuit|soir|printemps|été|automne|hiver`).source}`, "u")
const tellsWhen = (fact: string): boolean => says.test(loose(fact))
/**
 * Whether these words of a message ask to remember this fact: "remember when the festival is" does for the day of the festival,
 * and not for what has no word in common with that, or says no time. What it is about can also stand in the rest of the message.
 * "Festival fans want offers every week" passes too, and more than one such line. Its source shows, with Correct and Undo.
 * Eric chose that over one fact for each request, which would get in the way of "remember the important dates" (2026-12-31).
 */
export function asksFor(message: string, words: string, fact: string): boolean {
  return asksToRemember(withStart(message, words)) && share(aboutOf(message, wish), fact) && (!asksWhen(message) || tellsWhen(fact))
}
/** Whether a message asks to remember or to forget without a word for what: "read this page and remember it". Only the person can tell what they mean. */
export function leavesOpen(message: string, what: "remember" | "forget"): boolean {
  const asks = what === "forget" ? goes : wish
  return (what === "forget" ? asksToForget(message) : asksToRemember(message)) && !aboutOf(message, asks).length
}
