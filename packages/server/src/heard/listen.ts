// Writes out what is said in a sound, in a process of its own that programs.ts starts. It runs TinyASR, whose program is
// WebAssembly and so the same on every system. It gets plain sound, never the file that somebody sent.
import fs from "node:fs"
import { isMainThread, Worker, workerData } from "node:worker_threads"

/** `languages`: those that it can be, by the pack of each. `sound`: from open.ts. */
export type Listens = { programs: { one: string; oneFast: string; many: string; manyFast: string }; voice: string; which: string; languages: { code: string; pack: string }[]; sound: string; threads: number }
/** What it says, a line of JSON each. `at`: in seconds. */
export type Heard = { language: string } | { done: number } | { at: number; text: string }

type Number_ = { value: number }
type Program = Record<string, (...a: number[]) => number> & { memory?: WebAssembly.Memory; __stack_pointer: Number_; __tls_size: Number_; __tls_align: Number_ }
type Helps = { program: WebAssembly.Module; memory: WebAssembly.Memory; steps: Int32Array; stack: number; own: number }
const now = () => performance.now() / 1000
/** In `steps`: which step it is, its tasks, the next one, how many helpers are done with it, and what to run. */
const step = 0, count = 1, next = 2, ended = 3, task = 4, given = 5, spin = 2000

if (!isMainThread) {
  const { program, memory, steps, stack, own } = workerData as Helps
  const p = new WebAssembly.Instance(program, { env: { memory, now, parallel_for: () => { throw new Error("A step in a step") } } }).exports as unknown as Program
  p.__stack_pointer.value = stack
  p.__wasm_init_tls!(own)
  Atomics.add(steps, ended, 1)
  Atomics.notify(steps, ended)
  for (let seen = 0; ;) {
    for (let k = 0; Atomics.load(steps, step) === seen; k++) if (k > spin) Atomics.wait(steps, step, seen)
    seen = Atomics.load(steps, step)
    const n = steps[count]!, run = steps[task]!, what = steps[given]!
    for (let i; (i = Atomics.add(steps, next, 1)) < n;) p.tinyasr_web_task!(run, what, i)
    Atomics.add(steps, ended, 1)
    Atomics.notify(steps, ended)
  }
}

const o = JSON.parse(process.argv[2]!) as Listens, say = (h: Heard | { ready: true }) => fs.writeSync(1, `${JSON.stringify(h)}\n`)
const helpers = Math.max(0, o.threads - 1), programOf = (plain: string, fast: string) => { const b = fs.readFileSync(fast); return new WebAssembly.Module(WebAssembly.validate(b) ? b : fs.readFileSync(plain)) }
/** The program, with its helpers if there are any. */
async function start(): Promise<{ p: Program; memory: WebAssembly.Memory }> {
  if (!helpers) { const p = new WebAssembly.Instance(programOf(o.programs.one, o.programs.oneFast), { env: { now } }).exports as unknown as Program; return { p, memory: p.memory! } }
  const program = programOf(o.programs.many, o.programs.manyFast), memory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true }), steps = new Int32Array(new SharedArrayBuffer(64))
  function parallel_for(n: number, run: number, what: number): void {
    steps[count] = n; steps[task] = run; steps[given] = what
    Atomics.store(steps, next, 0)
    Atomics.store(steps, ended, 0)
    Atomics.add(steps, step, 1)
    Atomics.notify(steps, step)
    for (let i; (i = Atomics.add(steps, next, 1)) < n;) p.tinyasr_web_task!(run, what, i)
    for (let k = 0, done; (done = Atomics.load(steps, ended)) < helpers; k++) if (k > spin) Atomics.wait(steps, ended, done, 1)
  }
  const p = new WebAssembly.Instance(program, { env: { memory, now, parallel_for } }).exports as unknown as Program, room = 2 ** 20
  for (let i = 0; i < helpers; i++) new Worker(new URL(import.meta.url), { argv: [process.argv[2]!], workerData: { program, memory, steps, stack: p.tinyasr_alloc!(room) + room, own: p.tinyasr_alloc!(p.__tls_size.value) } satisfies Helps })
  for (let up; (up = Atomics.load(steps, ended)) < helpers;) await Atomics.waitAsync(steps, ended, up).value
  process.permission?.drop("worker")
  return { p, memory }
}
const { p, memory } = await start()
const put = (b: Uint8Array): number => { const at = p.tinyasr_alloc!(b.length); new Uint8Array(memory.buffer, at, b.length).set(b); return at }
function withBytes<T>(b: Uint8Array, f: (at: number, size: number) => T): T { const at = put(b); try { return f(at, b.length) } finally { p.tinyasr_dealloc!(at, b.length) } }
const words = (s: string) => put(Buffer.from(`${s}\0`))
function read(at: number): string { const m = new Uint8Array(memory.buffer); return Buffer.from(m.slice(at, m.indexOf(0, at))).toString() }
const why = p.tinyasr_alloc!(500), failed = (): never => { throw new Error(read(why)) }

