// What a bot's browser holds, so that it can go on somewhere else: sign-ins, what sites keep in it, and its tabs. Read
// out of one Chromium and put into another, whatever system each runs on. What can't be read stays behind: the Back
// list, what was typed but not sent, and keys that a site bound to this one.
import { constants } from "node:buffer"
import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { gunzipSync, gzipSync } from "node:zlib"
import type { BrowserContext, Page } from "./box.ts"
import type { KeptChat } from "./kept.ts"
import { NoBrowser } from "./place.ts"

/** How a site sees the computer of the person. Where the browser goes on, it says the same, since many sites end a sign-in that changes its computer. */
export type Like = { agent: string; platform: string; language: string; zone: string; about?: object }
export type Db = { name: string; version: number; stores: { name: string; keyPath: any; auto: boolean; indexes: any[] }[] }
type Row = [key: any, value: any]
/** What a site keeps, as it is written down, so that never more than a part of it is in memory: whose it is, with its local storage. Then each database, followed by parts of what its stores hold, by their number, and the last number that each of those gave that count. At the end, if some of it couldn't be read, that. */
export type SitePart = ["site", origin: string, local: Record<string, string>] | ["db", Db] | ["rows", store: number, Row[]] | ["counts", Record<number, number>] | ["lost"]
export type Cookie = Record<string, unknown> & { name: string; domain: string; path: string; secure: boolean; session: boolean; expires: number }
/** All but what sites keep. */
export type Rest = { cookies: Cookie[]; chats: Record<string, KeptChat>; like?: Like }
/** What a browser holds, as it travels: first the rest and then each site, in parts. `sum` changes when anything in it did. */
export type Copy = { rest: Rest; sites(): Iterable<Buffer>; sum: string; size: number }

export const packed = (x: unknown): Buffer => gzipSync(JSON.stringify(x))
export const open = <T>(b: Buffer): T => JSON.parse(gunzipSync(b, { maxOutputLength: constants.MAX_LENGTH }).toString()) as T
const headed = (b: Buffer): Buffer => { const head = Buffer.alloc(4); head.writeUInt32BE(b.length); return Buffer.concat([head, b]) }
/** How much of a copy goes in one piece. */
const pieceBytes = 1 << 20
/** A copy from its beginning to its end. */
export function* pieces({ rest, sites }: Pick<Copy, "rest" | "sites">): Generator<Buffer> {
  let some: Buffer[] = [], size = 0
  for (const b of (function* () { yield packed(rest); yield* sites() })()) {
    some.push(headed(b))
    if ((size += b.length + 4) < pieceBytes) continue
    const all = Buffer.concat(some)
    for (let at = 0; at < all.length; at += pieceBytes) yield all.subarray(at, at + pieceBytes)
    some = []
    size = 0
  }
  if (some.length) yield Buffer.concat(some)
}
/** `from` and `to`: the bytes of the file that it is about. */
function* partsOf(file: string, from = 0, to = Infinity): Generator<Buffer> {
  const fd = fs.openSync(file, "r")
  try {
    for (let at = from, end = Math.min(fs.fstatSync(fd).size, to); at < end;) {
      const next = (n: number) => { const b = Buffer.alloc(n); for (let has = 0, got; has < n; has += got) if (!(got = fs.readSync(fd, b, has, n - has, at + has))) throw new Error("This copy isn't whole"); at += n; return b }
      const n = at + 4 <= end ? next(4).readUInt32BE() : Infinity
      if (at + n > end) throw new Error("This copy isn't whole")
      yield next(n)
    }
  } finally { fs.closeSync(fd) }
}
export function restIn(file: string): Rest { for (const b of partsOf(file)) return open<Rest>(b); throw new Error("This copy isn't whole") }
export function* sitesIn(file: string): Generator<Buffer> { let first = true; for (const b of partsOf(file)) { if (!first) yield b; first = false } }
/** Where each site is in such a file. */
export function indexOf(file: string): [origin: string, parts: () => Iterable<Buffer>][] {
  const all: { origin: string; from: number; to: number }[] = []
  let at = 0, first = true
  for (const b of partsOf(file)) {
    const p = first ? undefined : open<SitePart>(b)
    if (p?.[0] === "site") all.push({ origin: p[1], from: at, to: at })
    at += b.length + 4
    if (p) all.at(-1)!.to = at
    first = false
  }
  return all.map(({ origin, from, to }) => [origin, () => partsOf(file, from, to)])
}

