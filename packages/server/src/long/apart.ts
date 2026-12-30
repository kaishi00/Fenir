// Turns what a stranger made, a page or a file, into text in a process of its
// own. That process gets the bytes and nothing else: Node's permissions keep it
// from every file but its own code, from the network, and from starting
// anything, and it starts without the server's environment.
//
// These permissions hold against a reader that is led astray, not against
// someone who gets to run machine code in it. Node says so itself.
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { Refused } from "../commands.ts"

/** `address`: where it is from, for links that are written without the whole address. `charset`: what the site says it is. */
export type About = { address?: string; charset?: string }
/** `links`: the addresses it leads to. */
export type Read = { title?: string; texts: { text: string; page?: number }[]; links?: string[] }
/** What a reader's file exports as `read`. */
export type Reader = (bytes: Uint8Array<ArrayBuffer>, about: About) => Read | Promise<Read>
export type Limits = { ms: number; megabytes: number; output: number }

const limits: Limits = { ms: 60_000, megabytes: 512, output: 32 * 2 ** 20 }
const inside = new URL("./inside.ts", import.meta.url)
/** How it ends when it took too much memory. */
const tooMuch = 3
export const html = new URL("./html.ts", import.meta.url)

/** `reader`: the file that has `read`. It can load no other. Stopping it ends the process. */
export function readApart(reader: URL, bytes: Uint8Array, about: About, signal: AbortSignal, { ms, megabytes, output }: Limits = limits): Promise<Read> {
  const { promise, resolve, reject } = Promise.withResolvers<Read>()
  if (signal.aborted) return Promise.reject(signal.reason)
  const code = fileURLToPath(inside)
  const child = spawn(process.execPath, ["--permission", "--allow-worker", ...[code, fileURLToPath(reader)].map((f) => `--allow-fs-read=${f}`), "--disallow-code-generation-from-strings", code], { env: {}, stdio: ["pipe", "pipe", "ignore"], windowsHide: true })
  const all: Buffer[] = []
  let size = 0, why: Error | undefined
  const end = (e: Error) => { why ??= e; child.kill("SIGKILL") }
  const stop = () => end(signal.reason), late = setTimeout(() => end(new Refused("It couldn't be read: it takes too long.")), ms)
  signal.addEventListener("abort", stop, { once: true })
  child.stdout.on("data", (c: Buffer) => {
    if ((size += c.length) > output) end(new Refused("It couldn't be read: there is too much text in it."))
    else all.push(c)
  })
  child.on("error", (e) => { why ??= e })
  child.on("close", (status) => {
    clearTimeout(late)
    signal.removeEventListener("abort", stop)
    if (why) return reject(why)
    if (status === tooMuch) return reject(new Refused("It couldn't be read: it takes too much memory."))
    if (status !== 0) return reject(new Refused("It couldn't be read. It may be damaged."))
    try { resolve(JSON.parse(Buffer.concat(all).toString()) as Read) }
    catch { reject(new Refused("It couldn't be read. It may be damaged.")) }
  })
  child.stdin.on("error", () => {}) // it ended before it had everything, and `close` says why
  child.stdin.write(`${JSON.stringify({ reader: reader.href, about, megabytes })}\n`)
  child.stdin.end(bytes)
  return promise
}
