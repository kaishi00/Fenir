// What a bot wrote for a file goes with that file.
import { joined } from "../context.ts"
import { codeOf } from "../long/store.ts"
import type { Db } from "../storage.ts"

/** Takes out of an answer that has ended what its bot wrote for files that were deleted. That is in its calls, and a provider wants a turn whole, so each turn with such a call goes. In the caller's transaction. */
export function forgetMade(db: Db, message: string): void {
  const gone = db.prepare("SELECT d.value ->> 'id' AS id FROM messages m, json_each(m.did) d WHERE m.id = ? AND m.did IS NOT NULL AND d.value ->> 'kind' = 'made' AND NOT EXISTS (SELECT 1 FROM files WHERE id = d.value ->> 'id')").all(message).map((r) => `Made: ${codeOf(r.id as string)},`)
  if (!gone.length) return
  // One without a result was stopped just as its file was there.
  const turns: { from: number; text: string; goes: boolean }[] = []
  for (const p of db.prepare("SELECT nr, text, call, name, result FROM parts WHERE message = ? ORDER BY nr").all(message) as { nr: number; text: string; call: string | null; name: string | null; result: string | null }[]) {
    if (p.call === null) turns.push({ from: p.nr, text: p.text, goes: false })
    else if (p.name === "make_file" && (p.result === null || gone.some((g) => p.result!.startsWith(g)))) turns.at(-1)!.goes = true
  }
  for (const [i, t] of turns.entries()) {
    if (!t.goes) continue
    db.prepare("DELETE FROM parts WHERE message = ? AND nr >= ? AND nr < ?").run(message, t.from, turns[i + 1]?.from ?? Number.MAX_SAFE_INTEGER)
    // What it said there stays with a turn beside it, since the end of an answer is what comes after all that its turns said.
    const to = turns.slice(i + 1).find((x) => !x.goes) ?? turns.findLast((x) => !x.goes)
    if (to) { to.text = to.from > t.from ? joined([t.text, to.text]) : joined([to.text, t.text]); db.prepare("UPDATE parts SET text = ? WHERE message = ? AND nr = ?").run(to.text, message, to.from) }
  }
  if (turns.some((t) => t.goes)) db.prepare("UPDATE messages SET kept = NULL WHERE id = ?").run(message)
}
