// What is said in recordings, as text. It happens on this computer, in processes that reach neither the network nor
// anything of Fenir's: one opens the recording, and another one hears the plain sound. As many recordings at once as there is
// memory for, behind everything else that the computer does. What somebody just spoke waits for none. Everything works without it, and then a bot only gets a recording's name.
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { usualKeeps, type HearingState } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { fetchInto, type File } from "../fetched.ts"
import { whatFailed } from "../log.ts"
import type { Server } from "../storage.ts"
import { hearing, opening, packsOfSpeech, type Pack } from "./files.ts"
import type { Heard, Listens } from "./listen.ts"
import { freeMemory } from "./memory.ts"
import type { Opens, Still } from "./open.ts"

/** `text`: what was said from then on, in seconds. */
export type Line = { at: number; text: string }
/** `language`: none if nobody speaks. */
export type Said = { language?: string; lines: Line[] }
/** What hears. Another program or a service only has to do this. `sound`: 16,000 numbers of two bytes for each second. `done`: hears how much of it is through, 0 to 1. */
export type Hears = { languages: string[]; needs(languages: string[]): File[]; hear(dir: string, sound: string, languages: string[], signal: AbortSignal, done: (part: number) => void, shows?: () => void): Promise<Said> }
/** Gets the sound of a file, an hour of it from `start` on, in seconds. False: it has none. A number: how long all of it is, in seconds, if that is known. `look`: gets stills of a video, one JPEG after the other in `to`. `at`: these moments, in seconds, as one picture. `copy`: gets so many seconds of its sound from `start` on as an MP3, `soundBytes` for each, and says how many there were. `shows`: called once the program runs, since the free memory tells what it takes from then on. */
export type Opening = { needs: File[]; open(dir: string, from: string, to: string, signal: AbortSignal, start: number, shows?: () => void): Promise<boolean | number>; look(dir: string, from: string, to: string, signal: AbortSignal, at?: number[], shows?: () => void): Promise<Still[]>; copy(dir: string, from: string, to: string, signal: AbortSignal, start: number, seconds: number, shows?: () => void): Promise<number> }
/** `first`: whether it is on until the owner says otherwise. The rest: others than the real ones, for tests. `againMs`: until what failed is tried again, then twice as long each time. `wait`: how an answer's wait for the sound of its recordings ends by itself. `free`: how much memory there is, in bytes. */
export type Options = { first?: boolean; opens?: Opening; hears?: Hears; /** How long until a sound that waits for memory looks again. */ looksMs?: number; againMs?: number; wait?: (ms: number, signal: AbortSignal) => Promise<unknown>; free?: () => number }

/** A recording is heard an hour at a time, however long it is: loose, an hour of sound takes 115 MB. In seconds, and in bytes for each second. */
const hour = 3600, second = 32_000
/** What a model gets of a video together: about 8,000 tokens, at 750 points for each. */
const stills: { side: number; points: number; at?: number[] } = { side: 768, points: 8000 * 750 }
/** The longer side of one moment that a bot asks for, and of each if it asks for several. */
const closer = 1280, each = 512
/** What a recording's sound takes of a model's room where a provider counts it least, about 8,000 tokens, is this long, in seconds. A longer one goes as its words, and a bot hears what it asks for of it. */
export const alongMost = 800
/** Of an MP3 for models, for each second. Music is still music with it. */
export const soundBytes = 6000
/** One that hears gains little from more than four processors. */
const threads = Math.min(4, Math.max(1, os.availableParallelism() - 1))
/** With less memory free than this, a program can have failed because of that. And what one more recording takes, about 400 MB, shows only after a while. */
const roomy = 1e9, showsMs = 5000
/** A program that fails so often at the same part, each time with enough memory, will always fail there: it is the recording. */
const broken = 3
/** A program that says nothing for so long hangs. */
const stillMs = 5 * 60_000

