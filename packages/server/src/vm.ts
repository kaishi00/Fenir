// The small Linux machine inside this Mac or PC, where everyone but the owner has their commands and browsers.
// It is there only while someone needs it. It has no network: its runner talks to the server and to the internet
// over one line, the input and output of the program that starts it, and the filter that keeps it out of the home
// is on this side. The installation says how it is started, in household.json.
import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { leadsTo, lineOf, openDoors, openHome, openWayOut } from "@fenir/home"
import { list, object, text } from "@fenir/protocol"
import { openCommands } from "./commands.ts"
import { householdWanted, type Pairing } from "./pairing.ts"
import type { Server } from "./storage.ts"
import { openWeb } from "./web/settings.ts"

const lookMs = 500, idleMs = 600_000, longestWaitMs = 60_000, endMs = 10_000

export function openVm(server: Server, pairing: Pairing, o: { idleMs?: number } = {}) {
  const file = path.join(server.dir, "household.json"), wanted = path.join(server.dir, householdWanted), there = fs.existsSync(file)
  let child: ChildProcess | undefined, looking: NodeJS.Timeout | undefined, closed = false, waitMs = 1000, notBefore = 0
  const wayOut = openWayOut(openHome({ networks: openWeb(server).home }))

  function run(owner: string, host: string, port: number): void {
    const how = object(JSON.parse(fs.readFileSync(file, "utf8")), "household.json"), words = (x: unknown) => list(x, "a program", (w) => text(w, "a word"))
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
      if (stop?.[0]) { const s = spawn(stop[0], stop.slice(1), { windowsHide: true, stdio: ["ignore", "ignore", "inherit"], detached: closed }); s.on("error", free); s.on("exit", free) } else free()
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
      openCommands(server).lookAgain()
      looking = setInterval(() => { if (!child && Date.now() >= notBefore && fs.existsSync(wanted)) run(owner, host, port) }, lookMs)
      looking.unref()
    },
    close(): void {
      closed = true
      clearInterval(looking)
      child?.stdin?.end()
      setTimeout(() => child?.kill("SIGKILL"), 1500).unref() // the server waits no longer than 3 seconds, and the machine has to be stopped before that
    },
  }
}
