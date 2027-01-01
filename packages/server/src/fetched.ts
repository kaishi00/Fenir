// Files that Fenir fetches when it needs them, such as a small model. Each is known by its fingerprint, and what has
// another one is never used.
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { gunzipSync } from "node:zlib"

/** `size`, `sha256`: of what comes. `packed`: it is kept unpacked. */
export type File = { name: string; from: string; size: number; sha256: string; packed?: true }
/** How long a download may stand still. */
const stillMs = 30_000

/** Gets one, under its own name only once all of it is there and is what it should be. `got`: hears of each piece how large it is. */
export async function fetchInto(dir: string, f: File, signal: AbortSignal, got: (bytes: number) => void): Promise<void> {
  const to = path.join(dir, f.name), part = `${to}.part`, hash = createHash("sha256"), still = new AbortController()
  if (fs.existsSync(to)) return got(f.size)
  const out = await fs.promises.open(part, "w"), timer = setTimeout(() => still.abort(), stillMs)
  let n = 0
  try {
    const res = await fetch(f.from, { signal: AbortSignal.any([signal, still.signal]) })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    for await (const piece of res.body) {
      timer.refresh()
      if ((n += piece.length) > f.size) throw new Error("too long")
      hash.update(piece)
      await out.writeFile(piece) // all of it, where write can stop halfway
      got(piece.length)
    }
    await out.sync()
    if (n !== f.size || hash.digest("hex") !== f.sha256) throw new Error("not the right file")
    signal.throwIfAborted()
    clearTimeout(timer)
    await out.close()
    if (f.packed) await fs.promises.writeFile(part, gunzipSync(await fs.promises.readFile(part)), { flush: true })
    fs.renameSync(part, to)
  } catch (e) { await out.close().catch(() => {}); fs.rmSync(part, { force: true }); throw e } finally { clearTimeout(timer) }
}
