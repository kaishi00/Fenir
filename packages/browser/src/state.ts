// What a bot's browser holds, so that it can go on somewhere else: sign-ins, what sites keep in it, and its tabs. Read
// out of one Chromium and put into another, whatever system each runs on. What can't be read stays behind: the Back
// list, what was typed but not sent, and keys that a site bound to this one.
import { constants } from "node:buffer"
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { gunzipSync, gzipSync } from "node:zlib"
import type { BrowserContext, Page } from "./box.ts"
import type { KeptChat } from "./kept.ts"

/** How a site sees the computer of the person. Where the browser goes on, it says the same, since many sites end a sign-in that changes its computer. */
export type Like = { agent: string; platform: string; language: string; zone: string; about?: object }
/** `lost`: a part of it couldn't be read. `again`: some of it may be there half, since its page stopped answering, so it is put back from its beginning. */
type Site = { local: Record<string, string>; dbs: unknown[]; lost?: true; again?: true }
type Cookie = Record<string, unknown> & { name: string; domain: string; path: string; secure: boolean; session: boolean; expires: number }
export type State = { cookies: Cookie[]; sites: Record<string, Site>; chats: Record<string, KeptChat>; like?: Like }
/** As it travels. `secrets`: what the person typed, which the bot must not read there either. They are apart, since they are never written down. */
export type Parcel = { data: Buffer; secrets: string[] }

/** Each site is a text of its own, since one text ends at 512 MB. */
export function pack({ sites, ...rest }: State): Buffer {
  return gzipSync(Buffer.concat([rest, ...Object.entries(sites)].map((x) => Buffer.from(`${JSON.stringify(x)}\n`))))
}
export function unpack(b: Buffer): State {
  const all = gunzipSync(b, { maxOutputLength: constants.MAX_LENGTH }), lines: any[] = []
  for (let from = 0, to; (to = all.indexOf(10, from)) >= 0; from = to + 1) lines.push(JSON.parse(all.toString("utf8", from, to)))
  const [rest, ...sites] = lines
  return { ...rest, sites: Object.fromEntries(sites) }
}

/** A site whose databases are larger isn't taken along: all of them are in its page at once to be read. Its sign-in is. */
const largestSite = 32 << 20
const blank = "/__fenir"

