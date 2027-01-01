// What is said in recordings, as text. It happens on this computer, in processes that reach neither the network nor
// anything of Fenir's: one opens the recording, and another one hears the plain sound. One recording at a time, behind
// everything else that the computer does. Everything works without it, and then a bot only gets a recording's name.
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { HearingState } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { fetchInto, type File } from "../fetched.ts"
import type { Server } from "../storage.ts"
import { hearing, opening, packsOfSpeech, type Pack } from "./files.ts"
import type { Heard, Listens } from "./listen.ts"
import type { Opens, Still } from "./open.ts"

/** `text`: what was said from then on, in seconds. */
export type Line = { at: number; text: string }
/** `language`: none if nobody speaks. */
export type Said = { language?: string; lines: Line[] }
/** What hears. Another program or a service only has to do this. `sound`: 16,000 numbers of two bytes for each second. `done`: hears how much of it is through, 0 to 1. */
export type Hears = { languages: string[]; needs(languages: string[]): File[]; hear(dir: string, sound: string, languages: string[], signal: AbortSignal, done: (part: number) => void): Promise<Said> }
/** Gets the sound of a file, an hour of it from `start` on, in seconds. False: it has none. A number: how long all of it is, in seconds, if that is known. `look`: gets stills of a video, one JPEG after the other in `to`. */
export type Opening = { needs: File[]; open(dir: string, from: string, to: string, signal: AbortSignal, start: number): Promise<boolean | number>; look(dir: string, from: string, to: string, signal: AbortSignal): Promise<Still[]> }
/** `first`: whether it is on until the owner says otherwise. The rest: others than the real ones, for tests. */
export type Options = { first?: boolean; opens?: Opening; hears?: Hears }

/** A recording is heard an hour at a time, however long it is: loose, an hour of sound takes 115 MB. In seconds, and in bytes for each second. */
const hour = 3600, second = 32_000
/** What a model gets of a video together: about 8,000 tokens, at 750 points for each. */
const stills = { side: 768, points: 8000 * 750 }
/** A program that says nothing for so long hangs. */
const stillMs = 5 * 60_000

