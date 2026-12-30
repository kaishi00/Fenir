// What each request to a model cost, as far as anybody knows.
import type { Count, Tokens } from "@fenir/protocol"
import type { Db } from "./storage.ts"

/** Ours: one token for 4 bytes. */
export const estimate = (...texts: string[]) => Math.ceil(texts.reduce((n, t) => n + Buffer.byteLength(t), 0) / 4)

type Request = { estimate: number; input: number | null; output: number | null; cached: number | null; provider_id: string | null }
export type How = { state: "done" | "stopped" | "failed" | "interrupted" | "lost"; ended: number; tokens?: Tokens | null; refused?: boolean }

/** Closes a request's row, and says what its answer shows as its count. */
export function settle(db: Db, id: string, text: string, { state, ended, tokens, refused }: How): Count | undefined {
  const r = db.prepare("SELECT estimate, input, output, cached, provider_id FROM requests WHERE id = ?").get(id) as Request
  const arrived = text !== "" || r.provider_id !== null || r.input !== null || r.output !== null || state === "done"
  const count: Count | undefined = tokens ? { kind: "final", tokens }
    : refused ? undefined
    // At least one, because a count that never came isn't zero.
    : arrived ? { kind: "estimated", tokens: { input: r.input ?? Math.max(1, r.estimate), output: Math.max(r.output ?? 1, estimate(text)), cached: r.cached } }
    : { kind: "unknown", input: r.estimate }
  const said = count && count.kind !== "unknown" ? count.tokens : r
  db.prepare("UPDATE requests SET state = ?, counted = ?, input = ?, output = ?, cached = ?, ended = ? WHERE id = ?")
    .run(state, count?.kind ?? "none", said.input, said.output, said.cached, ended, id)
  return count
}
