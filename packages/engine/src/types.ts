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
export type Message =
  | { from: "person"; text: string }
  /** `kept` is Answer.kept, unchanged. */
  | { from: "model"; kept: string }
  /** An answer that broke off, as far as the person can see it. */
  | { from: "model"; text: string }
  | { from: "tool"; call: string; name: string; text: string; failed?: boolean }

/** `cached`: how much of the input the provider had seen before. */
export type Tokens = { input: number; output: number; cached: number | null }
export type AskRequest = {
  model: string; system: string; messages: Message[]; tools: Tool[]; signal: AbortSignal
  /** Each piece of the answer's text, as it comes. */
  write(text: string): void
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
export type Wait = { wait: "plan-limit" | "plan-unavailable"; until?: number }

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
  /** Called once, with the address the person opens. */
  open(url: string): void
  /** The address their browser ended at, if they paste it. */
  pasted: Promise<string>
}

/** "refused": it never reached a model, because nobody was there or the answer was a clear no. "no-list": it doesn't say which models it has. "failed": it may have reached one. */
export type Reason = "not-signed-in" | "sign-in-ended" | "sign-in-failed" | "port-busy" | "unknown-model" | "refused" | "no-list" | "failed"
/** Its message never holds a token. */
export class EngineError extends Error {
  readonly reason: Reason
  /** What a provider answered with, if it did. */
  readonly status: number | undefined
  constructor(reason: Reason, message: string, status?: number) {
    super(message)
    this.reason = reason
    this.status = status
  }
}

/** `context`: how many tokens fit into a request and its answer. Left out if nobody said. */
export type Model = { id: string; name: string; context?: number }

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