export class NoRoom extends NoBrowser {}
/** What sites keep, each in a file of its own in this folder. `isFull`: whether the disk has no more room for it. */
export function openSites(dir: string, isFull: () => boolean) {
  /** One that keeps nothing has no file. */
  const all = new Map<string, { sum: string; size: number } | undefined>(), at = (origin: string) => path.join(dir, `${createHash("sha256").update(origin).digest("hex")}.gz`)
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith(".gz")) { fs.rmSync(path.join(dir, f), { force: true }); continue } // one that wasn't finished
    const sum = createHash("sha256")
    let origin = "", size = 0
    for (const b of partsOf(path.join(dir, f))) { if (!size) origin = String(open<SitePart>(b)[1]); sum.update(b); size += b.length }
    all.set(origin, { sum: sum.digest("base64"), size })
  }
  const parts = (origin: string): Iterable<Buffer> => (all.get(origin) ? partsOf(at(origin)) : [])
  return {
    has: (origin: string) => all.has(origin),
    origins: () => [...all.keys()],
    parts,
    /** Writes one anew. What was there stays until `end`, and also if it isn't called. */
    begin(origin: string) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      const file = path.join(dir, randomUUID()), fd = fs.openSync(file, "w", 0o600)
      let size = 0, keeps = false, over = false, closed = false
      const close = () => { if (!closed) { closed = true; fs.closeSync(fd) } }
      const drop = () => { if (over) return; over = true; try { close() } finally { fs.rmSync(file, { force: true }) } }
      return {
        add(p: SitePart | Buffer): void {
          const x = Buffer.isBuffer(p) ? open<SitePart>(p) : p, b = headed(Buffer.isBuffer(p) ? p : packed(p))
          if (isFull()) { drop(); throw new NoRoom("The computer that this browser runs on has almost no room left on its disk.") }
          keeps ||= x[0] !== "site" || Object.keys(x[2]).length > 0
          for (let n = 0; n < b.length;) n += fs.writeSync(fd, b, n, b.length - n, size + n)
          size += b.length
        },
        /** How much there is, to go back to. */
        at: () => size,
        back(to: number): void { fs.ftruncateSync(fd, to); size = to },
        /** Leaves it as it was. After `end` it does nothing. */
        drop,
        end(): void {
          if (!keeps) { drop(); fs.rmSync(at(origin), { force: true }); all.set(origin, undefined); return }
          close()
          const sum = createHash("sha256")
          for (const b of partsOf(file)) sum.update(b)
          fs.renameSync(file, at(origin))
          over = true
          all.set(origin, { sum: sum.digest("base64"), size })
        },
      }
    },
    delete(origin: string): void { all.delete(origin); fs.rmSync(at(origin), { force: true }) },
    clear(): void { all.clear(); fs.rmSync(dir, { recursive: true, force: true }) },
    /** One as it is now, whatever becomes of it until `drop`. */
    hold(origin: string): { parts(): Iterable<Buffer>; drop(): void } | undefined {
      if (!all.get(origin)) return
      const file = path.join(dir, randomUUID())
      fs.copyFileSync(at(origin), file)
      return { parts: () => partsOf(file), drop: () => fs.rmSync(file, { force: true }) }
    },
    *packed(): Generator<Buffer> { for (const [origin, is] of [...all]) if (is) yield* partsOf(at(origin)) },
    sums: () => [...all].filter(([, is]) => is).map(([origin, is]) => [origin, is!.sum]),
    size: () => [...all.values()].reduce((n, is) => n + (is?.size ?? 0), 0),
  }
}
export type Sites = ReturnType<typeof openSites>
type Writing = ReturnType<Sites["begin"]>

const blank = "/__fenir"