const sound = fs.openSync(o.sound, "r"), size = fs.fstatSync(sound).size, second = 32_000
/** A part of the sound as the program wants it. */
function part(from: number, seconds: number): Uint8Array {
  const b = Buffer.alloc(Math.min(seconds * second, size - from)), n = fs.readSync(sound, b, 0, b.length, from)
  return new Uint8Array(Float32Array.from({ length: n >> 1 }, (_, i) => b.readInt16LE(i * 2) / 32768).buffer)
}

/** Undefined if nobody speaks. */
function whichOf(all: Listens["languages"]): Listens["languages"][number] | undefined {
  const m = withBytes(fs.readFileSync(o.which), (at, n) => p.tinylid_load!(at, n)), into = p.tinyasr_alloc!(32)
  withBytes(fs.readFileSync(o.voice), (at, n) => p.tinylid_set_vad!(m, at, n))
  // Somebody may only begin to speak after a while.
  for (let from = 0; from < size; from += 60 * second) {
    say({ done: 0 }) // so that nobody takes it for hanging
    if (withBytes(part(from, 60), (at, n) => p.tinylid_detect!(m, at, n / 4, words(all.map((l) => l.code).join(",")), into, 32, 0)) === 1) { const code = read(into); p.tinylid_free!(m); return all.find((l) => l.code === code) ?? all[0] }
  }
  return undefined
}
const language = whichOf(o.languages)
if (language) {
  say({ language: language.code })
  const m = withBytes(fs.readFileSync(language.pack), (at, n) => withBytes(fs.readFileSync(o.voice), (v, vn) => p.tinyasr_load!(at, n, v, vn, why, 500))) || failed()
  const f = p.tinyasr_file_new!(m, words(language.code), 0, why, 500) || failed(), close = /^(?:zh|yue|ja|th|lo|km|my)\b/.test(language.code), latin = /[\p{Script=Latin}\d]$/u
  if (helpers) p.tinyasr_set_parallel_for!(m, p.tinyasr_web_parallel_for!(), 0, helpers + 1)
  /** What has come out of it by now, one line for each piece. */
  function out(): void {
    for (let x; (x = p.tinyasr_file_next!(f));) {
      const all = JSON.parse(read(x)) as { text: string; start: number }[]
      let text = ""
      for (const w of all) text += (text && (!close || (latin.test(text) && /^[\p{Script=Latin}\d]/u.test(w.text))) ? " " : "") + w.text
      if (text.trim()) say({ at: Math.round(all[0]!.start), text: text.trim().replace(/(?<=[。.！？!?])\.$/, "") })
    }
  }
  for (let from = 0; from < size; from += 5 * second) {
    withBytes(part(from, 5), (at, n) => p.tinyasr_file_push!(f, at, n / 4))
    out()
    if (!from) say({ ready: true }) // by now it has all its memory
    say({ done: Math.min(1, (from + 5 * second) / size) })
  }
  p.tinyasr_file_finish!(f)
  out()
}
process.exit(0)
