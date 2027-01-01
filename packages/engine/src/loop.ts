// Asks the model, runs what it asked for, and asks again until it is done. All
// it knows comes from its Turn, which saves everything before the loop goes on.
import type { Answer, AskRequest, ToolCall, Wait } from "./types.ts"

export type Request = Omit<AskRequest, "signal" | "write" | "think" | "calls" | "heard">
export type ToolResult = { text: string; failed?: boolean }
export interface Turn {
  /** The next request, from what is saved. Asked before each one, so what is sent can change between two rounds of tools. */
  build(): Promise<Request>
  /** "again": nothing of it arrived and asking anew makes sense, so the next `build` waits for that and gives the request. */
  ask(r: Request): Promise<Answer | Wait | "again">
  /** "more": the person said something meanwhile, so there is something to answer again. */
  save(a: Answer): Promise<"done" | "more">
  runTool(c: ToolCall): Promise<ToolResult>
  /** The next `build` has it after the answer that asked for it. */
  saveResult(c: ToolCall, r: ToolResult): Promise<void>
}

/** What of an answer runs. A model that has no tools, or was to answer without them, would call them forever. In an answer that was cut off, a call can be too. */
export const callsOf = (r: Request, a: Answer): ToolCall[] => (r.tools.length && !r.answerNow && !a.cut ? a.calls : [])

/** Ends with an error as soon as anything in it does. No tool runs a second time, and the model is asked again only if `ask` says so. */
export async function runTurn(t: Turn, signal: AbortSignal): Promise<"done" | Wait> {
  for (;;) {
    signal.throwIfAborted()
    const request = await t.build(), a = await t.ask(request)
    if (a === "again") continue
    if ("wait" in a) return a
    const next = await t.save(a), calls = callsOf(request, a)
    for (const c of calls) {
      signal.throwIfAborted()
      await t.saveResult(c, c.problem !== undefined ? { text: `This didn't run, because its input isn't valid: ${c.problem}`, failed: true }
        : !request.tools.some((tool) => tool.name === c.name) ? { text: `There is no tool called ${c.name}.`, failed: true }
        : await t.runTool(c))
    }
    if (!calls.length && next === "done") return "done"
  }
}
