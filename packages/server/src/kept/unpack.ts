// Has an archive read, part by part. What one process can't do, another goes on
// with, and a file in it that takes too much is named and keeps no other from
// being read.
import fs from "node:fs"
import { isTooMuch, readApart, readInto, reasons, type Archive, type Limits, type OnDisk } from "../long/apart.ts"
import { readers } from "./types.ts"

/** After how much another process goes on. */
const usual = { ms: 20_000, letters: 8 * 2 ** 20 }

/** Puts its texts into `to`, for `linesOf`. `page` of each is the place of its file. Gives what kind of file it turned out to be, and how many texts there are. Throws if not even its list can be had, and with `waits` if the computer has too little memory or space right now. */
export async function readArchive(to: string, bytes: Uint8Array | OnDisk, about: Omit<Archive, "failed">, signal: AbortSignal, limits: () => Limits | undefined = () => undefined, { waits = false, parts = usual }: { waits?: boolean; parts?: typeof usual } = {}): Promise<{ type: string; texts: number }> {
  const next = `${to}.next`, failed: Record<number, string> = {}, reader = readers["application/zip"]!
  let page = 0, texts = 0, type = about.type, alone = false
  await fs.promises.writeFile(to, "{}", { mode: 0o600 })
  try {
    for (;;) try {
      const part = await readInto(next, reader, bytes, { page, parts: alone ? { ms: -1, letters: -1 } : parts, archive: { ...about, failed } }, signal, limits())
      const all = await fs.promises.readFile(next), first = all.indexOf(10)
      if (first >= 0) await fs.promises.appendFile(to, all.subarray(first))
      texts += part.texts
      type = part.type ?? type
      if (part.next === undefined) return { type, texts }
      page = part.next
    } catch (e) {
      if (!isTooMuch(e)) throw e
      // One after the other then, until the one is found that it is.
      if (!alone) { alone = true; continue }
      if (!page || failed[page] || (waits && (e.of === "ended" || e.of === "room"))) throw e
      failed[page] = reasons[e.of]
      alone = false
    }
  } catch (e) {
    await fs.promises.rm(to, { force: true }) // it begins anew, and takes no space meanwhile
    throw e
  } finally { await fs.promises.rm(next, { force: true }) }
}
/** One file in it. A picture comes as its bytes, in base64. */
export const readOne = (bytes: Uint8Array | OnDisk, about: Omit<Archive, "failed">, signal: AbortSignal, limits?: Limits) => readApart(readers["application/zip"]!, bytes, { archive: about }, signal, limits)