/** In the page: its local storage, and what databases there are. */
const kept = async (): Promise<{ local: Record<string, string>; dbs: string[] }> => { const g = globalThis as any; return { local: { ...g.localStorage }, dbs: (await g.indexedDB.databases()).map((d: any) => d.name) } }
/** In the page: opens one to read. Undefined if its page is changing it just now. */
async function openDb(name: string): Promise<Db | undefined> {
  const g = globalThis as any, r = g.indexedDB.open(name)
  const db = await Promise.race([new Promise<any>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) }), new Promise<undefined>((ok) => setTimeout(ok, 2000))])
  if (!db) { r.onsuccess = () => r.result.close(); return }
  const names = [...db.objectStoreNames], f: { over: boolean; failed?: unknown; ask?: { run: (t: any, then: () => void) => void; no: (e: unknown) => void } | undefined; end: () => void; db: any } = g.fenirReads = { db, over: false, end: () => { f.over = true; db.close() } }
  db.onversionchange = () => { f.failed = new Error("The site changes it"); f.end() } // the site goes first
  if (names.length) {
    // All is read in one transaction, so that it is how it was at one moment, whatever the site writes meanwhile. One ends by itself once nothing is asked of it, so it is always asked something.
    const t = db.transaction(names), st = t.objectStore(names[0])
    const ends = () => { f.failed ??= t.error ?? new Error("It ended"); f.ask?.no(f.failed); f.ask = undefined }
    t.oncomplete = t.onabort = ends
    const turn = () => {
      const { ask } = f
      f.ask = undefined
      if (ask) ask.run(t, turn)
      else if (!f.over) st.getKey(0).onsuccess = turn
    }
    turn()
  }
  return { name, version: db.version, stores: names.map((s) => { const st = db.transaction(s).objectStore(s); return { name: s, keyPath: st.keyPath, auto: st.autoIncrement, indexes: [...st.indexNames].map((n) => { const i = st.index(n); return { name: n, keyPath: i.keyPath, unique: i.unique, multiEntry: i.multiEntry } }) } }) }
}
/** In the page: the next of a store's rows as JSON, until they are about that large. `lost`: one of them is of a kind that can't go anywhere else. */
async function readRows({ store, first, most }: { store: string; first: boolean; most: number }): Promise<{ rows: string; more: boolean; lost: boolean }> {
  const g = globalThis as any
  const base64 = (b: ArrayBuffer) => { const u = new Uint8Array(b); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s) }
  /** Whether a view grows and shrinks with its buffer. Nothing says so but trying it with a copy: without any of its bytes, such a one is empty, and any other one is out of bounds and refuses. */
  const follows = (v: any): boolean => {
    if (!v.buffer.resizable) return false
    const c = structuredClone(v), { buffer: b } = c
    if (!c.byteLength) { const some = c.byteOffset + (c.BYTES_PER_ELEMENT ?? 1); if (some > b.maxByteLength) return false; b.resize(some); return c.byteLength > 0 }
    b.resize(c.byteOffset)
    try { return c instanceof DataView ? c.byteLength === 0 : c.at(0) === undefined } catch { return false }
  }
  /** What JSON has stays as it is, and all else says with `$` what it is. An object that was there before is named by its number, in the order in which they come: so one that holds itself, or is there twice, stays so. */
  const plainly = () => {
    const seen = new Map<object, number>()
    const plain = async (v: any): Promise<any> => {
      if (v === undefined) return { $: "undefined" }
      if (typeof v === "bigint") return { $: "big", v: String(v) }
      if (typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0))) return { $: "num", v: Object.is(v, -0) ? "-0" : String(v) }
      if (v === null || typeof v !== "object") return v
      if (seen.has(v)) return { $: "ref", v: seen.get(v) }
      seen.set(v, seen.size)
      const some = async (all: Iterable<any>) => { const to = []; for (const x of all) to.push(await plain(x)); return to }
      const entries = async () => { const o: any = {}; for (const [k, x] of Object.entries(v)) Object.defineProperty(o, k, { value: await plain(x), enumerable: true }); return o }
      if (v instanceof Date) return { $: "date", v: await plain(v.getTime()) }
      if (g.CryptoKey && v instanceof g.CryptoKey) return { $: "key", v: await g.crypto.subtle.exportKey("jwk", v), a: v.algorithm, u: v.usages } // one that is bound to this browser refuses. A site without encryption has none.
      if (v instanceof RegExp) return { $: "pattern", v: v.source, f: v.flags }
      if (v instanceof g.DOMException) return { $: "gone", v: v.message, n: v.name }
      if (v instanceof Error) return { $: "error", c: v.name, v: v.message, s: v.stack, ...("cause" in v ? { w: await plain(v.cause) } : {}) }
      if (v instanceof String || v instanceof Number || v instanceof Boolean || v instanceof BigInt) return { $: "box", v: await plain(v.valueOf()) }
      if (v instanceof Blob) return { $: "blob", v: base64(await v.arrayBuffer()), t: v.type, ...(v instanceof File ? { n: v.name, m: v.lastModified } : {}) }
      if (v instanceof ArrayBuffer) return { $: "buf", v: base64(v), ...((v as any).resizable ? { max: (v as any).maxByteLength } : {}) }
      if (ArrayBuffer.isView(v)) return { $: "view", c: v.constructor.name, v: await plain(v.buffer), at: v.byteOffset, ...(follows(v) ? {} : { n: (v as any).length ?? v.byteLength }) }
      if (v instanceof Map) return { $: "map", v: await some([...v].flat()) }
      if (v instanceof Set) return { $: "set", v: await some(v) }
      if (v instanceof g.ImageData) return { $: "image", v: await plain(v.data), w: v.width, h: v.height, s: v.colorSpace, p: v.pixelFormat }
      for (const c of ["Rect", "Point", "Matrix", "Quad"]) for (const d of [`DOM${c}`, `DOM${c}ReadOnly`]) if (v.constructor === g[d]) return { $: "shape", c: d, f: `from${c}`, v: await plain(v.toJSON()) }
      if (Array.isArray(v)) return Object.keys(v).length === v.length && Object.keys(v).every((k, i) => k === String(i)) ? some(v) : { $: "list", n: v.length, v: await entries() }
      if (Object.getPrototypeOf(v) !== Object.prototype) throw new Error("It can't go anywhere else")
      const o = await entries()
      return "$" in v ? { $: "obj", v: o } : o
    }
    return plain
  }
  /** About how much of it there is. */
  const sized = (v: any, seen = new Set()): number => {
    if (typeof v === "string") return v.length
    if (v === null || typeof v !== "object" || seen.has(v)) return 8
    seen.add(v)
    if (v instanceof Blob) return v.size
    if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return v.byteLength
    return (v instanceof Map ? [...v].flat() : v instanceof Set ? [...v] : Object.entries(v).flat()).reduce((n: number, x: any) => n + sized(x, seen), 8)
  }
  const f = g.fenirReads, range = first ? undefined : g.IDBKeyRange.lowerBound(g.fenirAt, true)
  const { found, more } = await new Promise<{ found: [any, any][]; more: boolean }>((ok, no) => {
    if (f.failed) return no(f.failed)
    f.ask = { no, run: (t: any, then: () => void) => {
      const found: [any, any][] = [], r = t.objectStore(store).openCursor(range), end = (more: boolean) => { ok({ found, more }); then() }
      let size = 0
      r.onerror = () => no(r.error)
      r.onsuccess = () => {
        const c = r.result
        if (!c) return end(false)
        found.push([c.primaryKey, c.value])
        g.fenirAt = c.primaryKey
        try { size += sized([c.primaryKey, c.value]) } catch { size += most } // one that is nested too deeply
        if (size < most) c.continue()
        else end(true)
      }
    } }
  })
  const rows: Row[] = []
  let lost = false
  for (const [k, v] of found) try { rows.push([await plainly()(k), await plainly()(v)]) } catch { lost = true }
  return { rows: JSON.stringify(rows), more, lost }
}
/** In the page: the last number that stores gave which count by themselves. It is asked after everything was read, so what the site added meanwhile can only make it higher, and no number is ever given twice. */
async function countsOf(stores: string[]): Promise<Record<number, number>> {
  const f = (globalThis as any).fenirReads, all: Record<number, number> = {}
  if (f.failed) throw f.failed
  f.over = true // or nobody can add anything
  for (const [n, s] of stores.entries()) await new Promise<void>((ok, no) => {
    // Only whoever adds something is told, and that is taken back.
    const t = f.db.transaction(s, "readwrite"), st = t.objectStore(s)
    if (!st.autoIncrement) return ok()
    const r = st.keyPath === null ? st.add(undefined) : st.add({}) // neither is in any index, so it is never in the way of another
    r.onsuccess = () => { all[n] = r.result - 1; t.abort() }
    r.onerror = () => { if (r.error?.name === "ConstraintError") all[n] = 2 ** 53 } // it has none left
    t.onabort = () => (n in all ? ok() : no(t.error))
  })
  return all
}
/** In the page: has some of a database's rows ready for `fill`. */
async function addRows({ store, rows }: { store: number; rows: string }): Promise<void> {
  const g = globalThis as any, bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
  const really = () => {
    const seen: any[] = []
    const real = async (v: any): Promise<any> => {
      if (v === null || typeof v !== "object") return v
      switch (v.$) {
        case "undefined": return undefined
        case "big": return BigInt(v.v)
        case "num": return Number(v.v)
        case "ref": return seen[v.v]
      }
      const n = seen.push(undefined) - 1, is = <T>(x: T): T => (seen[n] = x)
      const into = async (to: any, all: any) => { for (const [k, x] of Object.entries(all)) Object.defineProperty(to, k, { value: await real(x), enumerable: true, writable: true, configurable: true }); return to }
      if (Array.isArray(v)) { const to: any[] = is([]); for (const x of v) to.push(await real(x)); return to }
      switch (v.$) {
        case "date": return is(new Date(await real(v.v)))
        case "pattern": return is(new RegExp(v.v, v.f))
        case "gone": return is(new g.DOMException(v.v, v.n))
        case "error": {
          const e = is(new (/^(Eval|Range|Reference|Syntax|Type|URI)Error$/.test(v.c) ? g[v.c] : Error)(v.v)), own = (k: string, value: unknown) => Object.defineProperty(e, k, { value, writable: true, configurable: true })
          own("stack", v.s)
          if ("w" in v) own("cause", await real(v.w))
          return e
        }
        case "box": return is(Object(await real(v.v)))
        case "key": return is(await g.crypto.subtle.importKey("jwk", v.v, v.a, true, v.u))
        case "blob": return is(v.n === undefined ? new Blob([bytes(v.v)], { type: v.t }) : new File([bytes(v.v)], v.n, { type: v.t, lastModified: v.m }))
        case "buf": { const b = bytes(v.v); if (v.max === undefined) return is(b.buffer); const to = is(new (ArrayBuffer as any)(b.length, { maxByteLength: v.max })); new Uint8Array(to).set(b); return to }
        case "view": return is(new g[v.c](await real(v.v), v.at, v.n))
        case "map": { const to = is(new Map()); for (let i = 0; i < v.v.length; i += 2) { const k = await real(v.v[i]); to.set(k, await real(v.v[i + 1])) } return to }
        case "set": { const to = is(new Set()); for (const x of v.v) to.add(await real(x)); return to }
        case "image": return is(new g.ImageData(await real(v.v), v.w, v.h, { colorSpace: v.s, ...(v.p ? { pixelFormat: v.p } : {}) }))
        case "shape": return is(g[v.c][v.f](await real(v.v)))
        case "list": { const to = is([] as any[]); await into(to, v.v); to.length = v.n; return to }
        case "obj": v = v.v
      }
      return into(is({}), v)
    }
    return real
  }
  const its = ((g.fenirRows ??= [])[store] ??= [])
  for (const [k, v] of JSON.parse(rows) as Row[]) its.push([await really()(k), await really()(v)])
}
/** In the page: begins to put a whole database back. All of it is there or nothing, whatever ends meanwhile, since it is one transaction. What is there already stays, and only that transaction decides whether there is anything. */
function fill({ counts, ...d }: Db & { counts: Record<number, number> }): void {
  const g = globalThis as any, rows: Row[][] = g.fenirRows ?? [], f: { n: number; end?: "in" | "theirs" | "failed"; over?: Promise<void> } = g.fenirFill = { n: 0 }
  g.fenirRows = undefined
  const done = (r: any) => new Promise<any>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
  /** It goes on counting where it was, also if what had the last number is gone. */
  const counted = (st: any, last = 0) => {
    if (!last) return
    if (st.keyPath === null) st.put(undefined, last)
    else st.put(st.keyPath.split(".").reduceRight((v: any, k: string) => ({ [k]: v }), last))
    st.delete(last)
  }
  const put = (t: any) => { for (const [i, s] of d.stores.entries()) { const st = t.objectStore(s.name); counted(st, counts[i]); for (const [k, v] of rows[i] ?? []) (st.keyPath === null ? st.put(v, k) : st.put(v)).onsuccess = () => { f.n++ } } }
  const run = async (tries = 0): Promise<"in" | "theirs"> => {
    const is = (await g.indexedDB.databases()).find((x: any) => x.name === d.name)
    let made = false, changes = false
    const r = is && is.version !== d.version ? g.indexedDB.open(d.name) : g.indexedDB.open(d.name, d.version)
    r.onupgradeneeded = (e: any) => {
      // The site is changing it just now, or a browser that ended left it begun. Then it is another one a moment later.
      if (changes = !!e.oldVersion || !!is && is.version !== d.version) return r.transaction.abort()
      for (const s of d.stores) { const st = r.result.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.auto }); for (const i of s.indexes) st.createIndex(i.name, i.keyPath, { unique: i.unique, multiEntry: i.multiEntry }) }
      put(r.transaction)
      made = true
    }
    let db: any
    try { db = await done(r) } catch (e) { if (!changes || tries > 9) throw e; await new Promise((ok) => setTimeout(ok, 300)); return run(tries + 1) }
    try {
      if (made || !(db.objectStoreNames.length || d.stores.length)) return "in"
      const t = db.transaction([...db.objectStoreNames], "readwrite"), end = new Promise<void>((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error) })
      end.catch(() => {})
      for (const n of await Promise.all([...db.objectStoreNames].map((s) => done(t.objectStore(s).count())))) if (n) return "theirs"
      try { put(t) } catch (e) { t.abort(); throw e }
      await end
      return "in"
    } finally { db.close() }
  }
  f.over = run().then((how) => { f.end = how }, () => { f.end = "failed" })
}
/** In the page: how far that is. */
async function filled(): Promise<{ n: number; end?: "in" | "theirs" | "failed" }> {
  const f = (globalThis as any).fenirFill
  await Promise.race([f.over, new Promise((r) => setTimeout(r, 500))])
  return { n: f.n, ...(f.end ? { end: f.end } : {}) }
}

