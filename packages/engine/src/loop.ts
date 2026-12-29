// Asks the model, runs what it asked for, and asks again until it is done. All
// it knows comes from its Turn, which saves everything before the loop goes on.
import type { Answer, AskRequest, ToolCall, Wait } from "./types.ts"

export type Request = Omit<AskRequest, "signal" | "write" | "heard">
export type ToolResult = { text: string; failed?: boolean }
export interface Turn {
  /** The next request, from what is saved. */
  build(): Promise<Request>
  ask(r: Request): Promise<Answer | Wait>
  /** "more": the person said something meanwhile, so there is something to answer again. */
  save(a: Answer): Promise<"done" | "more">
  runTool(c: ToolCall): Promise<ToolResult>
  /** The next `build` has it after the answer that asked for it. */
  saveResult(c: ToolCall, r: ToolResult): Promise<void>
}

/** Ends with an error as soon as anything in it does. Nothing is tried a second time. */
export async function runTurn(t: Turn, signal: AbortSignal): Promise<"done" | Wait> {
  for (;;) {
    signal.throwIfAborted()
    const request = await t.build(), a = await t.ask(request)
    if ("wait" in a) return a
    const next = await t.save(a), calls = request.tools.length ? a.calls : [] // without tools there is nothing to call, and asking again would never end
    for (const c of calls) {
      signal.throwIfAborted()
      await t.saveResult(c, c.problem !== undefined ? { text: `This didn't run, because its input isn't valid: ${c.problem}`, failed: true }
        : !request.tools.some((tool) => tool.name === c.name) ? { text: `There is no tool called ${c.name}.`, failed: true }
        : await t.runTool(c))
    }
    if (!calls.length && next === "done") return "done"
  }
}
