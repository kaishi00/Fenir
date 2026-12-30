// Makes answers smaller for those who can read them that way. On a slow connection the size is what one waits for.
import type http from "node:http"
import { promisify } from "node:util"
import { gzip } from "node:zlib"

const pack = promisify(gzip) // on another thread, so that nobody waits for it
/** Less than this fits into one packet anyway. */
const worth = 1400

/** What to send, and what the headers have to say about it. */
export async function smaller(req: http.IncomingMessage, data: Buffer): Promise<{ data: Buffer; headers: http.OutgoingHttpHeaders }> {
  const takes = /\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/i.test(String(req.headers["accept-encoding"] ?? ""))
  const packed = takes && data.length >= worth ? await pack(data) : undefined
  return packed ? { data: packed, headers: { vary: "accept-encoding", "content-encoding": "gzip", "content-length": packed.length } }
    : { data, headers: { vary: "accept-encoding", "content-length": data.length } }
}
