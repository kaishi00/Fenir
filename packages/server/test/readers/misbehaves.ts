// A reader that never ends, takes all memory, gives too much, breaks, leaves,
// answers in place of the one that asked, or prints a lot.
import { parentPort } from "node:worker_threads"
import type { About, Read } from "../../src/long/apart.ts"

export async function read(_bytes: Uint8Array, { address }: About): Promise<Read> {
  const all: unknown[] = []
  if (address === "never") for (;;);
  if (address === "waits") await new Promise((r) => setTimeout(r, 1e9))
  if (address === "objects") for (;;) all.push({ n: all.length, of: [1, 2, 3] })
  if (address === "bytes") for (;;) all.push(Buffer.alloc(4e6, 1))
  if (address === "text") return { texts: [{ text: "x".repeat(3e6) }] }
  if (address === "leaves") process.exit(0)
  if (address === "nonsense") { parentPort!.postMessage('{"texts":'); await new Promise((r) => setTimeout(r, 1e9)) }
  if (address === "prints") {
    setInterval(() => {}, 1000) // printing alone keeps no thread going
    for (let i = 0; i < 50; i++) await new Promise((r) => { process.stdout.write("x".repeat(1e5), r) })
    return { texts: [{ text: "done" }] }
  }
  throw new Error("It broke")
}
