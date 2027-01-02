// The separate process that apart.ts starts. It gets the bytes over its input
// and writes the text to its output. The reader runs in a thread of its own, so
// that this one can watch how much memory it takes, whatever it is doing.
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads"
import type { About, Reader } from "./apart.ts"

const tooMuch = 3, tooLong = 4 // apart.ts knows them
type Work = { reader: string; about: About; bytes: Uint8Array<ArrayBuffer> }

if (isMainThread) {
  const all: Buffer[] = []
  for await (const c of process.stdin) all.push(c as Buffer)
  const input = Buffer.concat(all), end = input.indexOf("\n"), { reader, about, megabytes } = JSON.parse(input.toString("utf8", 0, end)) as { reader: string; about: About; megabytes: number }
  setInterval(() => { if (process.memoryUsage.rss() > megabytes * 2 ** 20) process.exit(tooMuch) }, 20)
  const w = new Worker(new URL(import.meta.url), {
    workerData: { reader, about, bytes: new Uint8Array(input.subarray(end + 1)) } satisfies Work,
    resourceLimits: { maxOldGenerationSizeMb: megabytes }, stdout: true, stderr: true,
  })
  for (const s of [w.stdout, w.stderr]) s.resume() // what it prints goes nowhere, and nobody waits for it
  process.permission.drop("worker") // that was the only one
  let done = false
  w.on("message", (text: string) => { done = true; process.stdout.write(text, () => process.exit(0)) })
  w.on("error", (e: NodeJS.ErrnoException) => process.exit(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? tooMuch : e.message === "Invalid string length" ? tooLong : 1))
  w.on("exit", () => { if (!done) process.exit(1) }) // it left by itself
} else {
  process.permission.drop("worker")
  const { reader, about, bytes } = workerData as Work, { read } = await import(reader) as { read: Reader }
  const { texts, ...rest } = await read(bytes, about)
  parentPort!.postMessage([{ ...rest, texts: texts.length }, ...texts].map((x) => JSON.stringify(x)).join("\n")) // no line of JSON has a line break in it
}