class TooLong extends Error {}
const within = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, pause(ms, undefined, { ref: false }).then(() => { throw new TooLong("It took too long") })])
/** An empty page of that site. The site itself is never asked. */
async function at(page: Page, origin: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Network.enable")
  await cdp.send("Network.setBypassServiceWorker", { bypass: true })
  await page.route(origin + blank, (r) => r.fulfill({ contentType: "text/html", body: "" }))
  await page.goto(origin + blank)
  await page.unroute(origin + blank)
  await cdp.detach()
}
export async function cookiesOf(page: Page): Promise<Cookie[]> {
  const cdp = await page.context().newCDPSession(page)
  try { return (await cdp.send("Network.getAllCookies")).cookies as unknown as Cookie[] } finally { await cdp.detach().catch(() => {}) }
}
/** A step in a page that isn't done in this time doesn't end. However much a site keeps, it has as long as it goes on. `readMs`: whether its page answers at all. */
const stuckMs = 60_000, readMs = 15_000, sessionMs = 10_000, partBytes = 1 << 20
/** `page`: one that nobody else uses. False if it couldn't be read now, as when its page doesn't answer. */
export async function readSite(page: Page, origin: string, to: Writing): Promise<boolean> {
  const step = <A, R>(run: (x: A) => R | Promise<R>, arg: A, ms = readMs): Promise<R> => within(page.evaluate(run as never, arg as never) as Promise<R>, ms)
  try {
    const { local, dbs } = await within(at(page, origin).then(() => step(kept, undefined)), readMs)
    to.add(["site", origin, local])
    let lost = false
    for (const name of dbs) {
      const from = to.at()
      try {
        const d = await step(openDb, name)
        if (!d) { lost = true; continue } // it is left for the next time
        to.add(["db", d])
        for (const [n, { name: store }] of d.stores.entries()) for (let first = true, more = true; more; first = false) {
          const got = await step(readRows, { store, first, most: partBytes }, stuckMs)
          const rows = JSON.parse(got.rows) as Row[]
          if (rows.length) to.add(["rows", n, rows])
          more = got.more
          lost ||= got.lost
        }
        if (d.stores.some((s) => s.auto)) to.add(["counts", await step(countsOf, d.stores.map((s) => s.name))])
      } catch (e) { if (page.isClosed() || e instanceof NoRoom || e instanceof TooLong) throw e; to.back(from); lost = true } finally { await step(() => { (globalThis as any).fenirReads?.end(); (globalThis as any).fenirReads = undefined }, undefined).catch(() => {}) }
    }
    if (lost) to.add(["lost"])
    return true
  } catch (e) { if (e instanceof NoRoom) throw e; return false }
}
/** What a tab keeps for itself. */
export const sessionOf = (page: Page): Promise<[string, Record<string, string>] | undefined> => within(page.evaluate(() => { const g = globalThis as any; return [g.location.origin, { ...g.sessionStorage }] as [string, Record<string, string>] }), sessionMs).then((s) => (/^https?:/.test(s[0]) && Object.keys(s[1]).length ? s : undefined), () => undefined)
/** Before the tab goes to its address. */
export async function putSession(page: Page, [origin, items]: [string, Record<string, string>]): Promise<void> {
  await within((async () => { await at(page, origin); await page.evaluate((x) => { for (const [k, v] of Object.entries(x)) (globalThis as any).sessionStorage.setItem(k, v) }, items) })(), 15_000).catch(() => {})
}
export const likeOf = (page: Page): Promise<Like | undefined> => within(page.evaluate(async () => {
  const { navigator: n } = globalThis as any, about = await n.userAgentData?.getHighEntropyValues(["architecture", "bitness", "model", "platformVersion", "fullVersionList", "wow64"])
  return { agent: n.userAgent, platform: n.platform, language: n.languages.join(","), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(about ? { about } : {}) }
}), 2000).catch(() => undefined)

