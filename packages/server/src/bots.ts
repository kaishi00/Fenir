// A person's bots as they are saved: who each is, what it is for, and what was in those texts
// before. chats.ts calls these inside its transactions and tells the apps.
import { largestMoving, largestStill, most, personalities, type Bot, type Choice, type Look, type Version } from "@fenir/protocol"
import { nextN } from "./chats.ts"
import { Refused } from "./commands.ts"
import { looksSecret } from "./memory/secrets.ts"
import { NotFound, type Db } from "./storage.ts"

/** How many versions of a text are kept beside the one in use. */
const mostVersions = 20

export type Chosen = { account: string | null; model: string | null; effort: string | null; fast: number }
export const choiceOf = (r: Chosen): Choice | null => r.account === null ? null : { account: r.account, model: r.model!, ...(r.effort === null ? {} : { effort: r.effort as Choice["effort"] & {} }), ...(r.fast ? { fast: true } : {}) }
/** The other way round, in the order of `chosen`. */
export const cells = (c: Choice | null | undefined) => [c?.account ?? null, c?.model ?? null, c?.effort ?? null, Number(c?.fast ?? false)]
export const chosen = "account = ?, model = ?, effort = ?, fast = ?"

const saved = (c: Choice | null | undefined) => (c ? JSON.stringify(c) : null)

/** What a person can say of a bot. `taskModel`: null for that of each chat. */
export type About = { name?: string; personality?: string; instructions?: string; face?: Look | null; notices?: boolean; web?: boolean; browser?: boolean; commands?: Bot["commands"]; administers?: boolean; model?: Choice; taskModel?: Choice | null }
/** What the texts were when the person began to change them. */
export type Was = { personality?: string; instructions?: string }
export type BotRow = Chosen & { id: string; n: number; name: string; chat: string; created: number; personality: string; instructions: string; shape: string | null; color: string | null; notices: number; web: number; browser: number | null; browsed: number; commands: Bot["commands"] | null; administers: number; task_model: string | null; place: number | null; picture: string | null; moves: number; picture_color: string | null }

const rows = "SELECT b.*, c.id AS chat, p.id AS picture, p.moving IS NOT NULL AS moves, p.color AS picture_color FROM bots b JOIN chats c ON c.bot = b.id AND c.kind = 'bot-chat' LEFT JOIN bot_pictures p ON p.bot = b.id"
export const botOf = (r: BotRow): Bot => ({
  id: r.id, n: r.n, name: r.name, model: choiceOf(r), chat: r.chat, created: r.created, personality: r.personality, instructions: r.instructions,
  face: r.shape === null ? null : { shape: r.shape, color: r.color } as Look, ...(r.picture === null ? {} : { picture: { id: r.picture, moves: r.moves === 1, ...(r.picture_color === null ? {} : { color: r.picture_color }) } }), notices: r.notices === 1, web: r.web === 1, browser: r.browser !== 0, commands: r.commands ?? "contained", administers: r.administers === 1,
  ...(r.task_model === null ? {} : { taskModel: JSON.parse(r.task_model) as Choice }), ...(r.place === null ? {} : { place: r.place }),
})
export function findBot(db: Db, bot: string): BotRow {
  const row = db.prepare(`${rows} WHERE b.id = ?`).get(bot) as BotRow | undefined
  if (!row) throw new NotFound()
  return row
}
/** In the person's own order, and then the oldest first. */
export const allBots = (db: Db): BotRow[] => db.prepare(`${rows} ORDER BY b.place IS NULL, b.place, b.created, b.rowid`).all() as BotRow[]
/** Those that `order` doesn't name, such as one that another device just made, come after it as they stood. One that is gone is passed over. False if it changed nothing. */
export function orderBots(db: Db, order: string[]): boolean {
  const all = allBots(db), has = new Map(all.map((b) => [b.id, b])), put = db.prepare("UPDATE bots SET place = ?, n = ? WHERE id = ?")
  const moved = [...new Set([...order.filter((id) => has.has(id)), ...has.keys()])].map((id, place) => ({ id, place })).filter(({ id, place }) => has.get(id)!.place !== place)
  for (const { id, place } of moved) put.run(place, nextN(db), id)
  return moved.length > 0
}

