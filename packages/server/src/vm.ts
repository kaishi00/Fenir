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
import { householdMade, householdSays, householdWanted, type Pairing } from "./pairing.ts"
import type { Server } from "./storage.ts"
import { openWeb } from "./web/settings.ts"

const lookMs = 500, idleMs = 600_000, longestWaitMs = 60_000, makeAgainMs = 300_000, endMs = 10_000

export function openVm(server: Server, pairing: Pairing, o: { idleMs?: number } = {}) {
  const file = path.join(server.dir, "household.json"), wanted = path.join(server.dir, householdWanted), there = fs.existsSync(file)
  let child: ChildProcess | undefined, looking: NodeJS.Timeout | undefined, closed = false, waitMs = 1000, notBefore = 0
  const wayOut = openWayOut(openHome({ networks: openWeb(server).home }))

  const words = (x: unknown) => list(x, "a program", (w) => text(w, "a word")), say = (what: string | undefined) => what === undefined
    ? server.db.prepare("DELETE FROM settings WHERE name = ?").run(householdSays) : server.db.prepare("INSERT INTO settings (name, value) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET value = ?2").run(householdSays, what)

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
      if (code === 0) { fs.writeFileSync(at, version); return void say(undefined) }
      say("This computer couldn't be made ready for the household. Fenir tries again in a few minutes, and its log says why.")
      notBefore = Date.now() + makeAgainMs
    }
    p.on("error", (e) => { console.error(`The household's machine can't be made: ${e.message}`); ended(1) })
    p.on("exit", ended)
    return false
  }

  function halt(stop: string[] | undefined, then: () => void): void {
    if (!stop?.[0]) return then()
    const s = spawn(stop[0], stop.slice(1), { windowsHide: true, stdio: ["ignore", "ignore", "inherit"], detached: closed })
    s.on("error", then)
    s.on("exit", then)
  }

  function run(owner: string, host: string, port: number): void {
    const how = object(JSON.parse(fs.readFileSync(file, "utf8")), "household.json")
    if (!made(how)) return
    const [program, ...rest] = words(how.start), stop = how.stop === undefined ? undefined : words(how.stop), begun = Date.now()
    const { secret } = pairing.local(owner, os.hostname(), "linux", "household")
    if (!program || !secret) return
    const p = child = spawn(program, rest, { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] })
    p.stdin.on("error", () => {})
    const doors = openDoors(lineOf(p.stdout, p.stdin), {
      who: (s) => { s.end(JSON.stringify({ secret, idleMs: o.idleMs ?? idleMs })) },
      server: leadsTo(() => ({ host: host.replace(/^\[|\]$/g, ""), port })),
      out: (s) => { wayOut.emit("connection", s) },
    })
    let over = false
    const ended = () => {
      if (over) return
      over = true
      doors.close()
      // What still runs in there has no line anymore. The next one says what became of it.
      const free = () => { if (child === p) child = undefined }
      halt(stop, free)
      if (closed || !fs.existsSync(wanted)) return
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
    /** `host` and `port`: where the server answers on this computer. */
    start(owner: string, host: string, port: number): void {
      if (!there || closed || looking) return
      pairing.local(owner, os.hostname(), "linux", "household")
      say(undefined)
      openCommands(server).lookAgain()
      // One that a server left behind when it was cut off would take its share of this computer until someone needs it.
      let free = !fs.existsSync(path.join(server.dir, householdMade))
      if (!free) halt(words(object(JSON.parse(fs.readFileSync(file, "utf8")), "household.json").stop ?? []), () => { free = true })
      looking = setInterval(() => { if (free && !child && Date.now() >= notBefore && fs.existsSync(wanted)) run(owner, host, port) }, lookMs)
      looking.unref()
    },
    close(): void {
      closed = true
      if (child && !child.stdin) return void child.kill() // it was being made, which the next server begins again
      clearInterval(looking)
      child?.stdin?.end()
      setTimeout(() => child?.kill("SIGKILL"), 1500).unref() // the server waits no longer than 3 seconds, and the machine has to be stopped before that
    },
  }
}