/** What of a site couldn't be put back: these databases, or `true` for all of it. */
export type Left = Set<string> | true
/** What a site kept, as far as it isn't there yet. `only`: these databases of it. A database is never there half. */
async function putSite(page: Page, origin: string, parts: Iterable<Buffer>, only: Left): Promise<Set<string>> {
  const step = <A, R>(run: (x: A) => R | Promise<R>, arg: A): Promise<R> => within(page.evaluate(run as never, arg as never) as Promise<R>, stuckMs), left = new Set<string>()
  await at(page, origin)
  let now: Db & { counts: Record<number, number> } | undefined
  const end = async () => {
    const d = now
    now = undefined
    if (!d) return
    try {
      await step(fill, d)
      for (let n = -1, since = Date.now(); ;) {
        const is = await step(filled, undefined)
        if (is.end === "failed") throw new Error("It couldn't be put back")
        if (is.end) break
        if (is.n !== n) { n = is.n; since = Date.now() } else if (Date.now() - since > stuckMs) throw new Error("It took too long")
      }
    } catch { left.add(d.name) }
  }
  for (const b of parts) {
    const p = open<SitePart>(b)
    if (p[0] === "site" && only === true) await step((local) => { const l = (globalThis as any).localStorage; for (const [k, v] of Object.entries(local)) if (l.getItem(k) === null) l.setItem(k, v as string) }, p[2])
    if (p[0] === "db") {
      await end()
      if (only !== true && !only.has(p[1].name)) continue
      await step(() => { (globalThis as any).fenirRows = undefined }, undefined)
      now = { ...p[1], counts: {} }
    }
    if (p[0] === "counts" && now) now.counts = p[1]
    if (p[0] === "rows" && now) try { await step(addRows, { store: p[1], rows: JSON.stringify(p[2]) }) } catch { left.add(now.name); now = undefined }
  }
  await end()
  return left
}
/** `on` opens a page for it. `did`: told of each what couldn't be put back, if anything. Throws if the browser itself is gone. It can be done at any time, also while the site is open, and again after it broke off. */
export async function putSites(on: <T>(run: (page: Page) => Promise<T>) => Promise<T>, sites: Iterable<[origin: string, parts: () => Iterable<Buffer>]>, did: (origin: string, left: Left | undefined) => void): Promise<void> {
  for (const [origin, parts] of sites) {
    let left: Left = true
    for (let tries = 0; tries < 2 && (left === true || left.size); tries++) left = await on((page) => putSite(page, origin, parts(), left).catch(() => left))
    await on(async () => {}) // it is still there
    did(origin, left === true || left.size ? left : undefined)
  }
}
/** Writes down what of a site waits to be put back. */
export function waitsFor(waits: Sites, origin: string, parts: Iterable<Buffer>, left: Left): void {
  const to = waits.begin(origin)
  try {
    let takes = true
    for (const b of parts) {
      const p = open<SitePart>(b)
      if (p[0] === "db") takes = left === true || left.has(p[1].name)
      if (p[0] === "site") to.add(left === true ? b : ["site", origin, {}])
      else if (takes && p[0] !== "lost") to.add(b)
    }
    to.end()
  } finally { to.drop() }
}
/** What a site keeps now, and what of it still waits to be put back. What it made itself since counts. */
export function join(to: Writing, origin: string, now: () => Iterable<Buffer>, waits: () => Iterable<Buffer>, lost: boolean): void {
  const local = (parts: Iterable<Buffer>) => { for (const b of parts) return (open<SitePart>(b) as ["site", string, Record<string, string>])[2]; return {} }
  const full = new Set<string>(), waiting = new Set<string>()
  let name = ""
  for (const b of now()) { const p = open<SitePart>(b); if (p[0] === "db") name = p[1].name; if (p[0] === "rows") full.add(name) }
  for (const b of waits()) { const p = open<SitePart>(b); if (p[0] === "db") waiting.add(p[1].name) }
  to.add(["site", origin, { ...local(waits()), ...local(now()) }])
  for (const [parts, takes] of [[now, (d: string) => full.has(d) || !waiting.has(d)], [waits, (d: string) => !full.has(d)]] as const) {
    let is = false
    for (const b of parts()) { const p = open<SitePart>(b); if (p[0] === "db") is = takes(p[1].name); if (p[0] === "lost") lost = true; else if (p[0] !== "site" && is) to.add(b) }
  }
  if (lost) to.add(["lost"])
}
/** Into a browser that is empty. A cookie that can't be put back keeps nothing else from arriving. */
export async function putCookies(context: BrowserContext, on: <T>(run: (page: Page) => Promise<T>) => Promise<T>, cookies: Cookie[]): Promise<void> {
  await on(async (page) => {
    const cdp = await context.newCDPSession(page)
    for (const { name, value, domain, path, secure, httpOnly, sameSite, expires, session, partitionKey, priority, sourceScheme, sourcePort } of cookies) {
      const own = domain.startsWith(".") ? { domain } : { url: `${secure ? "https" : "http"}://${domain}${path}` }
      await cdp.send("Network.setCookie", { name, value, path, secure, httpOnly, sameSite, priority, sourceScheme, sourcePort, ...(session ? {} : { expires }), ...(partitionKey ? { partitionKey } : {}), ...own } as never).catch(() => {})
    }
    await cdp.detach()
  })
}