function nameOf(x: string): string {
  const name = x.normalize("NFC").trim()
  if (!name || name.length > most.name || /[\p{Cc}\u2028\u2029]/u.test(name)) throw new Refused(`A bot's name is one line of 1 to ${most.name} characters.`)
  return name
}
const called = { personality: "A personality", instructions: "What a bot is for", profile: "What you write about yourself" }
export function textOf(field: keyof typeof called, x: string): string {
  return x.normalize("NFC").replace(/\r\n?/g, "\n").trim()
}

/** It would go to the model with every message. What was there before doesn't stand in the way of another change. */
export function withoutSecret(next: string, there = ""): string {
  if (next !== there && looksSecret(next)) throw new Refused("Something here looks like a password, a key or a card number. It would go to the model with every message, so take it out first. If it isn't one, put it in other words.")
  return next
}

/** Its Bot Chat has to be made with it. */
export function insertBot(db: Db, id: string, o: About & { name: string }, now: number): void {
  if (db.prepare("SELECT 1 FROM gone_bots WHERE bot = ?").get(id)) throw new Refused("This bot was deleted.")
  db.prepare("INSERT INTO bots (id, n, name, personality, instructions, shape, color, notices, web, browser, commands, administers, account, model, effort, fast, task_model, created, follows) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)")
    .run(id, nextN(db), nameOf(o.name), withoutSecret(textOf("personality", o.personality ?? "")), withoutSecret(textOf("instructions", o.instructions ?? "")), o.face?.shape ?? null, o.face?.color ?? null, Number(o.notices ?? true), Number(o.web ?? true), o.browser === undefined ? null : Number(o.browser), o.commands ?? null, Number(o.administers ?? false), ...cells(o.model), saved(o.taskModel), now)
}
/** What everyone's first bot is. */
export const first = { name: "Fenir", personality: personalities[0].text, face: { shape: "wolf", color: null } } as const satisfies About

