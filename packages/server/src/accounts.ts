// Where a person's models come from, but for plans they sign in to. An account
// is in its person's own space, and its key is sealed and never sent back.
import dns from "node:dns/promises"
import net from "node:net"
import os from "node:os"
import { EngineError, openEndpoint, tidyAddress, type Answer, type Asker, type AskRequest, type Endpoint, type Model, type Style, type Wait } from "@fenir/engine"
import type { Account } from "@fenir/protocol"
import { Refused } from "./commands.ts"
import { NotFound, transaction, type Access, type Db, type Role, type Server } from "./storage.ts"

/** What an app sends. What is left out stays as it is. `key`: null takes it away. `models`: null asks the address for its list. */
/** An empty `key`, as from a field that was left alone, is left out too. */
export type Given = { name?: string; provider?: Style; address?: string; key?: string | null; models?: string[] | null }
export interface Accounts {
  list(a: Access): Account[]
  /** Tries the address first, and saves nothing if it doesn't work. The same ID again gives back what was saved. */
  add(a: Access, id: string, given: Given, signal: AbortSignal): Promise<Account>
  /** What was there stays in use until the new one is known to work. A request that is running finishes with what it started with. */
  change(a: Access, id: string, given: Given, signal: AbortSignal): Promise<Account>
  /** Works at once: ends what is running with it. */
  remove(a: Access, id: string): void
  /** Those that say themselves which models they have. */
  asks(a: Access, id: string): Asker["models"] | undefined
  ask(a: Access, id: string, r: AskRequest): Promise<Answer | Wait>
  /** Undefined if the account is gone or can't say what a request took. */
  looksUp(a: Access, id: string): Asker["lookUp"]
}

type Row = { id: string; kind: "address"; provider: Style; name: string; address: string; sealed: string | null; typed: number }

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

/** `port`: where this server listens. */
export function openAccounts(server: Server, o: { port?: () => number | undefined; quietMs?: number; listMs?: number; now?: () => number } = {}): Accounts {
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
  function endpoint(row: Omit<Row, "sealed">, key: string | undefined): Endpoint {
    return { id: row.id, name: row.name, style: row.provider, address: row.address, check, ...(key === undefined ? {} : { key }) }
  }
  function opened(a: Access, row: Row): string | undefined {
    try { return keyOf(a, row) } catch { throw new EngineError("refused", `The key of ${row.name} can't be opened any more. Type it in again.`) }
  }
  const open = (a: Access, row: Row): Asker => openEndpoint(endpoint(row, opened(a, row)), o)
  /** All of it, for seeing whether it was changed. A list that nobody typed in changes by itself. */
  const whole = (a: Access, id: string) => { const row = get(a, id); return JSON.stringify([row, row.typed && savedList(server.space(a), id)]) }

  function shown(a: Access, row: Row): Account {
    let key: string | null = null
    if (row.sealed !== null) {
      key = ""
      // The end of a short one would be most of it.
      try { const all = keyOf(a, row)!; if (all.length >= 16) key = all.slice(-4) } catch {}
    }
    const { id, kind, provider, name, address } = row
    return { id, kind, provider, name, address, key, models: row.typed ? savedList(server.space(a), id)!.map((m) => m.id) : null }
  }

  /** Works out what an account becomes, and tries it unless only its name is new. */
  async function tried(a: Access, id: string, was: Row | undefined, given: Given, signal: AbortSignal): Promise<{ row: Row; models?: Model[] }> {
    if (roleAtHome(server, a) !== "owner") throw new Refused("Only the owner can add an address.")
    const provider = given.provider ?? was?.provider ?? "openai"
    const typedAddress = given.address ?? was?.address ?? "", address = tidyAddress(typedAddress, provider)
    if (!address) throw new Refused("That isn't an address. It looks like http://homeserver:11434.")
    const name = (given.name ?? was?.name ?? "").trim() || new URL(address).host
    if (name.length > 60) throw new Refused("This name is too long. Use 60 characters at most.")
    let key: string | undefined
    const same = given.key === undefined || (given.key !== null && !given.key.trim())
    if (same) {
      // Otherwise a key could be read by sending it somewhere else.
      if (was?.sealed && new URL(was.address).origin !== new URL(address).origin) throw new Refused("This is another address, so type in its key again.")
    } else if (given.key) {
      key = given.key.trim()
      if (!/^[\x21-\x7e]{1,2000}$/.test(key)) throw new Refused("That isn't a key. Check that you copied only the key.")
      if (key.includes("sk-ant-oat")) throw new Refused("That is the sign-in of a Claude plan, not a key.")
    }
    const names = given.models === undefined ? undefined : given.models === null ? null : [...new Set(given.models.map((m) => m.trim()).filter(Boolean))]
    if (names && (!names.length || names.length > 200 || names.some((m) => m.length > 200))) throw new Refused("Type in the name of at least one model, and at most 200.")
    const typed = names === undefined ? !!was?.typed : names !== null
    const row: Row = {
      id, kind: "address", provider, name, address, typed: Number(typed),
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
    return { row, models: (names ?? savedList(server.space(a), id)!.map((m) => m.id)).map((m) => models?.find((x) => x.id === m) ?? { id: m, name: m }) }
  }

  return {
    list(a) {
      roleAtHome(server, a)
      return (server.space(a).prepare("SELECT * FROM accounts ORDER BY created, id").all() as Row[]).map((row) => shown(a, row))
    },
    async add(a, id, given, signal) {
      if (["chatgpt", "stand-in"].includes(id)) throw new Refused("This ID belongs to something else.")
      const known = find(a, id)
      if (known) return shown(a, known)
      const { row, models } = await tried(a, id, undefined, given, signal), db = server.space(a)
      transaction(db, () => {
        // The same one may have been sent twice at once.
        const { changes } = db.prepare("INSERT INTO accounts (id, kind, provider, name, address, sealed, typed, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
          .run(id, row.kind, row.provider, row.name, row.address, row.sealed, row.typed, (o.now ?? Date.now)())
        if (changes) saveList(db, id, models!)
      })
      return shown(a, get(a, id))
    },
    async change(a, id, given, signal) {
      const was = get(a, id), before = whole(a, id), { row, models } = await tried(a, id, was, given, signal), db = server.space(a)
      transaction(db, () => {
        if (whole(a, id) !== before) throw new Refused("This account was changed somewhere else meanwhile. Look at it again.")
        db.prepare("UPDATE accounts SET provider = ?, name = ?, address = ?, sealed = ?, typed = ? WHERE id = ?").run(row.provider, row.name, row.address, row.sealed, row.typed, id)
        if (models) saveList(db, id, models)
      })
      return shown(a, get(a, id))
    },
    remove(a, id) {
      const { name } = get(a, id), db = server.space(a)
      transaction(db, () => {
        db.prepare("DELETE FROM accounts WHERE id = ?").run(id)
        db.prepare("DELETE FROM lists WHERE account = ?").run(id)
      })
      // Not refused: it may have been sent, and then it counts.
      for (const stop of asking.get(about(a, id)) ?? []) stop.abort(new EngineError("failed", `${name} was removed while this was being written.`))
    },
    asks(a, id) {
      const row = find(a, id)
      return row && !row.typed ? (signal) => open(a, row).models(signal) : undefined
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
  }
}
