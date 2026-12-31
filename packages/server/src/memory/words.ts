// The words of a question that help to find something, and what to look for in
// the index. Nothing typed is ever read as search syntax: a word has only
// letters and digits, and goes there in quotes.

/** Common words by language. Only the list of the language a text is in is used, since "son" is one in French. If it could be in several, only what is common in all of them. */
const common = Object.values({
  en: "a about after again ago all almost already also always am an and any anyone anything are as at back be because been before being best better between both but by can cannot could day did do does doing don done down during each else enough ever every everyone everything few fine first for from get gets getting give go goes going good got great had has have having he hello help helps her here hers hey hi him his how i if in into is it its just know last let like ll look made make makes many may maybe me might mine more morning most much must my need never new next nice no none nor not nothing now of off ok okay on once one only or other our ours out over own please really right s same say she should since so some someone something soon still such sure t take tell than thank thanks that the their them then there these they thing things think this those though through time to today tomorrow tonight too two under until up us use ve very want wants was way we well were what when where which while who whom whose why will with without works would yes yesterday yet you your yours",
  de: "aber alle allem allen alles als also am an andere auch auf aus bei beim bin bis bist bitte da damit danke dann das dass dein deine dem den denn der des dich die dies diese diesem diesen dieser dieses dir doch dort du durch ein eine einem einen einer eines er es etwas euch für gab geht gibt gut guten habe haben hallo hast hat hatte hier hilfst hilft hilf ich ihm ihn ihnen ihr ihre im immer in ist ja jetzt kann kannst kein keine können könnte machen mal man mehr mein meine meinem meinen meiner mich mir mit möchte morgen muss nach nicht nichts noch nun nur oder ohne schon sehr sein seine sich sie sind so soll sollte über um und uns unser unsere unter viel vom von vor war waren warum was weil weißt welche welchem welchen welcher welches wenn wer werden wie wieder will wir wird wo wurde zu zum zur",
  fr: "à ai aider alors as au aussi autre aux avait avec avez avoir beaucoup bien bon bonjour ce cela ces cet cette chez comme comment dans de des dire dois donc du elle elles en encore es est et être eu fait faire faut il ils j je l la le les leur leurs lui m ma mais me même merci mes moi mon n ne nos notre nous on ont ou où par pas peu peut peux plus pour pourquoi qu quand que quel quelle quelles quels qui quoi s sa sans se ses si son sont sur t ta te tes toi ton tous tout toute très tu un une vos votre vous y",
  es: "a al algo ahora aquí así bien buenos buenas como cómo con cual cuál cuando cuándo de del desde donde dónde dos e el él ella ellos en entre era eres es esa ese eso esta está están estas este esto estos fue gracias ha haber hacer hacia han hasta hay he hola la las le les lo los más me mi mis mucho muy nada ni no nos nuestra nuestro o os otra otro para pero poco por porque puede puedes puedo que qué quien quién quiero se sea ser si sí sin sobre son soy su sus también te tener tengo ti tiene tienes todo todos tu tú tus un una uno unos y ya yo",
  it: "a ai al alla alle anche ancora bene c che chi ci ciao come con cosa così cui da dal dalla dei del della delle di do dove due e è ed era fa fare gli grazie ha hai hanno ho i il in io la le lei li lo loro lui ma me mi mia mie miei mio molto ne nel nella no noi non nostra nostro o ora per perché più poi posso prego può puoi qual quale quando quello questa questo qui sa se sei senza si sì solo sono sta su sua suo sul te ti tu tua tuo tutti tutto un una uno va voglio",
  pt: "a ao aos aqui as até bem boa bom com como da das de dela dele do dos e é ela ele eles em entre era essa esse esta está este eu faz fazer foi há isso isto já lhe mais mas me meu meus minha minhas muito na não nas nem no nos nós nossa nosso o obrigada obrigado olá onde os ou para pela pelo pode posso por porque porquê qual quando que quem quero se sem ser seu seus só sou sua também te tem tenho ter teu toda todo tu tua tudo um uma você",
  nl: "aan al alles als ben bij dag dan dank dat de deze die dit doe doen door dus een en er ga gaat geen goed had haar heb hebben heeft hem het hier hij hoe hoi ik in is ja jaar je jij jou jouw kan kun kunnen maar me meer met mij mijn moet na naar niet niets nog nu of om omdat ons ook op over te toch tot u uit uw van veel voor waar waarom wanneer want waren was wat we wel welke werd wie wij wil worden wordt ze zelf zich zijn zo zonder zou",
  ja: "から まで より など って とか だけ この その あの どの です だっ たい ので のに けど でも なら たち さん ちゃん くん ある いる する なる れる られる ない です ます でし まし どう 私 僕 俺 何 誰 今日 今 これ それ あれ どこ いつ",
  zh: "的 了 是 我 你 他 她 它 们 我们 你们 他们 在 有 和 就 不 也 都 说 要 去 会 能 吗 呢 吧 很 好 这 那 什么 谁 哪 哪里 怎么 可以 对 把 被 给 谢谢 今天",
}).map((words) => new Set(words.split(" ")))

const mostText = 4000, mostWords = 32
/** Written without spaces between the words, so one is only found by looking inside the text. */
export const joined = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const between = new Intl.Segmenter("und", { granularity: "word" })

/** Every word, number and sign of money of a text in its order, the common ones too. "$1,000.50" is "$" and "1,000.50". */
export const piecesOf = (text: string): string[] => (text.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").match(/\p{N}+(?:[.,:/]\p{N}+)*|[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*|\p{Sc}|%/gu) ?? []).flatMap((x) => (joined.test(x) ? Array.from(between.segment(x), (s) => s.segment) : [x]))

/** Of a long text the beginning and the end, where a question usually is. */
export function wordsOf(text: string): string[] {
  const some = text.length <= mostText ? text : `${text.slice(0, mostText / 2)} ${text.slice(-mostText / 2)}`
  const all = new Set((some.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).flatMap((run) => (joined.test(run) ? Array.from(between.segment(run), (s) => s.segment) : [run])))
  const hits = common.map((words) => all.values().filter((w) => words.has(w)).toArray().length), most = Math.max(...hits)
  const drop = common.filter((_, i) => most && hits[i] === most)
  const left = [...all].filter((w) => !(drop.length && drop.every((words) => words.has(w))) && !/^\p{Script=Hiragana}$|^\p{M}+$/u.test(w))
  return left.length <= mostWords ? left : [...left.slice(0, mostWords / 2), ...left.slice(-mostWords / 2)]
}

/** The ways to look for one word, the closest first. Each next one is only for when nothing has the word in the way before. */
export type Look = { match: string } | { inside: string[] }
/** Patterns for LIKE, which knows capitals only of the letters from a to z. */
const within = (word: string): string[] => [...new Set([word, ...(/[^\x00-\x7f]/.test(word) ? [word.toUpperCase(), word.replace(/^[^\x00-\x7f]/u, (l) => l.toUpperCase())] : [])])].map((w) => `%${w}%`)
export function looksFor(word: string): Look[] {
  if (joined.test(word)) return [{ inside: within(word) }]
  const letters = [...word]
  return [
    { match: `"${word}"` }, // the index knows the forms of English words, and leaves out accents
    // "allergy" is in no text that says "allergic", and "Kuchen" is a part of "Schokoladenkuchen".
    ...(letters.length > 5 ? [{ match: `"${letters.slice(0, -1).join("")}"*` }] : []),
    ...(letters.length > 4 ? [{ inside: within(word) }] : []),
  ]
}