/** In the page: its local storage and its databases. */
async function readSite(largest: number): Promise<Site> {
  const g = globalThis as any, local = { ...g.localStorage }
  if (((await g.navigator.storage?.estimate?.().catch(() => undefined))?.usage ?? 0) > largest) return { local, dbs: [], lost: true }
  const base64 = (b: ArrayBuffer) => { const u = new Uint8Array(b); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s) }
  const plain = async (v: any): Promise<any> => {
    if (v === undefined) return { $: "undefined" }
    if (typeof v === "bigint") return { $: "big", v: String(v) }
    if (typeof v === "number" && !Number.isFinite(v)) return { $: "num", v: String(v) }
    if (v === null || typeof v !== "object") return v
    if (v instanceof Date) return { $: "date", v: v.getTime() }
    if (g.CryptoKey && v instanceof g.CryptoKey) // which a site without encryption doesn't have
      return v.extractable ? { $: "key", v: await g.crypto.subtle.exportKey("jwk", v), a: v.algorithm, u: v.usages } : { $: "undefined" }
    if (v instanceof Blob) return { $: "blob", v: base64(await v.arrayBuffer()), t: v.type, n: (v as any).name }
    if (v instanceof ArrayBuffer) return { $: "buf", v: base64(v) }
    if (ArrayBuffer.isView(v)) return { $: "view", c: v.constructor.name, v: base64(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer) }
    if (v instanceof Map) return { $: "map", v: await Promise.all([...v].map(async ([a, b]) => [await plain(a), await plain(b)])) }
    if (v instanceof Set) return { $: "set", v: await Promise.all([...v].map(plain)) }
    if (Array.isArray(v)) return Promise.all(v.map(plain))
    const o: any = {}
    for (const [k, x] of Object.entries(v)) o[k] = await plain(x)
    return "$" in v ? { $: "obj", v: o } : o
  }
  const done = (r: any) => new Promise<any>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) }), dbs: unknown[] = []
  let lost = false
  for (const { name, version } of await g.indexedDB.databases()) {
    // One that its page is changing just now is left for the next time.
    const db = await Promise.race([done(g.indexedDB.open(name)), new Promise<any>((r) => setTimeout(r, 2000))])
    if (!db) { lost = true; continue }
    const stores: unknown[] = []
    try {
      for (const s of db.objectStoreNames) {
        const st = db.transaction(s).objectStore(s), [keys, values] = await Promise.all([done(st.getAllKeys()), done(st.getAll())])
        const indexes = [...st.indexNames].map((n) => { const i = st.index(n); return { name: n, keyPath: i.keyPath, unique: i.unique, multiEntry: i.multiEntry } })
        stores.push({ name: s, keyPath: st.keyPath, auto: st.autoIncrement, indexes, rows: await Promise.all(keys.map(async (k: any, i: number) => [await plain(k), await plain(values[i])])) })
      }
      dbs.push({ name, version, stores })
    } catch { lost = true } finally { db.close() }
  }
  return { local, dbs, ...(lost ? { lost } : {}) }
}
/** In the page: makes an empty database, in place of one with that name that holds nothing, or of any if `anew`. False if it holds something, which then stays. */
async function makeDb({ d, anew }: { d: any; anew: boolean }): Promise<boolean> {
  const g = globalThis as any, done = (r: any) => new Promise<any>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
  if (!anew && (await g.indexedDB.databases()).some((x: any) => x.name === d.name)) {
    const db = await done(g.indexedDB.open(d.name))
    try { for (const s of db.objectStoreNames) if (await done(db.transaction(s).objectStore(s).count())) return false } finally { db.close() }
  }
  await done(g.indexedDB.deleteDatabase(d.name))
  const r = g.indexedDB.open(d.name, d.version)
  r.onupgradeneeded = () => { for (const s of d.stores) { const st = r.result.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.auto }); for (const i of s.indexes) st.createIndex(i.name, i.keyPath, { unique: i.unique, multiEntry: i.multiEntry }) } }
  ;(await done(r)).close()
  return true
}
/** In the page: puts some of its rows back. */
async function addRows({ name, store, rows }: { name: string; store: string; rows: [any, any][] }): Promise<void> {
  const g = globalThis as any, bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), done = (r: any) => new Promise<any>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
  const real = async (v: any): Promise<any> => {
    if (v === null || typeof v !== "object") return v
    if (Array.isArray(v)) return Promise.all(v.map(real))
    switch (v.$) {
      case "undefined": return undefined
      case "big": return BigInt(v.v)
      case "num": return Number(v.v)
      case "date": return new Date(v.v)
      case "key": return g.crypto.subtle.importKey("jwk", v.v, v.a, true, v.u)
      case "blob": return v.n === undefined ? new Blob([bytes(v.v)], { type: v.t }) : new File([bytes(v.v)], v.n, { type: v.t })
      case "buf": return bytes(v.v).buffer
      case "view": return v.c === "DataView" ? new DataView(bytes(v.v).buffer) : new g[v.c](bytes(v.v).buffer)
      case "map": return new Map(await Promise.all(v.v.map(async ([a, b]: any) => [await real(a), await real(b)])) as any)
      case "set": return new Set(await Promise.all(v.v.map(real)))
      case "obj": v = v.v
    }
    const o: any = {}
    for (const [k, x] of Object.entries(v)) o[k] = await real(x)
    return o
  }
  const all = await real(rows), db = await done(g.indexedDB.open(name))
  try {
    const t = db.transaction(store, "readwrite"), st = t.objectStore(store)
    for (const [k, v] of all) st.keyPath === null ? st.put(v, k) : st.put(v)
    await new Promise<void>((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error) })
  } finally { db.close() }
}

const within = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, pause(ms, undefined, { ref: false }).then(() => { throw new Error("It took too long") })])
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
/** `page`: one that nobody else uses. Undefined if it couldn't be read now, as when its page doesn't answer. */
export const siteOf = (page: Page, origin: string): Promise<Site | undefined> => within((async () => { await at(page, origin); return page.evaluate(readSite, largestSite) })(), 15_000).catch(() => undefined)
/** What a tab keeps for itself. */
export const sessionOf = (page: Page): Promise<[string, Record<string, string>] | undefined> => within(page.evaluate(() => { const g = globalThis as any; return [g.location.origin, { ...g.sessionStorage }] as [string, Record<string, string>] }), 1000).then((s) => (/^https?:/.test(s[0]) && Object.keys(s[1]).length ? s : undefined), () => undefined)
/** Before the tab goes to its address. */
export async function putSession(page: Page, [origin, items]: [string, Record<string, string>]): Promise<void> {
  await within((async () => { await at(page, origin); await page.evaluate((x) => { for (const [k, v] of Object.entries(x)) (globalThis as any).sessionStorage.setItem(k, v) }, items) })(), 15_000).catch(() => {})
}
export const likeOf = (page: Page): Promise<Like | undefined> => within(page.evaluate(async () => {
  const { navigator: n } = globalThis as any, about = await n.userAgentData?.getHighEntropyValues(["architecture", "bitness", "model", "platformVersion", "fullVersionList", "wow64"])
  return { agent: n.userAgent, platform: n.platform, language: n.languages.join(","), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(about ? { about } : {}) }
}), 2000).catch(() => undefined)

