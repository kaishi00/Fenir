// Where a person's models come from, but for plans they sign in to. An account
// is in its person's own space, and its key is sealed and never sent back.
import dns from "node:dns/promises"
import net from "node:net"
import os from "node:os"
import { EngineError, openEndpoint, providers, styles, tidyAddress, type Answer, type Asker, type AskRequest, type Endpoint, type Model, type Provider, type Style, type Wait } from "@fenir/engine"
import { planAccounts, type Account } from "@fenir/protocol"
import { Refused } from "./commands.ts"
import type { Shares } from "./shares.ts"
import { NotFound, transaction, type Access, type Db, type Role, type Server } from "./storage.ts"

/**
 * What an app sends. What is left out stays as it is, and so does an empty `key`, as from a field that was left alone. `key`: null takes it away.
 * `models`: null asks the address for its list. `pending`: null gives up on a new key.
 */
export type Given = { name?: string; provider?: Provider; address?: string; key?: string | null; models?: string[] | null; pending?: null }
export interface Accounts {
  list(a: Access): Account[]
  /** Tries it first, and saves nothing that is refused. A key whose provider doesn't answer is saved as pending. The same ID again gives back what was saved. */
  add(a: Access, id: string, kind: Account["kind"], given: Given, signal: AbortSignal): Promise<Account>
  /** What was there stays in use until the new one is known to work. A request that is running finishes with what it started with. */
  change(a: Access, id: string, given: Given, signal: AbortSignal): Promise<Account>
  /** Works at once: ends what is running with it. */
  remove(a: Access, id: string): void
  has(a: Access, id: string): boolean
  get(a: Access, id: string): Account
  /** Which models it has, asked anew. For names that were typed in, only what is known of them is. */
  asks(a: Access, id: string): Asker["models"] | undefined
  ask(a: Access, id: string, r: AskRequest): Promise<Answer | Wait>
  /** Undefined if the account is gone or can't say what a request took. */
  looksUp(a: Access, id: string): Asker["lookUp"]
  close(): void
}

type Pending = { pending: string | null; ending: string | null; why: string | null; tries: number; again: number | null }
type Row = Pending & { id: string; name: string; sealed: string | null; typed: number } & ({ kind: "address"; provider: Style; address: string } | { kind: "key"; provider: Provider; address: null })
const nothing: Pending = { pending: null, ending: null, why: null, tries: 0, again: null }
/** How long until a new key is tried again. The last one goes on. */
const pauses = [1, 5, 30, 60].map((minutes) => minutes * 60_000)
/** Whether a provider said no to the key itself. Anything else may pass: it is down, busy, or something is in between. */
const saysNo = (e: EngineError) => e.status !== undefined && e.status >= 400 && e.status < 500 && ![404, 408, 425, 429].includes(e.status)
export const wrongKey = (key: string) => (!/^[\x21-\x7e]{1,2000}$/.test(key) ? "That isn't a key. Check that you copied only the key." : key.includes("sk-ant-oat") ? "That is the sign-in of a Claude plan, not a key." : undefined)
/** What apps show of a key. The end of a short one would be most of it. */
export const endOf = (key: string) => (key.length >= 16 ? key.slice(-4) : "")

/** The person's role. Throws if this isn't their own space, the only one that holds accounts. */
export function roleAtHome(server: Server, a: Access): Role {
  const p = server.db.prepare("SELECT role, space FROM people WHERE id = ?").get(a.person)
  server.space(a)
  if (p?.space !== a.space) throw new Refused("A model account works only in the person's own space.")
  return p.role as Role
}

export const savedList = (db: Db, account: string): Model[] | undefined => {
  const row = db.prepare("SELECT models FROM lists WHERE account = ?").get(account)
  return row && JSON.parse(row.models as string) as Model[]
}
/** Whether it differs from the one before. */
export function saveList(db: Db, account: string, models: Model[]): boolean {
  return db.prepare("INSERT INTO lists (account, models) VALUES (?, ?) ON CONFLICT DO UPDATE SET models = excluded.models WHERE models <> excluded.models").run(account, JSON.stringify(models)).changes > 0
}

/** Every address of this computer, by which it could reach itself. */
function ownAddresses(): net.BlockList {
  const own = new net.BlockList()
  own.addSubnet("127.0.0.0", 8)
  for (const ip of ["0.0.0.0", "::", "::1", ...Object.values(os.networkInterfaces()).flatMap((all) => all!.map((i) => i.address))]) own.addAddress(ip, net.isIPv6(ip) ? "ipv6" : "ipv4")
  return own
}