/** Refuses a text if it was changed somewhere else since the person began. */
export function unchanged(field: keyof typeof called, now: string, was: string | undefined, next: string): void {
  if (was !== undefined && now !== next && now !== textOf(field, was)) throw new Refused("This was changed on another device meanwhile. Nothing is overwritten.")
}
/** Each takes the place of what is there. */
export function alterBot(db: Db, bot: string, o: About, now: number, was: Was = {}): void {
  const row = findBot(db, bot), face = o.face === undefined ? row : o.face
  const text = (field: "personality" | "instructions") => {
    if (o[field] === undefined) return row[field]
    const next = textOf(field, o[field])
    unchanged(field, row[field], was[field], next)
    withoutSecret(next, row[field])
    keep(db, field, bot, row[field], next, now)
    return next
  }
  db.prepare(`UPDATE bots SET n = ?, name = ?, personality = ?, instructions = ?, shape = ?, color = ?, notices = ?, web = ?, browser = ?, commands = ?, administers = ?, task_model = ?, ${chosen} WHERE id = ?`)
    .run(nextN(db), o.name === undefined ? row.name : nameOf(o.name), text("personality"), text("instructions"), face?.shape ?? null, face?.color ?? null, Number(o.notices ?? row.notices === 1), Number(o.web ?? row.web === 1), o.browser === undefined ? row.browser : Number(o.browser), o.commands ?? row.commands, Number(o.administers ?? row.administers === 1), o.taskModel === undefined ? row.task_model : saved(o.taskModel), ...cells(o.model ?? choiceOf(row)), bot)
  if (o.browser === false) db.prepare("UPDATE chats SET waits = 0 WHERE bot = ?").run(bot) // turned on again, it doesn't go on with what was before
}
/** What a picture is by its first bytes, and whether it moves. Undefined if it is none that every browser shows. */
function looks(b: Buffer): { type: string; moves: boolean } | undefined {
  const at = (from: number, to: number) => b.toString("latin1", from, to)
  if (at(0, 3) === "\xff\xd8\xff") return { type: "image/jpeg", moves: false }
  if (at(0, 8) === "\x89PNG\r\n\x1a\n") return { type: "image/png", moves: at(37, 41) === "acTL" }
  if (at(0, 4) === "RIFF" && at(8, 12) === "WEBP") return { type: "image/webp", moves: at(30, 34) === "ANIM" }
  return undefined
}
/** Each change has an ID that the app made. One that was done isn't done again, also if another device has changed it since. True if it is new. */
const isNew = (db: Db, bot: string, id: string): boolean => { findBot(db, bot); return db.prepare("INSERT OR IGNORE INTO bot_picture_changes (bot, id) VALUES (?, ?)").run(bot, id).changes > 0 }
/** Takes the place of the one before. False if it changed nothing. */
export function putPicture(db: Db, bot: string, { id, still, moving, color }: { id: string; still: Buffer; moving: Buffer | null; color: string | null }): boolean {
  if (still.length > largestStill || (moving && moving.length > largestMoving)) throw new Refused("This picture is too large for a bot.")
  if (looks(still)?.moves !== false || (moving && !looks(moving)?.moves)) throw new Refused("This can't be a bot's picture.")
  if (!isNew(db, bot, id)) return false
  db.prepare("INSERT OR REPLACE INTO bot_pictures (bot, id, still, moving, color) VALUES (?, ?, ?, ?, ?)").run(bot, id, still, moving, color)
  db.prepare("UPDATE bots SET n = ? WHERE id = ?").run(nextN(db), bot)
  return true
}
/** It has its face again. False if it changed nothing. */
export function dropPicture(db: Db, bot: string, id: string): boolean {
  if (!isNew(db, bot, id) || !db.prepare("DELETE FROM bot_pictures WHERE bot = ?").run(bot).changes) return false
  db.prepare("UPDATE bots SET n = ? WHERE id = ?").run(nextN(db), bot)
  return true
}
export function pictureOf(db: Db, bot: string, id: string, moving: boolean): { type: string; bytes: Buffer } {
  const bytes = db.prepare(`SELECT ${moving ? "moving" : "still"} AS bytes FROM bot_pictures WHERE bot = ? AND id = ?`).get(bot, id)?.bytes as Uint8Array | null | undefined
  if (!bytes) throw new NotFound()
  const b = Buffer.from(bytes)
  return { type: looks(b)!.type, bytes: b }
}
/** Throws if this one can't be deleted, or not by this name. */
export function mayDelete(db: Db, bot: string, name: string): void {
  if (nameOf(name) !== findBot(db, bot).name) throw new Refused("That isn't this bot's name. Nothing was deleted.")
  if (allBots(db).length === 1) throw new Refused("This is your only bot. Make another one first.")
}
/** With its chats and all else that is its own. Gives the chats there were. What its requests cost stays, without what was said. */
export function deleteBot(db: Db, bot: string, name: string): string[] {
  mayDelete(db, bot, name)
  const chats = db.prepare("DELETE FROM chats WHERE bot = ? RETURNING id").all(bot).map((c) => c.id as string)
  db.prepare("DELETE FROM bots WHERE id = ?").run(bot) // the rest goes with it
  db.prepare("UPDATE requests SET bot = NULL WHERE bot = ?").run(bot)
  db.prepare("INSERT INTO gone_bots (bot, n) VALUES (?, ?)").run(bot, nextN(db))
  return chats
}

/** Keeps a text that is about to be replaced. One that comes back later is kept once. */
export function keep(db: Db, field: keyof typeof called, bot: string | null, text: string, next: string, now: number): void {
  db.prepare("DELETE FROM versions WHERE field = ? AND bot IS ? AND text IN (?, ?)").run(field, bot, text, next)
  if (text && text !== next) db.prepare("INSERT INTO versions (bot, field, text, until) VALUES (?, ?, ?, ?)").run(bot, field, text, now)
  db.prepare("DELETE FROM versions WHERE field = ?1 AND bot IS ?2 AND nr NOT IN (SELECT nr FROM versions WHERE field = ?1 AND bot IS ?2 ORDER BY nr DESC LIMIT ?3)").run({ 1: field, 2: bot, 3: mostVersions })
}
/** The last one first. */
export const versionsOf = (db: Db, field: keyof typeof called, bot: string | null): Version[] =>
  db.prepare("SELECT text, until FROM versions WHERE field = ? AND bot IS ? ORDER BY nr DESC").all(field, bot).map((r) => ({ text: r.text as string, until: r.until as number }))
