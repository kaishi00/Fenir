// What is saved about telling people: the notices, in each person's own space, and their devices, in server.db.
// No answer is saved a second time here. A notice names its message.
import { randomUUID } from "node:crypto"
import type { State } from "@fenir/protocol"
import { fingerprint, NotFound, transaction, type Db, type Server } from "../storage.ts"
import { lastsMs, worth, type Why } from "./policy.ts"

/** Called where an answer ends, in the same transaction, so that neither is ever there without the other. A newer one of a chat takes the place of the one before. */
export function note(db: Db, message: string, ended: State, now: number): void {
  const why = worth(ended)
  if (!why) return
  db.prepare("DELETE FROM notices WHERE slot IS NULL AND chat = (SELECT chat FROM messages WHERE id = ?)").run(message)
  db.prepare("INSERT INTO notices (id, chat, message, why, created) SELECT ?, chat, id, ?, ? FROM messages WHERE id = ?").run(randomUUID(), why, now, message) // none if the chat was deleted
}

/** An answer that is still being written waits for the person, or not any more. */
export function unread(db: Db, message: string, waits: boolean, now: number): void {
  db.prepare("DELETE FROM notices WHERE message = ?").run(message)
  if (waits) db.prepare("INSERT INTO notices (id, chat, message, why, created) SELECT ?, chat, id, 'needs-you', ? FROM messages WHERE id = ?").run(randomUUID(), now, message)
}
/** A reminder came. It waits for nothing, and takes only the place of the one that the same reminder had before. */
export function noteReminder(db: Db, message: string, slot: string, now: number): void {
  noMore(db, slot)
  db.prepare("INSERT INTO notices (id, chat, message, why, created, slot) SELECT ?, chat, id, 'reminder', ?, ? FROM messages WHERE id = ?").run(randomUUID(), now, slot, message)
}
/** What nobody was told of yet stays unsaid. */
export const noMore = (db: Db, slot: string): void => { db.prepare("DELETE FROM notices WHERE slot = ?").run(slot) }

/** `at`: when its answer was made, which is also what a chat was read up to. */
export type Notice = { id: string; chat: string; slot: string | null; at: number; bot: string; why: Why; text: string; problem: string | null; created: number }
export type Delivery = { notice: string; chat: string; slot: string | null; device: string; tries: number; again: number }

/** Takes away what was read by now or is old. */
const clean = (db: Db, now: number): void => {
  db.prepare("DELETE FROM notices WHERE created <= ? OR EXISTS (SELECT 1 FROM chats c JOIN messages m ON m.chat = c.id WHERE c.id = notices.chat AND m.id = notices.message AND c.read >= m.created)").run(now - lastsMs)
}
/** Gives those that waited long enough, and are still news, to each device there is now. */
export const share = (db: Db, now: number, settleMs: number, devices: () => string[]): void => transaction(db, () => {
  clean(db, now)
  const before = now - settleMs, due = db.prepare("SELECT id FROM notices WHERE shared = 0 AND (created <= ? OR slot IS NOT NULL)").all(before)
  if (!due.length) return
  const all = devices()
  for (const { id } of due) for (const d of all) db.prepare("INSERT INTO deliveries (notice, device, tries, again) VALUES (?, ?, 0, 0)").run(id!, d)
  db.prepare("UPDATE notices SET shared = 1 WHERE shared = 0 AND (created <= ? OR slot IS NOT NULL)").run(before)
  drop(db)
})
/** Nobody is left to be told. */
const drop = (db: Db) => db.prepare("DELETE FROM notices WHERE shared = 1 AND NOT EXISTS (SELECT 1 FROM deliveries WHERE notice = notices.id)").run()
/** The first to go first. */
export const deliveries = (db: Db): Delivery[] => db.prepare("SELECT d.notice, n.chat, n.slot, d.device, d.tries, d.again FROM deliveries d JOIN notices n ON n.id = d.notice ORDER BY d.again, n.created").all() as Delivery[]
/** When the oldest that nobody was told of yet was made. */
export const waiting = (db: Db): number | undefined => (db.prepare("SELECT min(created) AS first FROM notices WHERE shared = 0").get()!.first ?? undefined) as number | undefined
export const notice = (db: Db, id: string): Notice | undefined => db.prepare(`
  SELECT n.id, n.chat, n.slot, m.created AS at, b.name AS bot, n.why, m.text, coalesce(m.problem, (SELECT title FROM approvals WHERE message = m.id AND answer IS NULL)) AS problem, n.created FROM notices n JOIN messages m ON m.id = n.message JOIN chats c ON c.id = n.chat JOIN bots b ON b.id = c.bot WHERE n.id = ?`).get(id) as Notice | undefined
export const over = (db: Db, d: Delivery): void => transaction(db, () => { db.prepare("DELETE FROM deliveries WHERE notice = ? AND device = ?").run(d.notice, d.device); drop(db) })
export const later = (db: Db, d: Delivery, again: number): void => { db.prepare("UPDATE deliveries SET tries = tries + 1, again = ? WHERE notice = ? AND device = ?").run(again, d.notice, d.device) }

export type Target = { id: string; session: string; transport: string; address: string; preview: boolean }
/** Each belongs to a session and goes with it, whoever ends that. An app makes its ID, so two people can have the same one. */
export function openTargets(server: Server, now: () => number) {
  const { db, secrets } = server, about = (person: string, id: string) => `notices/${person}/${id}`
  type Row = Omit<Target, "preview" | "address"> & { sealed: string; preview: number }
  return {
    /** An address is one browser's, so whoever is signed in there now has it alone. */
    put(person: string, t: Target): void {
      const mark = fingerprint(`${t.transport} ${t.address}`)
      transaction(db, () => {
        db.prepare("DELETE FROM targets WHERE fingerprint = ? OR (person = ? AND id = ?)").run(mark, person, t.id)
        db.prepare("INSERT INTO targets (id, person, session, transport, sealed, fingerprint, preview, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(t.id, person, t.session, t.transport, secrets.seal(t.address, about(person, t.id)), mark, t.preview ? 1 : 0, now())
      })
    },
    find(person: string, id: string): Target | undefined {
      const r = db.prepare("SELECT id, session, transport, sealed, preview FROM targets WHERE person = ? AND id = ?").get(person, id) as Row | undefined
      return r && { id: r.id, session: r.session, transport: r.transport, address: secrets.unseal(r.sealed, about(person, id)), preview: r.preview === 1 }
    },
    all: (person: string): string[] => db.prepare("SELECT id FROM targets WHERE person = ? ORDER BY created, rowid").all(person).map((r) => r.id as string),
    remove(person: string, id: string): void {
      if (!db.prepare("DELETE FROM targets WHERE person = ? AND id = ?").run(person, id).changes) throw new NotFound()
    },
    /** Its service says that this address is no more. The device may have a new one by now, and keeps that. */
    gone(person: string, t: Target): void {
      db.prepare("DELETE FROM targets WHERE person = ? AND id = ? AND fingerprint = ?").run(person, t.id, fingerprint(`${t.transport} ${t.address}`))
    },
  }
}
