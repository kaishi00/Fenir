// What the server asks of a person's browsers, wherever those are: in a process of this computer, or in Fenir's app.
import type { Browsers, JoinedBrowsers } from "@fenir/browser"
import { NoBrowser } from "@fenir/browser/place"
import { cut } from "@fenir/browser/lines"
import { integer, isId, list, parseBrowserSize, text } from "@fenir/protocol"
import { setTimeout as pause } from "node:timers/promises"
import { CantDo, type Doing } from "./asks.ts"

/** Until `signal`, as the other end expects it. */
const over = (signal: AbortSignal) => new Promise<void>((end) => { if (signal.aborted) end(); else signal.addEventListener("abort", () => end(), { once: true }) })

/** What goes in one message, which has 8 MB. Without a rest when written in base64, so that the pieces only have to be put together. */
const pieceBytes = 3 << 20
/** When it is tried again after a picture didn't get to the server. */
const againMs = 1000

/** Their shapes are the server's to check. Nothing in them says whose browser it is. */
export async function doInBrowser(b: Browsers | JoinedBrowsers, w: Record<string, unknown>, { signal, part }: Parameters<Doing>[2]): Promise<unknown> {
  const bot = () => text(w.bot, "bot"), chat = () => (isId(w.chat) ? w.chat : text(undefined, "chat"))
  try {
    switch (w.do) {
      case "act": {
        let told = Promise.resolve()
        const done = await b.act(bot(), chat(), w.act as never, signal, (waits) => { told = told.then(() => part({ waits })).catch(() => {}) })
        await told
        return done
      }
      case "input": return await b.input(bot(), chat(), w.input as never)
      case "size": return await b.size(bot(), chat(), parseBrowserSize(w.size))
      case "watch":
        // One that didn't get there ends this watching only, and the next begins with a picture of its own.
        for (;;) {
          const broke = new AbortController(), until = AbortSignal.any([signal, broke.signal])
          try {
            await b.watch(bot(), chat(), async ({ jpeg, ...rest }) => {
              try {
                let from = 0, nr = 0
                // A large one comes in pieces, the last one with everything else.
                for (; jpeg && jpeg.length - from > pieceBytes; from += pieceBytes) await part({ piece: jpeg.toString("base64", from, from + pieceBytes), nr: nr++ })
                await part({ ...rest, ...(jpeg ? { jpeg: jpeg.toString("base64", from) } : {}), ...(nr ? { nr } : {}) })
              } catch (e) { broke.abort(); throw e }
            }, until)
          } catch (e) { if (!broke.signal.aborted) throw e }
          await over(until)
          if (signal.aborted) return
          await pause(againMs, undefined, { signal }).catch(() => {})
        }
      case "hold": return await b.hold(bot(), chat(), signal)
      case "handBack": return await b.handBack(bot(), chat(), { from: w.from === undefined ? undefined : text(w.from, "from") })
      case "takeOver": case "turn": case "dropChat": return await b[w.do](bot(), chat())
      case "take": return await b.take(bot(), chat(), text(w.id, "id"), (p) => part(p.toString("base64")), signal)
      case "give": return await b.give(bot(), chat(), w.file as never, integer(w.from, "from"), Buffer.from(text(w.data, "data"), "base64"))
      case "dropBot": return await b.dropBot(bot())
      case "rest": return await b.rest(bot())
      case "epoch": return await b.epoch(bot())
      // All that it holds goes to the server, which keeps it for where the browser goes on.
      case "leave": { const { data, secrets } = await b.leave(bot()); await cut(data, (p) => part({ piece: p.toString("base64") })); return secrets }
      case "bring": return await b.bring(bot(), integer(w.epoch, "epoch"), { size: integer(w.size, "size"), from: integer(w.from, "from"), data: Buffer.from(text(w.data, "data"), "base64"), secrets: list(w.secrets, "secrets", (s) => text(s, "secret")), gone: w.gone === undefined ? undefined : text(w.gone, "gone") })
      case "follow":
        if (!("follow" in b)) throw new CantDo("This is only for Fenir's app")
        return await b.follow(bot(), async ({ data, secrets }) => { await cut(data, (p) => part({ piece: p.toString("base64") })); await part({ whole: true, secrets }) }, signal)
      case "cannot": return await b.cannot() ?? null
      case "kept": return await b.kept()
      default: throw new CantDo("This computer's Fenir is older than the server's, and doesn't know this")
    }
  } catch (e) { throw e instanceof NoBrowser ? new CantDo(e.message) : e }
}
