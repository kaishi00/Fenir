// Whether a memory in new words is the old one with only what the person said put
// in: "less than $60" is "less than $40" now, and the rest stands as it was. They
// needn't say again what doesn't change. And what somebody else wrote has no way in:
// what is new is copied from the person, and what isn't is there in the old order.
import { denies, loose } from "./quotes.ts"
import { piecesOf, wordsOf } from "./words.ts"

type Change = { gone: string[]; put: string[]; at: number }
const number = (w: string) => /^\p{N}/u.test(w), money = (w: string | undefined) => w !== undefined && /^\p{Sc}$/u.test(w)
const mostPieces = 400
/** What people call money, by its sign. */
const called: Record<string, RegExp> = { "$": /^(dollars?|bucks?|usd|cad|aud|dólares|доллар\p{L}*|美元|美金|ドル|달러)$/u, "€": /^(euros?|eur|евро|欧元|歐元|ユーロ|유로)$/u, "£": /^(pounds?|quid|gbp|pfund|libras|英镑|英鎊|ポンド|파운드)$/u, "¥": /^(yen|yuan|rmb|cny|jpy|元|块|塊|円|日元|人民币|人民幣)$/u, "₩": /^(won|krw|원)$/u }
/** The sign of the money that an amount in somebody's words is in. */
const signAt = (all: string[], i: number) => [all[i - 1], all[i + 1]].flatMap((w) => (w === undefined ? [] : money(w) ? [w] : Object.keys(called).filter((sign) => called[sign]!.test(w))))[0]
/** Words that say that something doesn't hold any more, and those that say what should happen to a memory instead. */
const over = /no longer|any ?more|(?:don't|doesn't|do not|does not) (?:have|need) to|needn't|need not|nicht mehr|kein\p{L}* .*mehr|niet meer|geen .*meer|ne .*plus|n'.*plus|ya no|non .*più|não .*mais|больше не|już nie|不再|不用|不需要|不必|もう|더 이상/u, keeps = /drop|remove|delete|forget|change|skip|lose|vergess|lösch|entfern|streich|oubli|supprim|enlev|olvid|quit|borr|删|刪|忘|去掉|消|지우/u
/** What stands beside a new amount without being about anything. */
const beside = new Set("must needs need instead changed changes change cost costs total less max maximum limit now please update".split(" "))

/** What is different between them, place by place. `at`: where that is in the new one. */
function changes(old: string[], now: string[]): Change[] {
  const same = Array.from({ length: old.length + 1 }, () => new Uint16Array(now.length + 1))
  for (let i = old.length - 1; i >= 0; i--) for (let j = now.length - 1; j >= 0; j--) same[i]![j] = old[i] === now[j] ? same[i + 1]![j + 1]! + 1 : Math.max(same[i + 1]![j]!, same[i]![j + 1]!)
  const all: Change[] = []
  let i = 0, j = 0, open: Change | undefined
  while (i < old.length || j < now.length) {
    if (i < old.length && j < now.length && old[i] === now[j]) { open = undefined; i++; j++; continue }
    if (!open) all.push(open = { gone: [], put: [], at: j })
    if (j >= now.length || (i < old.length && same[i + 1]![j]! >= same[i]![j + 1]!)) open.gone.push(old[i++]!)
    else open.put.push(now[j++]!)
  }
  return all
}

/** `said`: the person's sentences for the change, as `saidOf` gives them, and nothing else that they wrote. */
export function editsOnly(said: string, old: string, text: string): boolean {
  const from = piecesOf(old), now = piecesOf(text), theirs = piecesOf(said), all = from.length > mostPieces || now.length > mostPieces ? [] : changes(from, now)
  const telling = new Set(wordsOf(old))
  /** Where these stand in their words, one right after the other. */
  const places = (run: string[]) => theirs.flatMap((_, i) => (run.every((w, k) => theirs[i + k] === w) ? [i] : []))
  /** Whether they say of this that it isn't so any more. "Keep it indoors" names it too. */
  const ended = (w: string) => said.split(/[,;.!?，。；！？、]/).some((part) => over.test(loose(part)) && !keeps.test(loose(part)) && piecesOf(part).includes(w))
  // With another new number in their words, somebody else could have picked this one.
  if (theirs.some((w) => number(w) && !from.includes(w) && !now.includes(w))) return false
  return all.length > 0 && all.every(({ gone, put, at }) => {
    if (denies(gone.join(" "))) return false
    // A "not" belongs to what follows it, and an amount to its money.
    const run = denies(put.join(" ")) ? now.slice(at, at + put.length + 1) : put
    if (put.length && !places(run).some((i) => run.every((w, k) => { const sign = number(w) ? signAt(theirs, i + k) : undefined, here = signAt(now, at + k); return !sign || !here || sign === here }))) return false
    // A number takes the place of a number, and a word that of a word. Nothing else goes unless they end it.
    const lost = gone.filter((w) => number(w) || money(w) || telling.has(w)), count = (words: string[], is: boolean) => words.filter((w) => (number(w) || money(w)) === is).length
    if (!put.length) return lost.length > 0 && lost.every(ended)
    return [true, false].every((is) => count(lost, is) <= count(put, is)) || lost.every(ended)
  })
}

/**
 * The whole sentences that these words of a message are from, as far as they are about a memory: they name something of it,
 * or say nothing but an amount right after one that does. A number alone is about anything.
 */
export function saidOf(message: string, words: string, memory: string): string {
  const flat = (t: string) => ` ${piecesOf(t).join(" ")} `, it = flat(words), told = (t: string) => wordsOf(t).filter((w) => !number(w))
  const about = new Set(told(memory).flatMap((w) => [w, `${w}s`, w.replace(/s$/, "")]))
  let before = false
  return message.split(/(?<=[.!?](?=\s)|[。！？\n])/).filter((x) => {
    if (!piecesOf(x).length) return false
    const own = told(x).filter((w) => !beside.has(w) && !Object.values(called).some((c) => c.test(w))), is = own.some((w) => about.has(w)) || (before && !own.length)
    before = is
    return is && (flat(x).includes(it) || it.includes(flat(x)))
  }).join(" ")
}
