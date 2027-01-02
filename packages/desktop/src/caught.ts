// OpenAI ends a sign-in to a ChatGPT plan by sending the browser to an address on the computer that the browser is on. Fenir
// itself often runs on another one, so the app is there for it, and nobody has to copy that address from a page that can't be reached.
import http from "node:http"
import { once } from "node:events"

/** Where the sign-in at `opened` ends, if that is an address of this computer and the page is OpenAI's. */
export function endOf(opened: string): { end: URL; state: string } | undefined {
  const at = URL.parse(opened), end = URL.parse(at?.searchParams.get("redirect_uri") ?? ""), state = at?.searchParams.get("state")
  return at?.origin === "https://auth.openai.com" && end?.protocol === "http:" && end.hostname === "127.0.0.1" && Number(end.port) >= 1024 && state ? { end, state } : undefined
}

const page = (title: string, text: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark light"><title>${title}</title><body style="font:18px/1.5 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;margin:0;padding:24px;text-align:center"><h1 style="font-size:28px;margin:0 0 8px">${title}</h1><p style="margin:0">${text}</p></body></html>`

/**
 * Waits for the address where the sign-in at `opened` ends. `there`: whether it can be waited for. If something has that place already,
 * it mostly is Fenir itself, on this same computer, which then hears of it without the app.
 */
export async function catches(opened: string, signal: AbortSignal): Promise<{ there: boolean; address: Promise<string | undefined> }> {
  const want = endOf(opened), none = { there: false, address: Promise.resolve(undefined) }
  if (!want || signal.aborted) return none
  const caught = Promise.withResolvers<string | undefined>()
  const server = http.createServer((ask, answer) => {
    const at = URL.parse(ask.url ?? "", want.end), ours = at?.origin === want.end.origin && at.pathname === want.end.pathname && at.searchParams.get("state") === want.state
    // Any page that is open in the browser can ask here too, but none of them knows the state.
    answer.writeHead(ours ? 200 : 404, { "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer", "cache-control": "no-store", connection: "close" })
    if (!ours) return void answer.end(page("This isn’t the newest sign-in", "Go back to Fenir, and open OpenAI’s page from there again."))
    answer.end(page("Go back to Fenir", "It goes on there. You can close this page."), () => caught.resolve(at.href))
  })
  try {
    server.listen(Number(want.end.port), want.end.hostname)
    await once(server, "listening")
  } catch { return none }
  const over = () => caught.resolve(undefined)
  signal.addEventListener("abort", over)
  if (signal.aborted) over()
  return { there: true, address: caught.promise.finally(() => { signal.removeEventListener("abort", over); server.close(); server.closeIdleConnections() }) }
}
