// Has a file built in a thread of its own, so that a long one holds up nobody.
import { Worker } from "node:worker_threads"
import { Refused } from "../commands.ts"
import type { Asked, Built } from "./build.ts"

/** Even a book is there in a few seconds. */
const mostMs = 60_000

export async function buildAside(asked: Asked, signal: AbortSignal, most = mostMs): Promise<Built> {
  signal.throwIfAborted()
  const w = new Worker(new URL("./worker.ts", import.meta.url), { workerData: asked, resourceLimits: { maxOldGenerationSizeMb: 1024 } }), { promise, resolve, reject } = Promise.withResolvers<Built>()
  const late = setTimeout(() => reject(new Refused("This took too long to build. Make it shorter, or make several files.")), most), stop = () => reject(signal.reason)
  signal.addEventListener("abort", stop, { once: true })
  w.on("message", (got: Built | { problem: string }) => ("problem" in got ? reject(new Refused(got.problem)) : resolve({ ...got, data: Buffer.from(got.data) }))) // it comes as plain bytes
  w.on("error", (e) => reject((e as NodeJS.ErrnoException).code === "ERR_WORKER_OUT_OF_MEMORY" ? new Refused("This is too much for one file. Make it shorter, or make several.") : e))
  w.on("exit", () => reject(new Error("The thread ended early")))
  try { return await promise } finally { clearTimeout(late); signal.removeEventListener("abort", stop); await w.terminate() }
}
