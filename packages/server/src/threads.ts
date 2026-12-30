// Threads that look through one person's database, so that a long search holds
// up nobody. They can only read. For each question they open the one file that
// they are told to, and they keep nothing between two.
import { parentPort, Worker } from "node:worker_threads"
import { openToRead, type Db } from "./storage.ts"

type Asked<Q> = { nr: number; file: string; ask: Q }
type Answered<A> = { nr: number; got: A } | { nr: number; failed: string }

/** After this long without a question, a thread ends. */
const restMs = 60_000

/** In a thread: answers each question with what `find` gives. */
export function answer<Q, A>(find: (db: Db, ask: Q) => A): void {
  parentPort!.on("message", ({ nr, file, ask }: Asked<Q>) => {
    let answer: Answered<A>
    try {
      const db = openToRead(file)
      try {
        db.exec("BEGIN") // so that all of it sees the same, whatever is deleted meanwhile
        answer = { nr, got: find(db, ask) }
      } finally { db.close() }
    } catch (e) { answer = { nr, failed: (e as Error).name } } // its message could hold what was looked for
    parentPort!.postMessage(answer)
  })
}

/** One thread. It starts with the first question, and again if it broke. */
function thread<Q, A>(code: URL, restMs: number) {
  const waiting = new Map<number, PromiseWithResolvers<A>>()
  let worker: Worker | undefined, last = 0, resting: NodeJS.Timeout | undefined, ending: Promise<unknown> | undefined

  function start(): Worker {
    const w = new Worker(code)
    const over = (why: Error) => {
      if (worker !== w) return
      worker = undefined
      clearTimeout(resting)
      for (const p of waiting.values()) p.reject(why)
      waiting.clear()
    }
    w.on("message", (a: Answered<A>) => {
      const p = waiting.get(a.nr)
      waiting.delete(a.nr)
      if (!waiting.size) {
        w.unref() // so that it doesn't keep a program from ending
        resting = setTimeout(() => {
          worker = undefined // a question that comes before it has ended starts another
          ending = w.terminate()
        }, restMs).unref()
      }
      if ("failed" in a) p?.reject(new Error(`A search failed: ${a.failed}`))
      else p?.resolve(a.got)
    })
    w.on("error", over)
    w.on("exit", () => over(new Error("The search ended early")))
    return w
  }
  return {
    ask(file: string, ask: Q): Promise<A> {
      const p = Promise.withResolvers<A>(), nr = ++last
      clearTimeout(resting)
      worker ??= start()
      worker.ref()
      waiting.set(nr, p)
      worker.postMessage({ nr, file, ask } satisfies Asked<Q>)
      return p.promise
    },
    end: async (): Promise<void> => { await Promise.all([ending, worker?.terminate()]) },
  }
}

/** The way there from the server. Each person's database has a thread of its own, so that nobody waits for another's search. */
export function openThreads<Q, A>(code: URL, rest = restMs) {
  const threads = new Map<string, ReturnType<typeof thread<Q, A>>>()
  return {
    ask(file: string, ask: Q): Promise<A> {
      const t = threads.get(file) ?? thread<Q, A>(code, rest)
      threads.set(file, t)
      return t.ask(file, ask)
    },
    async close(): Promise<void> { await Promise.all(Array.from(threads.values(), (t) => t.end())) },
  }
}
