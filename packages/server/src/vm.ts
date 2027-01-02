// The small Linux machine inside this Mac or PC, where everyone but the owner has their commands and browsers.
// It is there only while someone needs it. It has no network: its runner talks to the server and to the internet
// over one line, the input and output of the program that starts it, and the filter that keeps it out of the home
// is on this side. household.json says how it is started, and how it is made when someone first needs it.
import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { leadsTo, lineOf, openDoors, openHome, openWayOut } from "@fenir/home"
import { list, object, text } from "@fenir/protocol"
import { openCommands } from "./commands.ts"
import { householdMade, householdWanted, type Pairing } from "./pairing.ts"
import type { Server } from "./storage.ts"
import { openWeb } from "./web/settings.ts"

const lookMs = 500, idleMs = 600_000, longestWaitMs = 60_000, haltMs = 120_000, makeAgainMs = 300_000, endMs = 10_000

export function openVm(server: Server, pairing: Pairing, o: { idleMs?: number; own?: () => string[] } = {}) {
  const file = path.join(server.dir, "household.json"), wanted = path.join(server.dir, householdWanted), there = fs.existsSync(file)
  let child: ChildProcess | undefined, looking: NodeJS.Timeout | undefined, closed = false, failed = false, waitMs = 1000, notBefore = 0
  const web = openWeb(server), wayOut = openWayOut(openHome({ networks: () => [...web.home(), ...o.own?.() ?? []] }))

  const words = (x: unknown) => list(x, "a program", (w) => text(w, "a word")), listeners: ((what?: string) => void)[] = [], say = (what?: string) => {
    try { for (const f of listeners) f(what) } catch (e) { console.error(`Why the household waits can't be saved: ${(e as Error).message}`) }
  }
  const plan = () => object(JSON.parse(fs.readFileSync(file, "utf8")), "household.json"), stopOf = (how: Record<string, unknown>) => how.stop === undefined ? undefined : words(how.stop)
  /** It isn't there now, however short ago it was heard from. */
  const away = () => { server.db.prepare("UPDATE runners SET seen = NULL WHERE kind = 'household'").run() }

  /** Makes it, or updates what is in it, if this `version` of the program hasn't yet. False if it did that, or tries to. */
  function made(how: Record<string, unknown>): boolean {
    const version = text(how.version, "version"), at = path.join(server.dir, householdMade)
    if (how.make === undefined || (fs.existsSync(at) && fs.readFileSync(at, "utf8") === version)) return true
    const [program, ...rest] = words(how.make), p = child = spawn(program!, rest, { windowsHide: true, stdio: ["ignore", "inherit", "inherit"] })
    say(`Fenir is getting this computer ready for the household${fs.existsSync(at) ? " again, after an update" : ". The first time takes some minutes"}.`)
    const ended = (code: number | null) => {
      if (child !== p) return
      child = undefined
      if (closed) return
      if (code === 0) try { fs.writeFileSync(at, version); return say() } catch (e) { console.error(`The household's machine is made, but not noted: ${(e as Error).message}`) }
      say("This computer couldn't be made ready for the household. Fenir tries again in a few minutes, and its log says why.")
      failed = true
      notBefore = Date.now() + makeAgainMs
    }
    p.on("error", (e) => { console.error(`The household's machine can't be made: ${e.message}`); ended(1) })
    p.on("exit", ended)
    return false
  }

  function halt(stop: string[] | undefined, then: () => void): void {
    if (!stop?.[0]) return then()
    const s = spawn(stop[0], stop.slice(1), { windowsHide: true, stdio: ["ignore", "ignore", "inherit"], detached: closed, ...(closed ? {} : { timeout: haltMs, killSignal: "SIGKILL" as const }) })
    s.on("error", then)
    s.on("exit", (_, signal) => { if (signal) console.error("Stopping the household's machine took too long. Fenir goes on without waiting"); then() })
  }

  function run(owner: string, host: string, port: number): void {
    const how = plan()
    if (!made(how)) return
    const [program, ...rest] = words(how.start), stop = stopOf(how), begun = Date.now()
    const { secret } = pairing.local(owner, os.hostname(), "linux", "household")
    if (!program || !secret) return
    const p = child = spawn(program, rest, { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] })
    p.stdin.on("error", () => {})
    const doors = openDoors(lineOf(p.stdout, p.stdin), {
      who: (s) => { s.end(JSON.stringify({ secret, idleMs: o.idleMs ?? idleMs })) },
      server: leadsTo(() => ({ host: host.replace(/^\[|\]$/g, ""), port })),
      out: (s) => { wayOut.emit("connection", s) },
      free: (s) => { const { bavail, bsize } = fs.statfsSync(server.dir); s.end(String(bavail * bsize)) },
    })
    let over = false
    const ended = () => {
      if (over) return
      over = true
      doors.close()
      // What still runs in there has no line anymore. The next one says what became of it.
      const free = () => { if (child === p) child = undefined }
      halt(stop, free)
      if (closed) return
      away()
      openCommands(server).lookAgain() // it can have ended in the middle of something
      if (!fs.existsSync(wanted)) return
      if (Date.now() - begun > longestWaitMs) waitMs = 1000
      console.error(`Commands for the household stopped working. Trying again in ${waitMs / 1000} s`)
      notBefore = Date.now() + waitMs
      waitMs = Math.min(waitMs * 2, longestWaitMs)
    }
    p.on("error", (e) => { console.error(`The household's machine can't be started: ${e.message}`); ended() })
    p.on("exit", ended)
    void doors.ended.then(() => { if (!over) { p.stdin.end(); setTimeout(() => p.kill("SIGKILL"), endMs).unref() } })
  }

  return {
    /** Whether this installation has one. */
    there,
    /** Called with why the household's commands wait, and with nothing once they don't. */
    onSay(f: (what?: string) => void): void { listeners.push(f) },
    /** `host` and `port`: where the server answers on this computer. */
    start(owner: string, host: string, port: number): void {
      if (!there || closed || looking) return
      pairing.local(owner, os.hostname(), "linux", "household")
      say()
      away()
      openCommands(server).lookAgain()
      // One that a server left behind when it was cut off would take its share of this computer until someone needs it.
      let free = !fs.existsSync(path.join(server.dir, householdMade))
      if (!free) halt(stopOf(plan()), () => { free = true })
      looking = setInterval(() => {
        if (!free || child || Date.now() < notBefore) return
        // Whoever waited for it can have given up since.
        if (failed) { failed = false; say(); fs.rmSync(wanted, { force: true }); openCommands(server).lookAgain() }
        try { if (fs.existsSync(wanted)) run(owner, host, port) } catch (e) {
          console.error(`The household's machine can't be started: ${(e as Error).message}`)
          notBefore = Date.now() + makeAgainMs
        }
      }, lookMs)
      looking.unref()
    },
    close(): void {
      closed = true
      clearInterval(looking)
      if (child && !child.stdin) { child.kill(); return halt(stopOf(plan()), () => {}) } // it was being made, which the next server begins again. What that had started ends with the machine
      child?.stdin?.end()
      setTimeout(() => child?.kill("SIGKILL"), 1500).unref() // the server waits no longer than 3 seconds, and the machine has to be stopped before that
    },
  }
}
export type Vm = ReturnType<typeof openVm>
