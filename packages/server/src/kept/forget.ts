// What a bot wrote for a file goes with that file.
import { keptAs, type ToolCall } from "@fenir/engine"
import { codeOf } from "../long/store.ts"
import type { Db } from "../storage.ts"

const instead = "The person deleted this file."
/** Takes out of an answer that has ended what its bot wrote for files that were deleted. All else that it said and did stays, without its thoughts there, which can repeat it. In the caller's transaction. */
export function forgetMade(db: Db, message: string): void {
  const gone = db.prepare("SELECT d.value ->> 'id' AS id FROM messages m, json_each(m.did) d WHERE m.id = ? AND m.did IS NOT NULL AND d.value ->> 'kind' = 'made' AND d.value ->> 'page' IS NULL AND d.value ->> 'folder' IS NULL AND NOT EXISTS (SELECT 1 FROM files WHERE id = d.value ->> 'id')").all(message).map((r) => `Made: ${codeOf(r.id as string)},`)
  if (!gone.length) return
  const turns: { nr: number; text: string; calls: ToolCall[]; changed: boolean }[] = []
  const parts = db.prepare("SELECT nr, text, call, name, input, result FROM parts WHERE message = ? ORDER BY nr").all(message) as { nr: number; text: string; call: string | null; name: string; input: string; result: string | null }[]
  // One whose call has no result was made just as the answer was stopped, by the first such call.
  const unsaid = gone.filter((g) => !parts.some((p) => p.result?.startsWith(g)))
  for (const p of parts) {
    if (p.call === null) { turns.push({ nr: p.nr, text: p.text, calls: [], changed: false }); continue }
    const turn = turns.at(-1)!, input = JSON.parse(p.input) as ToolCall["input"], call = { id: p.call, name: p.name, input }
    turn.calls.push(call)
    if (p.name !== "make_file" || !(p.result === null ? unsaid.shift() : gone.some((g) => p.result!.startsWith(g)))) continue
    call.input = { ...input, content: instead }
    turn.changed = true
    db.prepare("UPDATE parts SET input = ?, result = ? WHERE message = ? AND nr = ?").run(JSON.stringify(call.input), p.result === null ? null : instead, message, p.nr)
  }
  if (!turns.some((t) => t.changed)) return
  const { model } = db.prepare("SELECT model FROM messages WHERE id = ?").get(message)!
  for (const t of turns) if (t.changed) db.prepare("UPDATE parts SET kept = ? WHERE message = ? AND nr = ?").run(keptAs(String(model), t.text, null, t.calls), message, t.nr)
  db.prepare("UPDATE messages SET kept = NULL WHERE id = ?").run(message)
  db.prepare("DELETE FROM thoughts WHERE message = ?").run(message)
}
