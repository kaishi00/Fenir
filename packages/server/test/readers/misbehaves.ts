// A reader that never ends, takes all memory, gives too much, breaks or leaves.
import type { About, Read } from "../../src/long/apart.ts"

export async function read(_bytes: Uint8Array, { address }: About): Promise<Read> {
  const all: unknown[] = []
  if (address === "never") for (;;);
  if (address === "waits") await new Promise((r) => setTimeout(r, 1e9))
  if (address === "objects") for (;;) all.push({ n: all.length, of: [1, 2, 3] })
  if (address === "bytes") for (;;) all.push(Buffer.alloc(4e6, 1))
  if (address === "text") return { texts: [{ text: "x".repeat(3e6) }] }
  if (address === "leaves") process.exit(0)
  throw new Error("It broke")
}
