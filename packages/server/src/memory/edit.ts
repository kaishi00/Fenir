// Whether a memory in new words is the old one with only what the person said put
// in: "less than $60" is "less than $40" now, and the rest stands as it was. They
// needn't say again what doesn't change. And what somebody else wrote has no way in:
// what is new is copied from the person, and what isn't is there in the old order.
import { denies } from "./quotes.ts"
import { piecesOf, wordsOf } from "./words.ts"

type Change = { gone: string[]; put: string[]; at: number }
const number = (w: string) => /^\p{N}/u.test(w), money = (w: string | undefined) => w !== undefined && /^\p{Sc}$/u.test(w)
const mostPieces = 400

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

/** `said`: the person's words for the change, and nothing else that they wrote. */
export function editsOnly(said: string, old: string, text: string): boolean {
  const from = piecesOf(old), now = piecesOf(text), theirs = piecesOf(said), all = from.length > mostPieces || now.length > mostPieces ? [] : changes(from, now)
  const telling = new Set(wordsOf(old))
  /** Where these stand in their words, one right after the other. */
  const places = (run: string[]) => theirs.flatMap((_, i) => (run.every((w, k) => theirs[i + k] === w) ? [i] : []))
  /** Whether they say of this that it isn't so any more. "Keep it indoors" names it too. */
  const ended = (w: string) => said.split(/[,;.!?，。；！？、]/).some((part) => denies(part) && piecesOf(part).includes(w))
  return all.length > 0 && all.every(({ gone, put, at }) => {
    if (denies(gone.join(" "))) return false
    // A "not" belongs to what follows it, and an amount to its money.
    const run = denies(put.join(" ")) ? now.slice(at, at + put.length + 1) : put
    if (put.length && !places(run).some((i) => !number(put[0]!) || !money(now[at - 1]) || !money(theirs[i - 1]) || theirs[i - 1] === now[at - 1])) return false
    // A number takes the place of a number, and a word that of a word. Nothing else goes unless they end it.
    const lost = gone.filter((w) => number(w) || money(w) || telling.has(w)), count = (words: string[], is: boolean) => words.filter((w) => (number(w) || money(w)) === is).length
    if (!put.length) return lost.length > 0 && lost.every(ended)
    return [true, false].every((is) => count(lost, is) <= count(put, is)) || lost.every(ended)
  })
}

/** Whether these words of a message are about a memory: they name something of it in their sentence, or right before. A number alone is about anything. */
export function speaksOf(message: string, words: string, memory: string): boolean {
  const flat = (t: string) => piecesOf(t).join(" "), all = message.split(/(?<=[.!?。！？])(?=\s|[^\d\s])/), it = flat(words)
  const about = new Set(piecesOf(wordsOf(memory).filter((w) => !number(w)).join(" "))), names = (t: string) => wordsOf(t).some((w) => about.has(w) || about.has(`${w}s`) || about.has(w.replace(/s$/, "")))
  if (names(words)) return true
  const at = all.findIndex((x) => flat(x).includes(it) || it.includes(flat(x)))
  return at >= 0 && (names(all[at]!) || (at > 0 && names(all[at - 1]!)))
}