/** A site that has gone on by this much, or not at all in this time, doesn't answer. However much there is, it has as long as it goes on. */
const partChars = 1 << 20, stuckMs = 60_000
/** What a site kept, as far as it isn't there yet. Gives what couldn't be put back, whole databases only: none is left half done. */
async function putSite(page: Page, origin: string, x: Site, empty: boolean): Promise<Site | undefined> {
  const anew = empty || !!x.again
  const step = <A, R>(run: (x: A) => R | Promise<R>, arg: A): Promise<R> => within(page.evaluate(run as never, arg as never) as Promise<R>, stuckMs), left: unknown[] = []
  await at(page, origin)
  await step(({ local, anew }) => { const l = (globalThis as any).localStorage; if (anew) l.clear(); for (const [k, v] of Object.entries(local)) if (l.getItem(k) === null) l.setItem(k, v) }, { local: x.local, anew })
  for (const d of x.dbs as { name: string; stores: { name: string; rows: unknown[] }[] }[]) {
    try {
      if (!await step(makeDb, { d: { ...d, stores: d.stores.map((s) => ({ ...s, rows: [] })) }, anew })) continue
      for (const s of d.stores) for (let from = 0, to = 0; from < s.rows.length; from = to) {
        for (let size = 0; to < s.rows.length && size < partChars; to++) size += JSON.stringify(s.rows[to]).length
        await step(addRows, { name: d.name, store: s.name, rows: s.rows.slice(from, to) as [any, any][] })
      }
    } catch {
      left.push(d)
      await step((name) => new Promise<void>((ok, no) => { const r = (globalThis as any).indexedDB.deleteDatabase(name); r.onsuccess = () => ok(); r.onerror = () => no(r.error) }), d.name)
    }
  }
  return left.length ? { local: {}, dbs: left } : undefined
}
/** `on` opens a page for it. Gives what of these sites couldn't be put back. Throws if the browser itself is gone, and then nothing counts as put in. `anew`: there is nothing of them yet, so a try that broke off is done again from its beginning. */
export async function putSites(on: <T>(run: (page: Page) => Promise<T>) => Promise<T>, sites: State["sites"], anew: boolean): Promise<State["sites"]> {
  const left: State["sites"] = {}
  for (const [origin, x] of Object.entries(sites)) {
    const once = (what: Site) => on((page) => putSite(page, origin, what, anew).catch((): Site => ({ ...what, again: true })))
    let rest = await once(x)
    if (rest) rest = await once(rest.again || !anew ? rest : { ...rest, local: x.local })
    if (rest) left[origin] = rest
  }
  await on(async () => {}) // it is still there
  return left
}
/** What a site keeps now, and what of it still waits to be put back. What it made itself since counts. */
export function joined(now: Site, waits: Site | undefined): Site {
  if (!waits) return now
  const its = new Map((now.dbs as { name: string; stores: { rows: unknown[] }[] }[]).map((d) => [d.name, d]))
  for (const d of waits.dbs as { name: string; stores: { rows: unknown[] }[] }[]) if (waits.again || !its.get(d.name)?.stores.some((s) => s.rows.length)) its.set(d.name, d)
  return { ...now, local: { ...waits.local, ...now.local }, dbs: [...its.values()] }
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
export function openLedger(own: string) {
  const file = (name: string) => path.join(own, name)
  const read = <T>(name: string, none: T): T => { try { return JSON.parse(fs.readFileSync(file(name), "utf8")) as T } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT" && !(e instanceof SyntaxError)) throw e; return none } }
  const write = (name: string, data: string | Buffer) => { fs.mkdirSync(own, { recursive: true, mode: 0o700 }); fs.writeFileSync(file(`${name}.new`), data, { mode: 0o600 }); fs.renameSync(file(`${name}.new`), file(name)) }
  const sites = new Set(read<string[]>("sites.json", []))
  let waits: State["sites"] | undefined
  return {
    sites,
    at(origin: string): void { if (!sites.has(origin)) { sites.add(origin); write("sites.json", JSON.stringify([...sites])) } },
    like: () => read<Like | undefined>("like.json", undefined),
    /** Which move brought it here. 0: it began here. */
    epoch: () => read("epoch.json", 0),
    /** All of that move is here. */
    begins(epoch: number): void { write("epoch.json", String(epoch)) },
    /** It counts from `begins` on, also if this process ends before it is put in. */
    arrive(data: Buffer, { like, sites: all }: State): void {
      write("arrived.gz", data)
      waits = undefined
      fs.rmSync(file("waits.gz"), { force: true }) // it is in what arrived
      sites.clear()
      for (const s of Object.keys(all)) sites.add(s)
      write("sites.json", JSON.stringify([...sites]))
      if (like) write("like.json", JSON.stringify(like))
    },
    arrived(): State | undefined { try { return unpack(fs.readFileSync(file("arrived.gz"))) } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return; throw e } },
    /** What sites kept and couldn't be put back yet. It goes along wherever the browser goes, until it is. */
    waits(): State["sites"] { return waits ??= fs.existsSync(file("waits.gz")) ? unpack(fs.readFileSync(file("waits.gz"))).sites : {} },
    wait(its: State["sites"]): void { waits = its; if (Object.keys(its).length) write("waits.gz", pack({ cookies: [], chats: {}, sites: its })); else fs.rmSync(file("waits.gz"), { force: true }) },
    isIn(): void { fs.rmSync(file("arrived.gz"), { force: true }) },
  }
}
export type Ledger = ReturnType<typeof openLedger>
