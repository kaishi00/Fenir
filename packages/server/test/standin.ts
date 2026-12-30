// A model that does what the last message says, so that a test decides what an
// answer looks like and how it fails. Any other text comes back as it is.
//   say <text>      in pieces of 5 characters
//   slow <text>     the same, with 50 ms between them, or whatever `between` waits for
//   hang            nothing, until it is given up
//   fail            an error before anything came
//   end early       some text, and then the connection breaks
//   input early     the same, after it said how long the input was
//   break once <text>  breaks off halfway the first time, and answers when it is asked again
//   limit           the plan's limit, or with a time after it, until then
//   call <text>     an answer that also calls a tool, which nobody offered
//   no count <text> an answer without token counts. "slow no count" too
import { setTimeout as pause } from "node:timers/promises"
import { EngineError, type AskRequest, type Asker, type Engine } from "@fenir/engine"

export function standin(o: { slowMs?: number; between?: () => Promise<void>; lookUp?: Asker["lookUp"] } = {}): Engine & { asked: AskRequest[] } {
  const asked: AskRequest[] = []
  const no = async () => { throw new EngineError("failed", "The stand-in has no sign-in.") }
  return {
    asked,
    models: async () => [
      { id: "stand-in", name: "Stand-in", efforts: ["off", "low", "medium", "high"], effort: "medium", fast: { costs: "price", times: 2 } },
      { id: "stand-in-2", name: "Another stand-in", efforts: ["low", "medium", "high", "xhigh", "max"] }, { id: "stand-in-small", name: "Small stand-in", context: 1000 },
    ],
    ...(o.lookUp ? { lookUp: o.lookUp } : {}),
    signIn: no, signOut: async () => ({ revoked: true }),
    async ask(r) {
      asked.push(r)
      const last = r.messages.findLast((m) => m.from === "person")?.text ?? "", { signal } = r
      const [, how = "say", given] = /^(?:(say|slow no count|slow|hang|fail|end early|input early|break once|limit|call|no count)\b ?)?([^]*)$/.exec(last)!
      if (how === "fail") throw new EngineError("failed", "The stand-in failed, as it was asked to.")
      if (how === "limit") return { wait: "plan-limit", ...(/^\d{1,15}$/.test(given!) ? { until: Number(given) } : {}) }
      if (how === "hang") await pause(2 ** 31 - 1, undefined, { signal, ref: false }).catch(() => signal.throwIfAborted())
      const once = how === "break once" && asked.filter((r) => r.messages.findLast((m) => m.from === "person")?.text === last).length === 1
      const early = how === "end early" || how === "input early" || once, all = early ? given || "This breaks off" : given!, text = once ? all.slice(0, Math.ceil(all.length / 2)) : all, letters = [...text]
      const counts = !how.endsWith("no count")
      if (counts) r.heard({ id: `standin-${asked.length}` })
      if (how === "input early") r.heard({ tokens: { input: 5, cached: 0 } })
      for (let i = 0; i < letters.length; i += 5) {
        if (how.startsWith("slow") && i) await (o.between?.() ?? pause(o.slowMs ?? 50))
        signal.throwIfAborted()
        r.write(letters.slice(i, i + 5).join(""))
      }
      if (early) throw new EngineError("failed", "The connection to the stand-in broke.")
      const tokens = !counts ? null : { input: 20, output: Math.ceil(letters.length / 4) || 1, cached: 0 }
      if (tokens) r.heard({ tokens })
      return { text, calls: how === "call" ? [{ id: "c1", name: "search", input: {} }] : [], tokens, cut: false, kept: JSON.stringify({ standin: text }) }
    },
  }
}
