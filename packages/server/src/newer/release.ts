// What a release says about its files, signed with Fenir's own key. Only a text that one of the keys signed is believed.
// By its file, since a release is signed where no package is installed.
import { integer, list, object, text } from "../../../protocol/src/parse.ts"
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

/** The public halves, as base64 of their DER. More than one, so that a lost key doesn't end updates for everyone. */
export const keys: string[] = []
/** Where the newest release's files are. */
export const newestAt = "https://github.com/kaishi00/fenir/releases/latest/download"

export type File = { name: string; system: string; size: number; sha256: string }
export type Release = { version: string; commit: string; files: File[] }

export const signed = (of: string, key: KeyObject): string => sign(null, Buffer.from(of), key).toString("base64")

/** The list in a release, or an error if none of the keys signed exactly this text. */
export function believed(of: string, signature: string, by = keys): Release {
  const good = by.some((k) => verify(null, Buffer.from(of), createPublicKey({ key: Buffer.from(k, "base64"), format: "der", type: "spki" }), Buffer.from(signature, "base64")))
  if (!good) throw new Error("This isn't signed by Fenir.")
  const r = object(JSON.parse(of), "release")
  return {
    version: versionOf(r.version), commit: text(r.commit, "commit"),
    files: list(r.files, "files", (x) => {
      const f = object(x, "file"), name = text(f.name, "name")
      if (path.basename(name) !== name || !/^[\w.-]+$/.test(name)) throw new Error("Not a valid message: name")
      return { name, system: text(f.system, "system"), size: integer(f.size, "size", 1), sha256: text(f.sha256, "sha256") }
    }),
  }
}

export async function sumOf(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const part of fs.createReadStream(file)) hash.update(part)
  return hash.digest("hex")
}

function versionOf(x: unknown): string {
  const v = text(x, "version")
  if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v)) throw new Error("Not a valid message: version")
  return v
}
export function isNewer(a: string, than: string): boolean {
  const [x, y] = [a, than].map((v) => versionOf(v).split(".").map(Number)) as [number[], number[]], i = x.findIndex((n, at) => n !== y[at])
  return i >= 0 && x[i]! > y[i]!
}

/** What is installed here. Undefined if that is Fenir's source and no release. */
export function installed(app = path.join(import.meta.dirname, "..", "..", "..", "..")): { version: string; system: string } | undefined {
  try {
    const r = object(JSON.parse(fs.readFileSync(path.join(app, "release.json"), "utf8")), "release")
    return { version: versionOf(r.version), system: text(r.system, "system") }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw e
  }
}

const longestList = 1 << 20
async function small(url: string, signal: AbortSignal): Promise<string> {
  const r = await fetch(url, { signal })
  if (!r.ok || !r.body) throw new Error(`${url} answered ${r.status}`)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const p of r.body) { if ((size += p.length) > longestList) throw new Error(`${url} is too long`); parts.push(p) }
  return Buffer.concat(parts).toString("utf8")
}

/** `signed`: what says so, word for word, for the one that installs it and checks it again. */
export type Newer = { version: string; file: File; signed: { of: string; signature: string } }
/** The newest release, if it is newer than `than` and has a file for this system. An older one never counts, also if Fenir signed it. */
export async function look(than: { version: string; system: string }, o: { at?: string; by?: string[]; signal?: AbortSignal } = {}): Promise<Newer | undefined> {
  const { at = newestAt, by = keys } = o, signal = AbortSignal.any([AbortSignal.timeout(60_000), ...(o.signal ? [o.signal] : [])])
  const [of, signature] = await Promise.all([small(`${at}/fenir.json`, signal), small(`${at}/fenir.json.sig`, signal)])
  const r = believed(of, signature.trim(), by), file = r.files.find((f) => f.system === than.system)
  return file && isNewer(r.version, than.version) ? { version: r.version, file, signed: { of, signature: signature.trim() } } : undefined
}

/** Gets its file into a folder. It has its name there only once it is whole and the one that was signed. */
export async function get({ file }: Newer, folder: string, o: { at?: string; signal?: AbortSignal } = {}): Promise<string> {
  const { at = newestAt } = o, to = path.join(folder, file.name), part = `${to}.part`, hash = createHash("sha256")
  if (fs.existsSync(to) && await sumOf(to) === file.sha256) return to
  // A slow connection takes as long as it needs. Only one that brings nothing for two minutes is given up.
  const still = new AbortController(), stuck = setTimeout(() => still.abort(new Error(`${file.name}: nothing came for two minutes`)), 120_000)
  const r = await fetch(`${at}/${file.name}`, { signal: AbortSignal.any([still.signal, ...(o.signal ? [o.signal] : [])]) }).catch((e) => { clearTimeout(stuck); throw e })
  if (!r.ok || !r.body) { clearTimeout(stuck); throw new Error(`${file.name}: answered ${r.status}`) }
  const out = await fs.promises.open(part, "w", 0o600)
  let size = 0
  try {
    for await (const p of r.body) {
      stuck.refresh()
      if ((size += p.length) > file.size) throw new Error(`${file.name} is longer than it should be`)
      hash.update(p)
      await out.writeFile(p)
    }
    if (hash.digest("hex") !== file.sha256) throw new Error(`${file.name} isn't the file that was signed`)
    await out.sync()
    await out.close()
    fs.renameSync(part, to)
    return to
  } catch (e) { await out.close().catch(() => {}); fs.rmSync(part, { force: true }); throw e } finally { clearTimeout(stuck) }
}
