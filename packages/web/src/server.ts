// Asking the server. Nothing here asks a second time by itself.

/** The server answered, and it was no. `message` is a sentence to show. */
export class Refused extends Error {
  readonly status: number
  /** Seconds until it is worth another try. */
  readonly wait: number
  constructor(status: number, message: string, wait = 0) { super(message); this.status = status; this.wait = wait }
}
/** No answer. Whether the server got it isn't known. */
export class NoAnswer extends Error {}

/** Called when the server says that this browser isn't signed in. */
export const signedOut = { tell: () => {} }
/** Goes up when someone comes in, so that an older question's answer says nothing about them. */
export const entered = { times: 0 }

export async function ask(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<unknown> {
  const { times } = entered
  let res: Response, answer: any
  try {
    res = await fetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(60_000) })
    answer = await res.json()
  } catch (e) { throw new NoAnswer("There’s no connection to Fenir.", { cause: e }) }
  if (res.ok) return answer
  // Something between the browser and Fenir may answer too, and then nobody said that the session has ended.
  if (typeof answer?.error !== "string") throw new NoAnswer("There’s no connection to Fenir.")
  if (res.status === 401 && times === entered.times) signedOut.tell()
  throw new Refused(res.status, answer.error, Number(res.headers.get("retry-after")) || 0)
}