/** `port`: where this server listens. `providers`: where one is reached, if not at its own address. `changed`: a new key was tried again. */
export function openAccounts(server: Server, shares: Shares, o: {
  port?: () => number | undefined; quietMs?: number; listMs?: number; now?: () => number
  providers?: Partial<Record<Provider, string>>; tryAgainMs?: number[]; changed?: (a: Access, id: string) => void
} = {}): Accounts {
  const now = o.now ?? Date.now, waits = o.tryAgainMs ?? pauses, closing = new AbortController()
  /** The next try of each new key, by account. */
  const timers = new Map<string, NodeJS.Timeout>(), trying = new Set<string>()
  /** What is being asked now, by account. */
  const asking = new Map<string, Set<AbortController>>()
  const about = (a: Access, id: string) => `account/${a.space}/${id}`
  const find = (a: Access, id: string) => { roleAtHome(server, a); return server.space(a).prepare("SELECT * FROM accounts WHERE id = ?").get(id) as Row | undefined }
  const get = (a: Access, id: string): Row => find(a, id) ?? (() => { throw new NotFound() })()

  async function check(url: URL): Promise<void> {
    if (Number(url.port || (url.protocol === "https:" ? 443 : 80)) !== o.port?.()) return
    const own = ownAddresses(), ips = await dns.lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true }).catch(() => [])
    if (ips.some((ip) => own.check(ip.address, ip.family === 6 ? "ipv6" : "ipv4"))) throw new EngineError("refused", "That is Fenir's own address. Use the one where the model runs.")
  }
  const keyOf = (a: Access, row: Row) => { if (row.sealed !== null) return server.secrets.unseal(row.sealed, about(a, row.id)) }
  function endpoint(row: Row, key: string | undefined): Endpoint {
    const to = { id: row.id, name: row.name, ...(key === undefined ? {} : { key }) }
    return row.kind === "key" ? { ...to, provider: row.provider, address: o.providers?.[row.provider] ?? providers[row.provider].address } : { ...to, style: row.provider, address: row.address, check }
  }
  function opened(a: Access, row: Row): string | undefined {
    if (row.kind === "key" && row.sealed === null) throw new EngineError("refused", `The key of ${row.name} hasn't worked yet.`)
    try { return keyOf(a, row) } catch { throw new EngineError("refused", `The key of ${row.name} can't be opened any more. Type it in again.`) }
  }
  const open = (a: Access, row: Row): Asker => openEndpoint(endpoint(row, opened(a, row)), o)
  /** All of it, for seeing whether it was changed. A list that nobody typed in changes by itself, and so does what is known of one that somebody did, and what the tries at a new key found. */
  function whole(a: Access, id: string): string {
    const { why: _, tries: __, again: ___, ...row } = get(a, id)
    return JSON.stringify([row, row.typed && savedList(server.space(a), id)!.map((m) => m.id)])
  }

  function shown(a: Access, row: Row): Account {
    let key: string | null = null
    if (row.sealed !== null) {
      key = ""
      try { key = endOf(keyOf(a, row)!) } catch {}
    }
    const { id, kind, provider, name, address } = row
    return {
      id, kind, provider, name, address, key, models: row.typed ? savedList(server.space(a), id)!.map((m) => m.id) : null,
      pending: row.why === null ? null : { key: row.ending!, why: row.why, again: row.again },
      share: shares.of(a, id),
    }
  }

  function save(db: Db, row: Row): void {
    db.prepare("UPDATE accounts SET provider = ?, name = ?, address = ?, sealed = ?, typed = ?, pending = ?, ending = ?, why = ?, tries = ?, again = ? WHERE id = ?")
      .run(row.provider, row.name, row.address, row.sealed, row.typed, row.pending, row.ending, row.why, row.tries, row.again, row.id)
  }
  const later = (tries: number) => ({ tries: tries + 1, again: now() + waits[Math.min(tries, waits.length - 1)]! })

  /** Sees to it that a new key is tried when its time comes, and not after it is gone. */
  function plan(a: Access, id: string): void {
    const at = about(a, id), row = find(a, id)
    clearTimeout(timers.get(at))
    timers.delete(at)
    if (closing.signal.aborted || !row?.pending || trying.has(at)) return // the one that is being tried now looks here when it is done
    // A clock that was set back doesn't put it off.
    const wait = Math.min(Math.max(0, row.again! - now()), waits.at(-1)!)
    timers.set(at, setTimeout(() => void tryAgain(a, id).catch((e: Error) => console.error(`A new key couldn't be tried: ${e.name}`)), wait).unref())
  }
  async function tryAgain(a: Access, id: string): Promise<void> {
    const at = about(a, id)
    trying.add(at)
    try { await tryNow(a, id) } finally {
      trying.delete(at)
      plan(a, id)
    }
  }
  async function tryNow(a: Access, id: string): Promise<void> {
    const was = find(a, id)
    if (!was?.pending) return
    let models: Model[] | undefined, next: Partial<Row>
    try {
      models = await openEndpoint(endpoint(was, server.secrets.unseal(was.pending, about(a, id))), o).models(closing.signal)
      next = { ...nothing, sealed: was.pending }
    } catch (e) {
      if (closing.signal.aborted) return
      const known = e instanceof EngineError, why = known ? e.message : "Something went wrong on the server."
      if (!known) console.error(`A new key couldn't be tried: ${(e as Error).name}`)
      next = known && saysNo(e) ? { ...nothing, ending: was.ending, why } : { ...later(was.tries), why }
    }
    if (closing.signal.aborted) return
    const db = server.space(a), done = transaction(db, () => {
      const row = find(a, id)
      if (row?.pending !== was.pending) return false // another one was typed in meanwhile, or none is wanted
      save(db, { ...row, ...next } as Row)
      if (models) saveList(db, id, models)
      return true
    })
    if (done) o.changed?.(a, id)
  }

  /** The same for a key at a provider. The one in use stays until the new one has worked. */
  async function triedKey(a: Access, id: string, was: Row | undefined, given: Given, signal: AbortSignal): Promise<{ row: Row; models?: Model[] }> {
    roleAtHome(server, a)
    if (given.address !== undefined || given.models !== undefined || (was && given.provider !== undefined && given.provider !== was.provider)) throw new Refused("Only the name and the key of this can be changed.")
    const provider = was?.provider ?? given.provider
    if (!provider) throw new Refused("Choose whose key it is.")
    const name = (given.name ?? was?.name ?? "").trim() || providers[provider].name
    if (name.length > 60) throw new Refused("This name is too long. Use 60 characters at most.")
    const row: Row = { ...nothing, sealed: null, typed: 0, ...was, id, kind: "key", provider, name, address: null, ...(given.pending === null ? nothing : {}) }
    if (was && (given.key === undefined || given.key?.trim() === "")) {
      if (was.sealed === null && was.pending !== null && given.pending === null) throw new Refused("This is its only key. Remove the account instead.")
      return { row }
    }
    const key = given.key?.trim()
    if (!key) throw new Refused("Type in the key.")
    const wrong = wrongKey(key)
    if (wrong) throw new Refused(wrong)
    const sealed = server.secrets.seal(key, about(a, id))
    try {
      const models = await openEndpoint(endpoint(row, key), o).models(signal)
      return { row: { ...row, ...nothing, sealed }, models }
    } catch (e) {
      signal.throwIfAborted()
      if (!(e instanceof EngineError) || saysNo(e)) throw e
      return { row: { ...row, pending: sealed, ending: endOf(key), why: e.message, ...later(0) } }
    }
  }

  /** Works out what an account becomes, and tries it unless only its name is new. */
  async function tried(a: Access, id: string, was: Row | undefined, given: Given, signal: AbortSignal): Promise<{ row: Row; models?: Model[] }> {
    if (roleAtHome(server, a) !== "owner") throw new Refused("Only the owner can add an address.")
    const provider = styles.find((s) => s === (given.provider ?? was?.provider ?? "openai"))
    if (!provider) throw new Refused("An address speaks OpenAI's or Anthropic's format.")
    const typedAddress = given.address ?? was?.address ?? "", address = tidyAddress(typedAddress, provider)
    if (!address) throw new Refused("That isn't an address. It looks like http://homeserver:11434.")
    const name = (given.name ?? was?.name ?? "").trim() || new URL(address).host
    if (name.length > 60) throw new Refused("This name is too long. Use 60 characters at most.")
    let key: string | undefined
    const same = given.key === undefined || (given.key !== null && !given.key.trim())
    if (same) {
      // Otherwise a key could be read by sending it somewhere else.
      if (was?.sealed && new URL(was.address!).origin !== new URL(address).origin) throw new Refused("This is another address, so type in its key again.")
    } else if (given.key) {
      key = given.key.trim()
      const wrong = wrongKey(key)
      if (wrong) throw new Refused(wrong)
    }
    const names = given.models === undefined ? undefined : given.models === null ? null : [...new Set(given.models.map((m) => m.trim()).filter(Boolean))]
    if (names && (!names.length || names.length > 200 || names.some((m) => m.length > 200))) throw new Refused("Type in the name of at least one model, and at most 200.")
    const typed = names === undefined ? !!was?.typed : names !== null
    const row: Row = {
      ...nothing, id, kind: "address", provider, name, address, typed: Number(typed),
      sealed: same ? was?.sealed ?? null : key === undefined ? null : server.secrets.seal(key, about(a, id)),
    }
    if (was && was.provider === provider && was.address === address && same && names === undefined) return { row }
    if (same && was) key = opened(a, was)
    let models: Model[] | undefined
    try { models = await openEndpoint(endpoint(row, key), o).models(signal) } catch (e) {
      if (!(typed && e instanceof EngineError && e.reason === "no-list")) throw e
    }
    if (!typed) {
      if (!models?.length) throw new Refused(`${name} has no models yet.`)
      return { row, models }
    }
    // Where it does have a list, that says more about those that were typed in.
    return { row, models: await openEndpoint(endpoint(row, key), o).knows((names ?? savedList(server.space(a), id)!.map((m) => m.id)).map((m) => models?.find((x) => x.id === m) ?? { id: m, name: m })) }
  }

  // Those that were waiting when the server stopped.
  for (const { id: person, space } of server.db.prepare("SELECT id, space FROM people").all() as { id: string; space: string }[]) {
    try {
      const a = server.access(person, space)
      for (const { id } of server.space(a).prepare("SELECT id FROM accounts WHERE pending IS NOT NULL").all()) plan(a, id as string)
    } catch (e) { console.error(`New keys can't be tried in one space: ${(e as Error).name}`) }
  }

  return {
    list(a) {
      roleAtHome(server, a)
      return (server.space(a).prepare("SELECT * FROM accounts ORDER BY created, rowid").all() as Row[]).map((row) => shown(a, row))
    },
    async add(a, id, kind, given, signal) {
      if ([...Object.values<string>(planAccounts), "stand-in"].includes(id)) throw new Refused("This ID belongs to something else.")
      const known = find(a, id)
      if (known) return shown(a, known)
      const { row, models } = await (kind === "key" ? triedKey : tried)(a, id, undefined, given, signal), db = server.space(a)
      transaction(db, () => {
        // The same one may have been sent twice at once.
        const { changes } = db.prepare("INSERT INTO accounts (id, kind, provider, name, address, sealed, typed, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
          .run(id, row.kind, row.provider, row.name, row.address, row.sealed, row.typed, now())
        if (!changes) return
        save(db, row)
        if (models) saveList(db, id, models)
      })
      plan(a, id)
      return shown(a, get(a, id))
    },
    async change(a, id, given, signal) {
      const was = get(a, id), before = whole(a, id), { row, models } = await (was.kind === "key" ? triedKey : tried)(a, id, was, given, signal), db = server.space(a)
      transaction(db, () => {
        if (whole(a, id) !== before) throw new Refused("This account was changed somewhere else meanwhile. Look at it again.")
        // It may have been tried again meanwhile.
        const is = get(a, id)
        save(db, row.pending !== null && row.pending === is.pending ? { ...row, why: is.why, tries: is.tries, again: is.again } : row)
        if (models) saveList(db, id, models)
      })
      plan(a, id)
      return shown(a, get(a, id))
    },
    remove(a, id) {
      const { name } = get(a, id), db = server.space(a)
      transaction(db, () => {
        db.prepare("DELETE FROM accounts WHERE id = ?").run(id)
        db.prepare("DELETE FROM lists WHERE account = ?").run(id)
      })
      plan(a, id)
      // Not refused: it may have been sent, and then it counts.
      for (const stop of asking.get(about(a, id)) ?? []) stop.abort(new EngineError("failed", `${name} was removed while this was being written.`))
    },
    has: (a, id) => find(a, id) !== undefined,
    get: (a, id) => shown(a, get(a, id)),
    asks(a, id) {
      const row = find(a, id)
      // The address isn't asked about names that were typed in, but the library may know more of them than it did.
      return row && (row.typed ? () => openEndpoint(endpoint(row, undefined), o).knows(savedList(server.space(a), id)!) : (signal) => open(a, row).models(signal))
    },
    looksUp(a, id) {
      const row = find(a, id)
      return row && open(a, row).lookUp
    },
    async ask(a, id, r) {
      const row = find(a, id)
      if (!row) throw new EngineError("unknown-model", "This model isn't there any more. Choose another one.")
      const engine = open(a, row), stop = new AbortController(), at = about(a, id), all = asking.get(at) ?? new Set()
      asking.set(at, all.add(stop))
      try { return await engine.ask({ ...r, signal: AbortSignal.any([r.signal, stop.signal]) }) } finally {
        all.delete(stop)
        if (!all.size && asking.get(at) === all) asking.delete(at)
      }
    },
    close() {
      closing.abort()
      for (const t of timers.values()) clearTimeout(t)
      timers.clear()
    },
  }
}
