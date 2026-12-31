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
const alone = (words: string, joined: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})|${joined}`, "u")
/** Words that say that something doesn't hold any more, and those that say what should happen to a memory instead. */
const over = alone("no longer|any ?more|(?:don't|doesn't|do not|does not) (?:have|need) to|needn't|need not|nicht mehr|kein\\p{L}* .*mehr|niet meer|geen .*meer|ne .*plus|n'.*plus|ya no|non .*più|não .*mais|больше не|już nie", "不再|不用|不需要|不必|もう|더 이상")
const keeps = alone("(?:drop|remov|delet|forget|chang|skip|vergess|lösch|entfern|streich|oubli|supprim|enlev|olvid|quit|borr)\\p{L}*|lose|losing", "删|刪|忘|去掉|消|지우")
/** Words that may go without anything being lost. Every other one says something, "only" and "without" too. */
const joins = new Set("a an the is are be been of to in on at by than and it its that der die das den dem ist sind und zu im am le la les l' de du des et est sont à el los las y es son en il lo gli e è di o os as do da um uma het een van te 的 了 是 は が を に の 은 는 이 가 을 를".split(" "))
/** Whether an amount is the most or the least, by the word before it. A "not" before that turns it around. */
const most = /^(less|under|below|within|fewer|most|max|maximum|unter|höchstens|maximal|moins|menos|meno)$/u, least = /^(more|over|above|exceed|exceeds|least|min|minimum|über|mindestens|plus|más|più|mais)$/u
function bound(all: string[], i: number): number {
  for (let k = i - 1; k >= Math.max(0, i - 3); k--) if (most.test(all[k]!) || least.test(all[k]!)) return (most.test(all[k]!) ? -1 : 1) * (all.slice(Math.max(0, k - 2), k).some(denies) ? -1 : 1)
  return 0
}
/** What stands beside a new amount without being about anything. */
const beside = new Set("must needs need instead changed changes change cost costs total less max maximum limit now please update".split(" "))

/** What an amount counts, if the word after it says so: "40 minutes", not "40 now". */
const unitAt = (all: string[], i: number) => { const w = all[i + 1]; return w !== undefined && (w === "%" || (/^\p{L}/u.test(w) && !beside.has(w) && !joins.has(w) && wordsOf(w).length)) ? w : undefined }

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

/**
 * `said`: the person's sentences for the change, as `saidOf` gives them, and nothing else that they wrote.
 * A memory is its text, or that and when it applies, each compared with its own old one.
 */
export function editsOnly(said: string, old: string | string[], text: string | string[]): boolean {
  const was = [old].flat().map(piecesOf), is = [text].flat().map(piecesOf)
  if ([...was, ...is].some((x) => x.length > mostPieces)) return false
  const parts = is.map((now, i) => ({ now, all: changes(was[i]!, now) })).filter((x) => x.all.length)
  // Their words clause by clause, so that a "not" counts only where it stands.
  const clauses = said.split(/[,;.!?](?!\p{N})|[\n，。；！？、]/u), theirs = clauses.flatMap((c) => piecesOf(c)), clause = clauses.flatMap((c, n) => piecesOf(c).map(() => n))
  /** Whether they say of this that it isn't so any more. "Keep it indoors" names it too. */
  const ended = (w: string) => clauses.some((c) => over.test(loose(c)) && !keeps.test(loose(c)) && piecesOf(c).includes(w))
  // With another new number in their words, somebody else could have picked this one.
  if (theirs.some((w) => number(w) && ![...was, ...is].some((x) => x.includes(w)))) return false
  /** Whether they deny what stands there, and not what it takes the place of: "not on Monday but on Friday". */
  const denied = (i: number, run: string[], gone: string[]) => theirs.some((w, n) => {
    if (clause[n] !== clause[i] || (n >= i && n < i + run.length) || !denies(w)) return false
    const next = theirs.findIndex((x, k) => k > n && clause[k] === clause[n] && ((k >= i && k < i + run.length) || (gone.includes(x) && !joins.has(x))))
    return next < 0 || (next >= i && next < i + run.length)
  })
  /** Whether an amount of theirs says there what it says in their words: as much, of the same, up to or from. */
  const alike = (i: number, now: string[], at: number) => {
    const sign = signAt(theirs, i), here = signAt(now, at), unit = sign ? undefined : unitAt(theirs, i), side = bound(theirs, i) * bound(now, at)
    if (sign ? sign !== here : unit !== undefined && unit !== unitAt(now, at) && (here !== undefined || now.includes(unit))) return false
    return side >= 0 && !denies(theirs[i - (money(theirs[i - 1]) ? 2 : 1)] ?? "")
  }
  return parts.length > 0 && parts.every(({ now, all }) => all.every(({ gone, put, at }) => {
    if (denies(gone.join(" "))) return false
    // A "not" belongs to what follows it.
    const run = denies(put.join(" ")) ? now.slice(at, at + put.length + 1) : put
    if (put.length && !theirs.some((_, i) => run.every((w, k) => theirs[i + k] === w && (!number(w) || alike(i + k, now, at + k))) && (run.every((w) => number(w) || money(w)) || !denied(i, run, gone)))) return false
    // A number takes the place of a number, and a word that of a word. Nothing else goes unless they end it.
    const lost = gone.filter((w) => !joins.has(w)), count = (words: string[], is: boolean) => words.filter((w) => (number(w) || money(w)) === is).length
    if (!put.length) return lost.length > 0 && lost.every(ended)
    return [true, false].every((is) => count(lost, is) <= count(put, is)) || lost.every(ended)
  }))
}

/**
 * The whole sentences that these words of a message are from, as far as they are about a memory: they name something of it,
 * or say nothing but an amount right after one that does. A number alone is about anything.
 */
export function saidOf(message: string, words: string, memory: string): string {
  const flat = (t: string) => ` ${piecesOf(t).join(" ")} `, it = flat(words), told = (t: string) => wordsOf(t).filter((w) => !number(w))
  const about = new Set(told(memory).filter((w) => !beside.has(w)).flatMap((w) => [w, `${w}s`, w.replace(/s$/, "")]))
  let before = false
  return message.split(/(?<=[.!?](?=\s)|[。！？\n])/).filter((x) => {
    if (!piecesOf(x).length) return false
    const own = told(x).filter((w) => !beside.has(w) && !Object.values(called).some((c) => c.test(w))), is = own.some((w) => about.has(w)) || (before && !own.length)
    before = is
    return is && (flat(x).includes(it) || it.includes(flat(x)))
  }).join(" ")
}
