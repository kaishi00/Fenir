// What one client asked a server and got, as it is saved in recordings/. Clients
// are tested against these files, and packages/server/test/recordings.test.ts
// keeps them true. They aren't evidence that a client and the server work together.
import { apply, emptyState, loaded, parseBots, parseChats, parseMessages, type AppState, type Update } from "@fenir/protocol"

export type Step =
  | { ask: { method: string; path: string; body?: unknown }; status: number; answer: unknown }
  /** What arrived next. `connect`: over a new connection, with the place it asked for, if any. */
  | { connect?: { after?: string }; updates: { place?: string; update: Update }[] }
export type Recording = { steps: Step[] }

/** What a client that does no more than keep up shows at the end. */
export function play({ steps }: Recording): AppState {
  let state = emptyState
  for (const s of steps) {
    if ("updates" in s) for (const { update } of s.updates) state = apply(state, update)
    else if (s.ask.method === "DELETE" && s.ask.path === "/v1/sign-in" && s.status === 200) state = emptyState // the next one may be someone else
    else if (s.ask.method === "GET" && s.status === 200) {
      const chat = /\/chats\/([^/?]+)\/messages/.exec(s.ask.path)?.[1]
      if (chat) state = loaded(state, chat, parseMessages(s.answer), s.ask.path.includes("before=") ? "older" : "latest")
      else if (s.ask.path === "/v1/bots") for (const bot of parseBots(s.answer)) state = apply(state, { kind: "bot", bot })
      else if (s.ask.path === "/v1/chats") for (const c of parseChats(s.answer)) state = apply(state, { kind: "chat", chat: c })
    }
  }
  return state
}