/** What of it is written down beside the profile: which sites it was at, whom it looks like, its turn, and what has arrived but isn't put in yet. */
export function openLedger(own: string, isFull: () => boolean) {
  const file = (name: string) => path.join(own, name)
  const read = <T>(name: string, none: T): T => { try { return JSON.parse(fs.readFileSync(file(name), "utf8")) as T } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT" && !(e instanceof SyntaxError)) throw e; return none } }
  const write = (name: string, data: string | Buffer) => { fs.mkdirSync(own, { recursive: true, mode: 0o700 }); fs.writeFileSync(file(`${name}.new`), data, { mode: 0o600 }); fs.renameSync(file(`${name}.new`), file(name)) }
  const sites = new Set(read<string[]>("sites.json", []))
  const waits = openSites(file("waits"), isFull), coming = file("coming.gz")
  return {
    sites,
    at(origin: string): void { if (!sites.has(origin)) { sites.add(origin); write("sites.json", JSON.stringify([...sites])) } },
    like: () => read<Like | undefined>("like.json", undefined),
    /** Which move brought it here. 0: it began here. */
    epoch: () => read("epoch.json", 0),
    /** All of that move is here. */
    begins(epoch: number): void { write("epoch.json", String(epoch)) },
    /** Takes the next piece of a copy, in order. */
    takes(from: number, data: Buffer): void {
      fs.mkdirSync(own, { recursive: true, mode: 0o700 })
      if (!from) fs.writeFileSync(coming, "", { mode: 0o600 })
      else if (fs.statSync(coming, { throwIfNoEntry: false })?.size !== from) throw new Error("A piece is missing")
      fs.appendFileSync(coming, data)
    },
    drops(): void { fs.rmSync(coming, { force: true }) },
    coming,
    /** What came takes the place of all that was here. It counts from `begins` on, also if this process ends before it is put in. */
    arrive({ like }: Rest, origins: string[]): void {
      waits.clear() // it is in what arrived
      fs.rmSync(file("session.gz"), { force: true })
      sites.clear()
      for (const s of origins) sites.add(s)
      write("sites.json", JSON.stringify([...sites]))
      if (like) write("like.json", JSON.stringify(like))
      fs.renameSync(coming, file("arrived.gz"))
    },
    /** The file with what arrived, until it is in the browser. */
    arrived: (): string | undefined => (fs.existsSync(file("arrived.gz")) ? file("arrived.gz") : undefined),
    isIn(): void { fs.rmSync(file("arrived.gz"), { force: true }) },
    /** What sites kept and couldn't be put back yet. It goes along wherever the browser goes, until it is. */
    waits,
    /** Sign-ins that only last until a browser closes, when it was closed to go elsewhere. If it doesn't, it goes on here with them. */
    stays(cookies: Cookie[]): void { write("session.gz", packed(cookies)) },
    stayed: (): Cookie[] => (fs.existsSync(file("session.gz")) ? open<Cookie[]>(fs.readFileSync(file("session.gz"))) : []),
    isBack(): void { fs.rmSync(file("session.gz"), { force: true }) },
  }
}
export type Ledger = ReturnType<typeof openLedger>
