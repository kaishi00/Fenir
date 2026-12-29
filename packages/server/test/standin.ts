// A model that does what the last message says, so that a test decides what an
// answer looks like and how it fails. Any other text comes back as it is.
//   say <text>      in pieces of 5 characters
//   slow <text>     the same, with 50 ms between them, or whatever `between` waits for
//   hang            nothing, until it is given up
//   fail            an error before anything came
//   end early       some text, and then the connection breaks
//   input early     the same, after it said how long the input was
//   limit           the plan's limit
//   no count <text> an answer without token counts
import { setTimeout as pause } from "node:timers/promises"
import { EngineError, type AskRequest, type Engine } from "@fenir/engine"

export function standin(o: { slowMs?: number; between?: () => Promise<void> } = {}): Engine & { asked: AskRequest[] } {
  const asked: AskRequest[] = []
  const no = async () => { throw new EngineError("failed", "The stand-in has no sign-in.") }
  return {
    asked,
    models: async () => [{ id: "stand-in", name: "Stand-in" }, { id: "stand-in-2", name: "Another stand-in" }],
    signIn: no, signOut: async () => ({ revoked: true }),
    async ask(r) {
      asked.push(r)
      const last = r.messages.findLast((m) => m.from === "person")?.text ?? "", { signal } = r
      const [, how = "say", given] = /^(?:(say|slow|hang|fail|end early|input early|limit|no count)\b ?)?([^]*)$/.exec(last)!
      if (how === "fail") throw new EngineError("failed", "The stand-in failed, as it was asked to.")
      if (how === "limit") return { wait: "plan-limit" }
      if (how === "hang") await pause(2 ** 31 - 1, undefined, { signal, ref: false }).catch(() => signal.throwIfAborted())
      const early = how === "end early" || how === "input early", text = early ? given || "This breaks off" : given!, letters = [...text]
      if (how !== "no count") r.heard({ id: `standin-${asked.length}` })
      if (how === "input early") r.heard({ tokens: { input: 5, cached: 0 } })
      for (let i = 0; i < letters.length; i += 5) {
        if (how === "slow" && i) await (o.between?.() ?? pause(o.slowMs ?? 50))
        signal.throwIfAborted()
        r.write(letters.slice(i, i + 5).join(""))
      }
      if (early) throw new EngineError("failed", "The connection to the stand-in broke.")
      const tokens = how === "no count" ? null : { input: 20, output: Math.ceil(letters.length / 4) || 1, cached: 0 }
      if (tokens) r.heard({ tokens })
      return { text, calls: [], tokens, cut: false, kept: JSON.stringify({ standin: text }) }
    },
  }
}
