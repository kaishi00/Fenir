// Our own words for a conversation with a model. pi.ts turns them into the library's.

export type ToolCall = {
  id: string
  name: string
  input: Record<string, unknown>
  /** Set when what the model sent wasn't valid. Then `input` is empty. */
  problem?: string
}
export type Tool = {
  name: string
  description: string
  /** A JSON Schema. */
  input: object
}
/** `read` gives its bytes in base64, only when it is sent, and undefined if it is gone by then. */
export type Picture = { type: string; read(): Promise<string | undefined> }
/** Sound that a model hears, as MP3. `about`: what the server says of it to the model, only if it goes along. */
export type Sound = { read(): Promise<string | undefined>; about?: string }
export type Message =
  /** `notes`: what the server adds for the model, which the person didn't write. It says so itself. `pictures`: only for a model that may be able to see. `sounds`: only for one that is known to hear. */
  /** `fenir`: all of it is from Fenir, such as what came of a task. Providers know only two sides, so it stands on the person's, and an adapter never says that they wrote it. */
  | { from: "person"; text: string; notes?: string; pictures?: Picture[]; sounds?: Sound[]; fenir?: true }
  /** `kept` is Answer.kept, unchanged. */
  | { from: "model"; kept: string }
  /** An answer that broke off, as far as the person can see it. */
  | { from: "model"; text: string }
  /** `pictures`, `sounds`: as for a person's. */
  | { from: "tool"; call: string; name: string; text: string; failed?: boolean; pictures?: Picture[]; sounds?: Sound[] }

/** `cached`: how much of the input the provider had seen before. `thought`: how much of the output nobody sees, if it said so. */
export type Tokens = { input: number; output: number; cached: number | null; thought?: number }
/** How much a model thinks before it answers, from nothing to all it can. */
export const efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const
export type Effort = (typeof efforts)[number]
/** What a faster answer costs. "plan": the plan runs out sooner. "credits": it is paid for on top of the plan. "price": `times` the normal price. */
export type Fast = { costs: "plan" | "credits" } | { costs: "price"; times: number }
export type AskRequest = {
  model: string; system: string; messages: Message[]; tools: Tool[]; signal: AbortSignal
  /** One of the model's own. Left out, it does what its provider has it do when nobody says. */
  effort?: Effort
  /** What it does by itself, as its list says. Some have to be told that too. */
  usual?: Effort
  /** Only for a model that has `fast`. */
  fast?: boolean
  /** It gets the tools as before, so that what the provider has read stays good, but has to answer without them. */
  answerNow?: boolean
  /** The same for all requests that begin alike, such as those of one chat, and for no others. Many providers find what they have read only with it. It means nothing to them. */
  session?: string
  /** Each piece of the answer's text, as it comes. */
  write(text: string): void
  /** Each piece of what the model shows of its thinking, as it comes. The first can be empty: it began to think. Many models show none. */
  think?(text: string): void
  /** It began to ask for a tool, so it doesn't think any more. */
  calls?(): void
  /** The provider's own id for this request and its counts so far, as soon as it says them. It leaves out what the provider hasn't said. */
  heard(h: { id?: string; tokens?: Partial<Tokens> }): void
}
export type Answer = {
  text: string
  calls: ToolCall[]
  /** Null if the provider never said. */
  tokens: Tokens | null
  /** The answer stopped at the model's length limit. */
  cut: boolean
  /** The whole answer as the provider wants it back in the next request, its reasoning included. */
  kept: string
}
/** Not a failure: the same request can work later. `until`: when, in milliseconds since 1970, if the provider said so. */
export type Wait = { wait: "plan-limit" | "plan-unavailable" | "grok-limit"; until?: number }
/** The plans that people pay for themselves and sign in to through Fenir. */
export type PlanId = "chatgpt" | "grok"

/** Where sign-ins are saved. Each value is a secret. */
export type SignIns = {
  read(provider: string): Promise<string | undefined>
  /** One at a time per provider: `f` may make a request with a token that works once. Nothing changes if it returns none. */
  change(provider: string, f: (now: string | undefined) => Promise<string | undefined>, signal?: AbortSignal): Promise<string | undefined>
  /** Gives back what it removed: null if that can't be read any more. */
  remove(provider: string): Promise<string | null | undefined>
  saved(): Promise<string[]>
}

export type SignIn = {
  /** This server's own random UUID, always the same. */
  host: string
  signal: AbortSignal
  /** Called once, with the address the person opens. `code`: what that page shows, where nothing has to be brought back from it. */
  open(url: string, code?: string): void
  /** How long one request may stand still, where a code is asked for. */
  withinMs?: number | undefined
  /** The address their browser ended at, if they paste it. Only ChatGPT's page needs that. */
  pasted: Promise<string>
}

/** "refused": it never reached a model, because nobody was there or the answer was a clear no. "no-list": it doesn't say which models it has. "failed": it may have reached one. */
export type Reason = "not-signed-in" | "sign-in-ended" | "sign-in-failed" | "port-busy" | "unknown-model" | "refused" | "no-list" | "failed"
/** Its message never holds a token. */
export class EngineError extends Error {
  readonly reason: Reason
  /** What a provider answered with, if it did. */
  readonly status: number | undefined
  /** It can go by itself, as when a provider is too busy or a connection broke, so asking later makes sense. */
  readonly passes: boolean
  /** When it makes sense, if the provider said so. */
  readonly until: number | undefined
  constructor(reason: Reason, message: string, status?: number, { passes = false, until }: { passes?: boolean; until?: number | undefined } = {}) {
    super(message)
    this.reason = reason
    this.status = status
    this.passes = passes
    this.until = until
  }
}

/**
 * `context`: how many tokens fit into a request and its answer. Left out if nobody said.
 * `efforts`: what can be chosen, the least first. Empty if there is nothing to choose, and left out if nobody says. `effort`: what it does when nobody chooses, if that is known.
 * `sees`: whether it takes pictures. Left out if nobody says.
 * `hears`: it takes sound. Left out if it doesn't, or if nobody says.
 * `cache`: how long its provider keeps what it has read, and what reading that again costs, as a share of the full price. Left out if nobody knows.
 */
export type Model = { id: string; name: string; context?: number; efforts?: Effort[]; effort?: Effort; fast?: Fast; sees?: boolean; hears?: true; cache?: { seconds: number; cost: number } }

export interface Asker {
  /** What there is now, the provider's first choice first. */
  models(signal: AbortSignal): Promise<Model[]>
  /** Sends one request, and never the same one again. */
  ask(r: AskRequest): Promise<Answer | Wait>
  /** What one request took, by the provider's own id for it. Undefined if it doesn't know that yet. It never sends the request again. Left out where there is no way to ask. */
  lookUp?(id: string, signal: AbortSignal): Promise<Tokens | undefined>
}
/** One person's sign-in to a plan. */
export interface Engine extends Asker {
  signIn(s: SignIn): Promise<void>
  /** Forgets the sign-in here, then tells the provider. False if the provider couldn't be told. */
  signOut(): Promise<{ revoked: boolean }>
}