/** Runs one of the programs beside this file. `reads`, `writes`: all that it can reach. `take`: gets each line that it gives. */
async function run(name: string, asked: Opens | Listens, reads: string[], writes: string[], signal: AbortSignal, take: (line: unknown) => void): Promise<void> {
  signal.throwIfAborted()
  const code = fs.realpathSync(fileURLToPath(new URL(name, import.meta.url))), { promise, resolve, reject } = Promise.withResolvers<void>()
  const child = spawn(process.execPath, ["--permission", "--no-warnings", "--allow-worker", ...[code, ...reads].map((f) => `--allow-fs-read=${f}`), ...writes.map((f) => `--allow-fs-write=${f}`), "--disallow-code-generation-from-strings", code, JSON.stringify(asked)], { env: {}, stdio: ["ignore", "pipe", "ignore"], windowsHide: true })
  let why: unknown, rest = ""
  const end = (e: unknown) => { why ??= e; child.kill("SIGKILL") }, stop = () => end(signal.reason), still = setTimeout(() => end(new Error("It hangs")), stillMs)
  child.on("spawn", () => { try { os.setPriority(child.pid!, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* then it runs like the rest */ } })
  signal.addEventListener("abort", stop, { once: true })
  child.stdout.setEncoding("utf8").on("data", (s: string) => {
    still.refresh()
    const lines = (rest + s).split("\n")
    rest = lines.pop()!
    try { for (const l of lines) take(JSON.parse(l)) } catch (e) { end(e) }
  })
  child.on("error", (e) => { why ??= e })
  child.on("close", (status) => {
    clearTimeout(still)
    signal.removeEventListener("abort", stop)
    if (why === undefined && status === 0) resolve()
    else reject(why ?? new Error(`${name} ended with ${status}`))
  })
  return promise
}

function opened(dir: string, from: string, to: string, what: { start: number; seconds: number } | { stills: typeof stills }, signal: AbortSignal, take: (line: unknown) => void): Promise<void> {
  const decoder = { code: path.join(dir, "ffmpeg-core.js"), program: path.join(dir, "ffmpeg-core.wasm") }
  return run("./open.ts", { decoder, from, to, ...what }, [decoder.code, decoder.program, from, to], [to], signal, take)
}
const opens: Opening = {
  needs: opening,
  async open(dir, from, to, signal, start) {
    let said: { ok?: boolean; silent?: boolean; long?: number } = {}
    await opened(dir, from, to, { start, seconds: hour }, signal, (l) => { said = l as typeof said })
    if (!said.ok && !said.silent) throw new Refused("Its sound couldn't be opened, so your bot can't know what is said in it.")
    return said.ok === true && (said.long ?? true)
  },
  async look(dir, from, to, signal) {
    const all: Still[] = []
    await opened(dir, from, to, { stills }, signal, (l) => { if ("at" in (l as object)) all.push(l as Still) })
    return all
  },
}
const packOf = (language: string): Pack | undefined => packsOfSpeech.find((p) => p.languages.includes(language))
const hears: Hears = {
  languages: packsOfSpeech.flatMap((p) => p.languages),
  needs: (languages) => [...hearing, ...new Set(languages.flatMap((l) => packOf(l)?.file ?? []))],
  async hear(dir, sound, languages, signal, done) {
    const at = (name: string) => path.join(dir, name), said: Said = { lines: [] }, some = languages.map((code) => ({ code, pack: at(packOf(code)!.file.name) }))
    const programs = { one: at("tinyasr.wasm"), oneFast: at("tinyasr-relaxed.wasm"), many: at("tinyasr-mt.wasm"), manyFast: at("tinyasr-mt-relaxed.wasm") }
    await run("./listen.ts", { programs, voice: at("voice"), which: at("which"), languages: some, sound, threads: Math.min(4, Math.max(1, os.availableParallelism() - 1)) }, [...Object.values(programs), at("voice"), at("which"), ...some.map((s) => s.pack), sound], [], signal, (l) => {
      const h = l as Heard
      if ("language" in h) said.language = h.language
      else if ("done" in h) done(h.done)
      else said.lines.push(h)
    })
    return said
  },
}

type Job = { from: string; languages: string[]; first: boolean; signal: AbortSignal; done: (part: number) => void; /** Where stills go, if it is a video that has none yet, and what is done with them. */ look?: { to: string; took: (all: Still[]) => void } | undefined; end: PromiseWithResolvers<Said> }
/** `changed`: called when its state is another, apart from how far a download is. */
export function openHearing(server: Server, o: Options = {}, changed: () => void = () => {}) {
  const by = o.hears ?? hears, opener = o.opens ?? opens, dir = path.join(server.dir, "hearing"), stop = new AbortController()
  const on = () => server.setting("hearing", () => (o.first ? "on" : "off")) === "on"
  let off = new AbortController(), jobs: Job[] = [], busy: Promise<void> | undefined, fetching: { size: number; got: number } | undefined, problem: string | undefined

  const mine = (person: string): string[] => { const r = server.db.prepare("SELECT languages FROM speaks WHERE person = ?").get(person); return r ? (JSON.parse(r.languages as string) as string[]).filter((l) => by.languages.includes(l)) : [] }
  /** What of these isn't here yet. */
  async function get(all: File[], signal: AbortSignal): Promise<void> {
    fs.mkdirSync(dir, { recursive: true })
    const missing = all.filter((f) => !fs.existsSync(path.join(dir, f.name)))
    if (!missing.length) return
    const now = fetching = { size: missing.reduce((n, f) => n + f.size, 0), got: 0 }
    problem = undefined
    changed()
    try { for (const f of missing) await fetchInto(dir, f, signal, (n) => { now.got += n }) } catch (e) {
      signal.throwIfAborted()
      console.error(`What hearing needs couldn't be downloaded: ${(e as Error).message}`)
      throw new Refused(problem = "What Fenir needs to hear it couldn't be downloaded.")
    } finally { fetching = undefined; changed() }
  }
  async function work({ from, languages, first, signal, done, look }: Job): Promise<Said> {
    const all = AbortSignal.any([signal, off.signal, stop.signal]), at = fs.realpathSync(from), sound = `${at}.sound`
    await get([...opener.needs, ...by.needs(languages)], all)
    if (look) try { look.took(await opener.look(fs.realpathSync(dir), at, path.join(path.dirname(at), path.basename(look.to)), all)) } catch (e) {
      all.throwIfAborted()
      console.error(`No stills of a video: ${(e as Error).message}`) // what is said in it still counts
    }
    const said: Said = { lines: [] }
    for (let start = 0; ; start += hour) try {
      const long = await opener.open(fs.realpathSync(dir), at, sound, all, start)
      if (long === false) return said
      const size = fs.statSync(sound, { throwIfNoEntry: false })?.size ?? 0
      if (start && !size) return said
      const part = await by.hear(fs.realpathSync(dir), sound, said.language === undefined ? languages : [said.language], all, (n) => done(Math.min(1, (start + n * (size / second)) / Math.max(long === true ? 0 : long, start + size / second))))
      if (part.language !== undefined) said.language ??= part.language
      said.lines.push(...part.lines.map((l) => ({ ...l, at: l.at + start })))
      if (size < (hour - 1) * second) return said
      if (!first) for (let j; (j = jobs.find((j) => j.first));) { jobs = jobs.filter((x) => x !== j); await work(j).then(j.end.resolve, j.end.reject) } // who just said something doesn't wait for all of it
    } finally { fs.rmSync(sound, { force: true, maxRetries: 3, retryDelay: 50 }) }
  }
  /** One after the other. What somebody just said goes ahead of long recordings. */
  function next(): void {
    if (busy || !jobs.length) return
    const job = jobs.find((j) => j.first) ?? jobs[0]!
    jobs = jobs.filter((j) => j !== job)
    busy = work(job).then(job.end.resolve, job.end.reject).finally(() => { busy = undefined; next() })
  }

  return {
    on,
    /** `languages`: all that there are. `mine`: those that this person speaks, none until they said so. */
    state: (person: string): HearingState => ({ on: on(), languages: by.languages, mine: mine(person), ...(fetching ? { fetching: { size: fetching.size, got: Math.min(fetching.got, fetching.size) } } : {}), ...(problem === undefined ? {} : { problem }) }),
    /** What is said in a file. `first`: somebody waits for it. */
    hear(person: string, from: string, h: { language?: string | undefined; first: boolean; signal: AbortSignal; done: (part: number) => void; look?: Job["look"] }): Promise<Said> {
      const own = mine(person), end = Promise.withResolvers<Said>()
      jobs.push({ from, languages: h.language === undefined ? (own.length ? own : [by.languages[0]!]) : [h.language], first: h.first, signal: h.signal, done: h.done, look: h.look, end })
      next()
      return end.promise
    },
    speaks(person: string, languages: string[]): void {
      const some = [...new Set(languages)], wrong = some.find((l) => !by.languages.includes(l))
      if (wrong !== undefined) throw new Refused("Fenir doesn't know this language.")
      if (!some.length) throw new Refused("Choose at least one language.")
      server.db.prepare("INSERT INTO speaks (person, languages) VALUES (?, ?) ON CONFLICT DO UPDATE SET languages = excluded.languages").run(person, JSON.stringify(some))
      changed()
    },
    knows: (language: string): boolean => by.languages.includes(language),
    /** Off also deletes what was fetched. */
    async allow(person: string, yes: boolean): Promise<void> {
      if (server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change this.")
      server.changeSetting("hearing", yes ? "on" : "off")
      problem = undefined
      if (!yes) {
        off.abort(new Refused("Hearing was turned off."))
        off = new AbortController()
        for (const j of jobs) j.end.reject(new Refused("Hearing was turned off."))
        jobs = []
        await busy
        if (!on()) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      }
      changed()
    },
    async close(): Promise<void> { stop.abort(new Error("The server stopped")); for (const j of jobs) j.end.reject(stop.signal.reason); jobs = []; await busy },
  }
}
export type Hearing = ReturnType<typeof openHearing>
