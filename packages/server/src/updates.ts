// Keeps every open app current, over one connection for each. It holds the
// latest change of each thing and no history: a connection has a place, which is
// the last `n` it was sent, and gets what is newer. So catching
// up and staying current are the same thing, and nothing is missed between them.
import type { ServerResponse } from "node:http"
import type { Update } from "@fenir/protocol"
import type { Chats } from "./chats.ts"
import type { People, Session } from "./people.ts"
import type { Access, Server } from "./storage.ts"

/** With this many bytes waiting for a client, it gets nothing more until it has read them. */
const mostWaiting = 1 << 20
/** An app that missed more than this isn't sent it, because on a slow connection all that is new would wait behind it. */
const mostText = 1 << 18

type Connection = {
  res: ServerResponse; session: Session; allowed: () => boolean
  account: Access; at: number
  /** There is more to send than it has read. It gets the pieces of answers again once it has caught up. */
  behind: boolean
  /** It was already behind at the last look, and has read nothing since. */
  stuck: boolean
}

export function openUpdates(server: Server, people: People, chats: Chats, o: { lookEveryMs?: number; mostMissed?: number } = {}) {
  const connections = new Set<Connection>()
  const write = (c: Connection, u: Update, place = false) => c.res.write(`${place ? `id: ${chats.placeAt(c.account, c.at)}\n` : ""}data: ${JSON.stringify(u)}\n\n`)

  /** Sends what is newer than its place, as far as it reads along. */
  function send(c: Connection): void {
    for (let more; (more = chats.since(c.account, c.at)).length;) {
      for (const { n, update } of more) {
        if (c.res.writableLength > mostWaiting) { c.behind = true; return }
        c.at = n
        write(c, update, true)
      }
    }
    if (!c.behind) return
    c.behind = false
    for (const [message, { space, chat, text }] of chats.live) if (space === c.account.space) write(c, { kind: "text", chat, message, at: 0, text })
  }

  function close(c: Connection): void {
    connections.delete(c)
    c.res.destroy()
  }

  chats.onChange((space) => { for (const c of connections) if (c.account.space === space && !c.behind) send(c) })
  people.onEnd((s) => {
    for (const c of connections) if (c.session.id === s.id) close(c)
    tell("devices", s.person)
  })

  /** Without a person it is for everyone. */
  function tell(what: "me" | "devices" | "people" | "models" | "profile" | "memory" | "schedules" | "tasks" | "files" | "skills" | "web" | "repositories" | "machines" | "away" | "handing" | "events", person?: string): void {
    for (const c of connections) if (person === undefined || c.session.person === person) write(c, { kind: "changed", what })
  }

  /** What isn't in the list of changes, so an app that misses it asks for it when it connects again. */
  function say(person: string, u: Update): void {
    for (const c of connections) if (c.session.person === person) write(c, u)
  }

  const looking = setInterval(() => {
    for (const c of connections) {
      // Another program can have ended the session.
      if (c.res.writableLength > mostWaiting) c.behind = true
      if (!c.allowed() || (c.behind && c.stuck)) { close(c); continue }
      c.stuck = c.behind
      if (!c.behind) c.res.write(":\n\n") // so that nothing in between takes the connection for dead
    }
  }, o.lookEveryMs ?? 20_000)
  looking.unref()

  return {
    tell, say,
    /** The next piece of an answer that is being written. */
    text(space: string, u: Extract<Update, { kind: "text" }>): void {
      for (const c of connections) {
        if (c.account.space !== space || c.behind) continue
        if (c.res.writableLength > mostWaiting) c.behind = true
        else write(c, u)
      }
    },
    /** `after`: the place an app had before. `allowed`: whether its session still stands. */
    connect(res: ServerResponse, session: Session, allowed: () => boolean, after?: string): void {
      const account = server.access(session.person, server.personalSpace(session.person)), place = after === undefined ? undefined : chats.placeOf(account, after)
      const missed = place === undefined ? undefined : chats.missed(account, place), far = missed !== undefined && (missed.changes > (o.mostMissed ?? 200) || missed.text > mostText)
      const at = far ? undefined : place
      const c: Connection = { res, session, allowed, account, at: at ?? chats.at(account), behind: at !== undefined, stuck: false }
      connections.add(c)
      res.on("close", () => connections.delete(c))
      res.on("error", () => {}) // it closes too
      res.on("drain", () => { c.stuck = false; if (c.behind) send(c) })
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" })
      res.write("retry: 1000\n\n")
      if (place === undefined) return void write(c, { kind: after === undefined ? "start" : "start-over" }, true)
      if (far) write(c, { kind: "far-behind", ...chats.goneSince(account, place) }, true)
      // These have no place, so it may have missed one.
      for (const what of ["me", "devices", "people", "profile", "models", "memory", "schedules", "tasks", "files", "skills", "web", "repositories", "machines", "away", "handing", "events"] as const) write(c, { kind: "changed", what })
      if (!far) send(c)
    },
    close(): void {
      clearInterval(looking)
      for (const c of connections) close(c)
    },
  }
}
export type Updates = ReturnType<typeof openUpdates>
