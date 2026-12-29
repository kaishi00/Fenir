// The models each person can use.
import { EngineError, type Answer, type AskRequest, type Engine, type Wait } from "@fenir/engine"
import type { ModelRef } from "@fenir/protocol"
import type { ChatGPT } from "./chatgpt.ts"
import type { Access } from "./storage.ts"

export type Offered = { ref: ModelRef; name: string; accountName: string; context: number | null }
export interface Models {
  /** What the person of `a` can use now. `problems`: accounts whose models couldn't be listed. */
  list(a: Access, signal: AbortSignal): Promise<{ models: Offered[]; problems: { account: string; why: string }[] }>
  /** One request, for the person of `a`. `id` is the row in `requests`, saved before this is called. */
  ask(a: Access, ref: ModelRef, r: Omit<AskRequest, "model"> & { id: string }): Promise<Answer | Wait>
}

/** `standin`: canned answers, for tests and for trying the app without an account. */
export function openModels(chatgpt: ChatGPT, standin?: Engine): Models {
  return {
    async list(a, signal) {
      const models: Offered[] = [], problems: { account: string; why: string }[] = []
      const add = async (account: string, accountName: string, f: () => Promise<{ id: string; name: string }[]>) => {
        try { models.push(...(await f()).map((m) => ({ ref: { account, model: m.id }, name: m.name, accountName, context: null }))) } catch (e) {
          signal.throwIfAborted()
          if (!(e instanceof EngineError)) throw e
          problems.push({ account, why: e.message })
        }
      }
      if (standin) await add("stand-in", "Stand-in", () => standin.models(signal))
      if (chatgpt.allowed(a) && chatgpt.signedIn(a)) await add("chatgpt", "ChatGPT plan", () => chatgpt.models(a, signal))
      return { models, problems }
    },
    async ask(a, ref, { id: _, ...r }) {
      const request = { ...r, model: ref.model }
      if (ref.account === "chatgpt") return chatgpt.ask(a, request)
      if (ref.account === "stand-in" && standin) return standin.ask(request)
      throw new EngineError("unknown-model", "This model isn't there any more. Choose another one.")
    },
  }
}
