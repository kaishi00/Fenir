// Asking the server. Nothing here asks a second time by itself.

import { during } from "./busy.ts"
import { kindOf, note } from "./chats/log.ts"
import { say, speaking } from "./words.ts"

/** The server answered, and it was no. `message` is a sentence to show. */
export class Refused extends Error {
  readonly status: number
  /** Seconds until it is worth another try. */
  readonly wait: number
  /** How many bytes of a file are there, if some before the ones that were sent are missing. */
  readonly has: number | undefined
  constructor(status: number, message: string, wait = 0, has?: number) { super(message); this.status = status; this.wait = wait; this.has = has }
}
/** No answer. Whether the server got it isn't known. */
export class NoAnswer extends Error {}

/** Called when the server says that this browser isn't signed in. */
export const signedOut = { tell: () => {} }
/** Goes up when someone comes in or leaves, so that an older question's answer says nothing about them. */
export const entered = { times: 0 }

/** `ms`: how long an answer may take. */
export const ask = (method: Method, path: string, body?: unknown, ms = 60_000): Promise<unknown> => (method === "GET" ? asks(method, path, body, ms) : during(asks(method, path, body, ms)))
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
async function asks(method: Method, path: string, body: unknown, ms: number): Promise<unknown> {
  const { times } = entered // whoever comes next finds nothing of it in their log
  let res: Response, answer: any
  const at = Date.now(), took = (status: number | null) => { if (Date.now() - at > 2000 && times === entered.times) note({ what: "slow", at, asked: kindOf(method, path), took: Date.now() - at, status }) }
  try {
    res = await fetch(path, { method, headers: { "accept-language": speaking.get().language }, ...(body === undefined ? {} : { body: body instanceof ArrayBuffer ? body : JSON.stringify(body) }), signal: AbortSignal.timeout(ms) })
    answer = await res.json()
  } catch (e) { took(null); throw new NoAnswer(say("There’s no connection to Fenir."), { cause: e }) }
  took(res.status)
  if (res.ok) return answer
  // Something between the browser and Fenir may answer too, and then nobody said that the session has ended.
  if (typeof answer?.error !== "string") throw new NoAnswer(say("There’s no connection to Fenir."))
  if (res.status === 401 && times === entered.times) signedOut.tell()
  throw new Refused(res.status, answer.error, Number(res.headers.get("retry-after")) || 0, Number.isSafeInteger(answer.has) ? answer.has : undefined)
}