/** What opens a recording ends with this when the disk is full. */
const noRoom = 75
/** What SQLite says when there is no room for what it writes. */
const fullDb = 13
/** What can't be because of the recording. It is tried again until it works. */
class Passes extends Error {}
/** It took too long, which a busy computer can do too. */
class Hangs extends Error {}
/** The same, and a bot that asked for it hears it. */
class NotHere extends Refused {}
const passes = (e: unknown): boolean => e instanceof Passes || e instanceof NotHere || (e as { errcode?: number }).errcode === fullDb || ["ENOSPC", "EDQUOT", "ENOMEM", "EMFILE", "ENFILE", "EAGAIN", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")

/** Runs one of the programs beside this file. `reads`, `writes`: all that it can reach. `take`: gets each line that it gives, except `ready`, which each says once it has loaded everything and made its first piece, and so has its memory (`shows`). */
export async function run(name: string, asked: Opens | Listens, reads: string[], writes: string[], signal: AbortSignal, take: (line: unknown) => void, shows?: () => void): Promise<void> {
  signal.throwIfAborted()
  const code = fs.realpathSync(fileURLToPath(new URL(name, import.meta.url))), { promise, resolve, reject } = Promise.withResolvers<void>()
  const child = spawn(process.execPath, ["--permission", "--no-warnings", "--allow-worker", ...[code, ...reads].map((f) => `--allow-fs-read=${f}`), ...writes.map((f) => `--allow-fs-write=${f}`), "--disallow-code-generation-from-strings", code, JSON.stringify(asked)], { env: {}, stdio: ["ignore", "pipe", "ignore"], windowsHide: true })
  let why: unknown, rest = ""
  const end = (e: unknown) => { why ??= e; child.kill("SIGKILL") }, stop = () => end(signal.reason), still = setTimeout(() => end(new Hangs("It hangs")), stillMs)
  child.on("spawn", () => { try { os.setPriority(child.pid!, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* then it runs like the rest */ } })
  signal.addEventListener("abort", stop, { once: true })
  child.stdout.setEncoding("utf8").on("data", (s: string) => {
    still.refresh()
    const lines = (rest + s).split("\n")
    rest = lines.pop()!
    try { for (const l of lines) { const x = JSON.parse(l); if (x.ready) shows?.(); else take(x) } } catch (e) { end(e) }
  })
  child.on("error", (e) => { why ??= e })
  child.on("close", (status, killed) => {
    clearTimeout(still)
    signal.removeEventListener("abort", stop)
    if (why === undefined && status === 0) resolve()
    else if (why === undefined && (status === noRoom || killed === "SIGKILL" || killed === "SIGTERM")) reject(new Passes(status === noRoom ? "The disk is full" : `${name} was ended by ${killed}`)) // as the system does when memory runs out
    else reject(why ?? new Error(`${name} ended with ${killed ?? status}`)) // one that crashes at a recording will again
  })
  return promise
}

function opened(dir: string, from: string, to: string, what: { start: number; seconds: number; small?: number } | { stills: typeof stills }, signal: AbortSignal, take: (line: unknown) => void, shows?: () => void): Promise<void> {
  const decoder = { code: path.join(dir, "ffmpeg-core.js"), program: path.join(dir, "ffmpeg-core.wasm") }
  return run("./open.ts", { decoder, from, to, noRoom, ...what }, [decoder.code, decoder.program, from, to], [to], signal, take, shows)
}
const opens: Opening = {
  needs: opening,
  async open(dir, from, to, signal, start, shows) {
    let said: { ok?: boolean; silent?: boolean; long?: number } = {}
    await opened(dir, from, to, { start, seconds: hour }, signal, (l) => { if (!("works" in (l as object))) said = l as typeof said }, shows)
    if (!said.ok && !said.silent) throw new Refused("Its sound couldn't be opened, so your bot can't know what is said in it.")
    return said.ok === true && (said.long ?? true)
  },
  async look(dir, from, to, signal, at, shows) {
    const all: Still[] = []
    await opened(dir, from, to, { stills: at ? { ...stills, side: at.length > 1 ? each : closer, at } : stills }, signal, (l) => { if ("at" in (l as object)) all.push(l as Still) }, shows)
    return all
  },
  async copy(dir, from, to, signal, start, seconds, shows) {
    let said: { ok?: boolean; silent?: boolean } = {}
    await opened(dir, from, to, { start, seconds, small: soundBytes }, signal, (l) => { if (!("works" in (l as object))) said = l as typeof said }, shows)
    if (!said.ok && !said.silent) throw new Refused("Its sound couldn't be opened.")
    return said.ok ? Math.min(seconds, fs.statSync(to).size / soundBytes) : 0 // the encoder fills its last piece up
  },
}
const packOf = (language: string): Pack | undefined => packsOfSpeech.find((p) => p.languages.includes(language))
const hears: Hears = {
  languages: packsOfSpeech.flatMap((p) => p.languages),
  needs: (languages) => [...hearing, ...new Set(languages.flatMap((l) => packOf(l)?.file ?? []))],
  async hear(dir, sound, languages, signal, done, shows) {
    const at = (name: string) => path.join(dir, name), said: Said = { lines: [] }, some = languages.map((code) => ({ code, pack: at(packOf(code)!.file.name) }))
    const programs = { one: at("tinyasr.wasm"), oneFast: at("tinyasr-relaxed.wasm"), many: at("tinyasr-mt.wasm"), manyFast: at("tinyasr-mt-relaxed.wasm") }
    await run("./listen.ts", { programs, voice: at("voice"), which: at("which"), languages: some, sound, threads }, [...Object.values(programs), at("voice"), at("which"), ...some.map((s) => s.pack), sound], [], signal, (l) => {
      const h = l as Heard
      if ("language" in h) said.language = h.language
      else if ("done" in h) done(h.done)
      else said.lines.push(h)
    }, shows)
    return said
  },
}

/** The sound of a recording that isn't too long, for models that hear. `to`: where it goes. `owed`: it is to be made, which is saved with the words at the latest. `took`: it is there, with so many seconds, or there is none. */
export type Copy = { to: string; owed: () => void; took: (seconds: number) => void }
type Job = {
  person: string; from: string; languages: string[]; first: boolean; signal: AbortSignal; done: (part: number) => void; later: (why: string | null) => void; end: PromiseWithResolvers<Said>
  /** Where stills go, if it is a video that has none yet, and what is done with them. */
  look?: { to: string; took: (all: Still[]) => void; stills?: Still[] } | undefined
  /** If it has none yet. */
  copy?: Copy | undefined
  /** How far it is, in seconds, and what was heard until there. `over`: that is all, and only has to be saved. */
  start: number; said: Said; over: boolean
  save: (said: Said) => Promise<void>
  /** How often this part of it failed, how often of these it may be because of the recording, and when it is tried again. */
  tries: number; bad: number; after: number
  /** What it needs couldn't be downloaded. */
  missing: boolean
}
/** `changed`: called when its state is another, apart from how far a download is. */
export function openHearing(server: Server, o: Options = {}, changed: () => void = () => {}) {
  const by = o.hears ?? hears, real = o.opens ?? opens, dir = path.join(server.dir, "hearing"), stop = new AbortController()
  const busy = new Map<Job, Promise<void>>()
  /** The sounds that are being made for models that hear, by their recording. Nothing waits for one but an answer of such a model. */
  const copies = new Map<string, Promise<void>>(), making = new Map<string, Set<Promise<unknown>>>(), /** Each until its try ends, which is what an answer waits for. */ attempts = new Map<string, PromiseWithResolvers<void>>()
  const keeps = () => JSON.parse(server.setting("hearing keeps", () => String(usualKeeps))) as number | null, owns = (person: string): void => { if (server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role !== "owner") throw new Refused("Only the owner can change this.") }
  const on = () => server.setting("hearing", () => (o.first ? "on" : "off")) === "on"
  const sounds = () => on() && server.setting("hearing sounds", () => "on") === "on"
  let off = new AbortController(), jobs: Job[] = [], timer: NodeJS.Timeout | undefined, more = -Infinity, gets: Promise<unknown> = Promise.resolve(), looking: Promise<unknown> = Promise.resolve(), fetching: { size: number; got: number } | undefined, problem: string | undefined

  const mine = (person: string): string[] => { const r = server.db.prepare("SELECT languages FROM speaks WHERE person = ?").get(person); return r ? (JSON.parse(r.languages as string) as string[]).filter((l) => by.languages.includes(l)) : [] }
  /** Saving how far it is can fail too, when the disk is full. Nothing else depends on it. */
  const shown = (f: () => void): void => { try { f() } catch (e) { console.error(`How far a recording is couldn't be saved: ${whatFailed(e)}`) } }
  /** Programs that only begin. How much memory is free says something again once they have theirs, after a second or so. */
  const loading = new Set<Promise<void>>()
  async function launched<T>(f: (shows: () => void) => Promise<T>): Promise<T> {
    const { promise, resolve } = Promise.withResolvers<void>(), shows = () => { loading.delete(promise); resolve() }
    loading.add(promise)
    try { return await f(shows) } finally { shows() }
  }
  const opener: Opening = {
    needs: real.needs,
    open: (dir, from, to, signal, start) => launched((shows) => real.open(dir, from, to, signal, start, shows)),
    look: (dir, from, to, signal, at) => launched((shows) => real.look(dir, from, to, signal, at, shows)),
    copy: (dir, from, to, signal, start, seconds) => launched((shows) => real.copy(dir, from, to, signal, start, seconds, shows)),
  }
  /** What of these isn't here yet. One after the other, since two can want the same. */
  const get = async (all: File[], signal: AbortSignal): Promise<void> => {
    fs.mkdirSync(dir, { recursive: true })
    if (all.every((f) => fs.existsSync(path.join(dir, f.name)))) return // it waits for no other download
    const mine = gets.then(() => bring(all, signal)); gets = mine.catch(() => {})
    return mine
  }
  async function bring(all: File[], signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const missing = all.filter((f) => !fs.existsSync(path.join(dir, f.name)))
    if (!missing.length) return
    const now = fetching = { size: missing.reduce((n, f) => n + f.size, 0), got: 0 }
    problem = undefined
    changed()
    try { for (const f of missing) await fetchInto(dir, f, signal, (n) => { now.got += n }) } catch (e) {
      signal.throwIfAborted()
      console.error(`What hearing needs couldn't be downloaded: ${(e as Error).message}`)
      problem = "What Fenir needs to hear recordings couldn't be downloaded. It tries again by itself."
      throw new NotHere("What Fenir needs for that couldn't be downloaded. Try it again later.")
    } finally { fetching = undefined; changed() }
    for (const j of jobs) if (!j.bad) j.after = 0 // what was missing may be here now
  }
  /** Whether a part of it failed because of the recording. Else it is tried again. */
  const isBroken = (job: Job, e: unknown): boolean => !passes(e) && (o.free ?? freeMemory)() >= roomy && ++job.bad >= broken
  /** What was made of a recording is kept until it is saved. That it couldn't be says nothing about the recording. */
  const unsaved = (e: unknown): unknown => e instanceof Refused ? e : new Passes(`What was made of it isn't saved: ${whatFailed(e)}`)
  const saves = (f: () => void): void => { try { f() } catch (e) { throw unsaved(e) } }
  const sleep = (ms: number, signal: AbortSignal): Promise<unknown> => pause(ms, undefined, { ref: false, signal }).catch(() => {})
  /** Makes the sound for models that hear, beside everything else. They have the words without it, so nothing fails with it. `as`: the recording as others name it. What can pass is tried again, later each time. */
  function makes(copy: Copy, person: string, as: string, all: AbortSignal): void {
    const before = copies.get(as), first = Promise.withResolvers<void>(), its = making.getOrInsertComputed(person, () => new Set())
    let now = first, seconds: number | undefined
    const attempt = async (): Promise<void> => {
      if (seconds === undefined) {
        await get(opener.needs, all)
        const from = fs.realpathSync(as), to = path.join(path.dirname(from), path.basename(copy.to))
        // One for each person, and more as there is memory that no recording waits for. It takes no turn from those: words come first.
        for (;;) {
          all.throwIfAborted()
          const least = keeps()
          if (!its.size || least === null) break
          if (!loading.size && !jobs.some((j) => j.after <= Date.now()) && (o.free ?? freeMemory)() >= least * 1e6) break
          const over = new AbortController()
          await Promise.race([...its, ...loading, sleep(o.looksMs ?? showsMs, AbortSignal.any([all, over.signal]))]).finally(() => over.abort())
        }
        const made = opener.copy(fs.realpathSync(dir), from, to, all, 0, alongMost + 1), ends = made.catch(() => {}).then(() => { its.delete(ends) })
        its.add(ends) // in the same moment as the look, so that no other one begins for the same room
        seconds = await made
      }
      copy.took(seconds)
    }
    const whole = (async () => {
      await before // of the same one, which is heard anew
      for (let tries = 0; !all.aborted; tries++) {
        try { return await attempt() } catch (e) {
          if (all.aborted || !fs.existsSync(as)) return // the next start goes on, or it was deleted
          // Only the program's own word that it can't be opened ends it. Why one crashed isn't known, so that is tried again too.
          const never = e instanceof Refused && !passes(e)
          if (!tries || never) console.error(`A recording has no sound for models${never ? "" : " yet"}: ${whatFailed(e)}`)
          if (never) { seconds = 0; continue } // that there is none is saved too
          if (seconds && !fs.existsSync(copy.to)) seconds = undefined
        }
        now.resolve() // no answer waits for another try
        if (attempts.get(as) === now) attempts.delete(as)
        await sleep(Math.min((o.againMs ?? 30_000) * 2 ** tries, hour * 1000), all)
        attempts.set(as, now = Promise.withResolvers())
      }
    })().finally(() => { now.resolve(); if (attempts.get(as) === now) attempts.delete(as); if (copies.get(as) === whole) copies.delete(as) })
    attempts.set(as, first)
    copies.set(as, whole)
  }
  /** The next hour of it. True: that was the end. */
  async function part(job: Job, all: AbortSignal): Promise<boolean> {
    const { languages, done, look, start, said } = job, at = fs.realpathSync(job.from), sound = `${at}.sound`, needs = [...opener.needs, ...by.needs(languages)]
    const have = async (some: File[]) => { await get(some, all); if (job.missing) { job.missing = false; job.later(null) } }
    await have(look ? opener.needs : needs) // a video can be seen without the rest
    if (look) try { look.stills ??= await opener.look(fs.realpathSync(dir), at, path.join(path.dirname(at), path.basename(look.to)), all) } catch (e) {
      all.throwIfAborted()
      if (!isBroken(job, e)) throw new Passes(`No stills of a video: ${whatFailed(e)}`)
      console.error(`No stills of a video: ${whatFailed(e)}`) // what is said in it still counts
    }
    if (look?.stills) saves(() => look.took(look.stills!))
    if (look) job.bad = 0 // the sound has its own tries
    job.look = undefined
    try {
      const long = await opener.open(fs.realpathSync(dir), at, sound, all, start)
      if (long === false) return true
      const size = fs.statSync(sound, { throwIfNoEntry: false })?.size ?? 0
      if (start && !size) return true
      await have(needs)
      const total = long === true ? (size < (hour - 1) * second ? start + size / second : undefined) : Math.max(long, start + size / second) // of some nobody knows before their end
      if (job.copy && !start && total !== undefined && total <= alongMost) { // beside the hearing, since somebody may wait for what they just spoke
        try { job.copy.owed() } catch (e) { console.error(`That a sound is still to be made isn't saved yet: ${whatFailed(e)}`) }
        makes(job.copy, job.person, job.from, all)
      }
      job.copy = undefined
      const heard = await launched((shows) => by.hear(fs.realpathSync(dir), sound, said.language === undefined ? languages : [said.language], all, (n) => { if (total) done(Math.min(1, (start + n * (size / second)) / total)) }, shows))
      if (heard.language !== undefined) said.language ??= heard.language
      said.lines.push(...heard.lines.map((l) => ({ ...l, at: l.at + start })))
      job.start += hour
      return size < (hour - 1) * second
    } finally { fs.rmSync(sound, { force: true, maxRetries: 3, retryDelay: 50 }) }
  }
  async function turn(job: Job): Promise<void> {
    const all = AbortSignal.any([job.signal, off.signal, stop.signal])
    try {
      all.throwIfAborted()
      job.over ||= await part(job, all)
      all.throwIfAborted()
      if (job.over) try { await job.save(job.said) } catch (e) { throw unsaved(e) }
      else if (job.tries) job.later(null)
      job.tries = job.bad = 0
      if (job.over) job.end.resolve(job.said); else jobs.push(job) // behind the others, so that a long one holds nobody up
    } catch (e) {
      if (all.aborted || (e instanceof Refused && !passes(e))) return job.end.reject(all.aborted ? all.reason : e)
      if (isBroken(job, e)) return job.end.reject(e)
      job.missing = e instanceof NotHere
      if (!job.missing) console.error(`A recording couldn't be heard now: ${e instanceof Passes ? e.message : whatFailed(e)}`)
      job.later(job.missing ? problem! : "It couldn't be written out just now. Fenir tries again by itself.")
      job.after = Date.now() + Math.min((o.againMs ?? 30_000) * 2 ** job.tries++, hour * 1000)
      jobs.push(job)
    }
  }
  /** What somebody just spoke and waits for begins at once, and so does one recording of each person. The others begin as there is memory, as much as the owner says. */
  function next(): void {
    clearTimeout(timer)
    if (stop.signal.aborted) return // its database is closed
    let free: number | undefined
    const least = keeps(), now = Date.now(), own = (job: Job) => job.first || ![...busy.keys()].some((j) => !j.first && j.person === job.person)
    for (const job of jobs.filter((j) => j.after <= now)) {
      if (least !== null && !own(job)) {
        if (now - more < showsMs || (free ??= (o.free ?? freeMemory)()) < least * 1e6) continue
        more = now
      }
      jobs = jobs.filter((j) => j !== job)
      busy.set(job, turn(job).finally(() => { busy.delete(job); next() }))
    }
    const later = Math.min(...jobs.map((j) => (own(j) ? j.after : Math.max(j.after, now + showsMs))))
    if (later < Infinity) timer = setTimeout(next, Math.max(1, later - Date.now())).unref()
  }

  return {
    on,
    /** `languages`: all that there are. `mine`: those that this person speaks, none until they said so. */
    state: (person: string): HearingState => ({ on: on(), languages: by.languages, mine: mine(person), keeps: keeps(), sounds: server.setting("hearing sounds", () => "on") === "on", ...(fetching ? { fetching: { size: fetching.size, got: Math.min(fetching.got, fetching.size) } } : {}), ...(problem === undefined || ![...busy.keys(), ...jobs].some((j) => j.missing) ? {} : { problem }) }),
    /** What is said in a file. `first`: somebody waits for it. `copy`: gets its sound for models that hear. `later`: hears why it takes longer, and null once it goes on. `save`: keeps what was said, and is tried again like the rest. */
    hear(person: string, from: string, h: { language?: string | undefined; first: boolean; signal: AbortSignal; done: (part: number) => void; later: Job["later"]; look?: Job["look"]; copy?: Job["copy"]; save?: Job["save"] }): Promise<Said> {
      if (!on()) return Promise.reject(new Refused("Hearing was turned off."))
      const own = mine(person), end = Promise.withResolvers<Said>()
      const job: Job = { person, from, languages: h.language === undefined ? (own.length ? own : [by.languages.find((l) => l === "en") ?? by.languages[0]!]) : [h.language], first: h.first, signal: h.signal, done: (n) => shown(() => h.done(n)), later: (why) => shown(() => h.later(why)), save: h.save ?? (async () => {}), over: false, look: h.look, copy: h.copy, end, start: 0, said: { lines: [] }, tries: 0, bad: 0, after: 0, missing: false }
      jobs.push(job)
      h.signal.addEventListener("abort", () => { if (jobs.includes(job)) { jobs = jobs.filter((j) => j !== job); end.reject(h.signal.reason) } }, { once: true })
      next()
      return end.promise
    },
    /** One picture of these moments of a video, for a bot that wants to see more of it, in `to`. Beside what is heard, so that nobody waits for a long recording. */
    glance(from: string, to: string, at: number[], signal: AbortSignal): Promise<Still[]> {
      const mine = looking.catch(() => {}).then(async () => {
        const all = AbortSignal.any([signal, off.signal, stop.signal]), real = fs.realpathSync(from)
        await get(opener.needs, all)
        return await opener.look(fs.realpathSync(dir), real, path.join(path.dirname(real), path.basename(to)), all, at)
      })
      looking = mine
      return mine
    },
    /** So many seconds of a recording from `start` on, as an MP3 in `to`, for a bot that hears. Says how many there were. In turn with the looks. */
    listen(from: string, to: string, start: number, seconds: number, signal: AbortSignal): Promise<number> {
      const mine = looking.catch(() => {}).then(async () => {
        const all = AbortSignal.any([signal, off.signal, stop.signal]), real = fs.realpathSync(from)
        await get(opener.needs, all)
        return await opener.copy(fs.realpathSync(dir), real, path.join(path.dirname(real), path.basename(to)), all, start, seconds)
      })
      looking = mine
      return mine
    },
    /** Makes the sound of one whose words are there already, as after a start. */
    makes(person: string, from: string, copy: Copy, signal: AbortSignal): void { if (on() && !copies.has(from)) makes(copy, person, from, AbortSignal.any([signal, off.signal, stop.signal])) },
    /** Until the sound of these recordings is there, if it is being made. It takes a second for each three minutes. After a while their words go alone. */
    copying(from: string[]): Promise<unknown> | undefined {
      const all = from.flatMap((f) => attempts.get(f)?.promise ?? []), over = new AbortController()
      return all.length ? Promise.race([Promise.all(all), (o.wait ?? sleep)(10_000, over.signal)]).finally(() => over.abort()) : undefined
    },
    /** Whether models that hear get the sound of recordings too. */
    sounds,
    letSounds(person: string, yes: boolean): void {
      owns(person)
      server.changeSetting("hearing sounds", yes ? "on" : "off")
      changed()
    },
    speaks(person: string, languages: string[]): void {
      const some = [...new Set(languages)], wrong = some.find((l) => !by.languages.includes(l))
      if (wrong !== undefined) throw new Refused("Fenir doesn't know this language.")
      if (!some.length) throw new Refused("Choose at least one language.")
      server.db.prepare("INSERT INTO speaks (person, languages) VALUES (?, ?) ON CONFLICT DO UPDATE SET languages = excluded.languages").run(person, JSON.stringify(some))
      changed()
    },
    knows: (language: string): boolean => by.languages.includes(language),
    /** Null: as many at once as there are. */
    keep(person: string, mb: number | null): void {
      owns(person)
      server.changeSetting("hearing keeps", JSON.stringify(mb))
      changed()
      next()
    },
    /** Off also deletes what was fetched. */
    async allow(person: string, yes: boolean): Promise<void> {
      owns(person)
      server.changeSetting("hearing", yes ? "on" : "off")
      problem = undefined
      if (!yes) {
        off.abort(new Refused("Hearing was turned off."))
        off = new AbortController()
        for (const j of jobs) j.end.reject(new Refused("Hearing was turned off."))
        jobs = []
        await Promise.all([...busy.values(), ...copies.values()])
        await looking.catch(() => {})
        if (!on()) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      }
      changed()
    },
    async close(): Promise<void> { stop.abort(new Error("The server stopped")); clearTimeout(timer); for (const j of jobs) j.end.reject(stop.signal.reason); jobs = []; await Promise.all([...busy.values(), ...copies.values()]); await looking.catch(() => {}) },
  }
}
export type Hearing = ReturnType<typeof openHearing>
