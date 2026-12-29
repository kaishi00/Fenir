// Runs inside containment. Tries each thing it is told to, and prints what came of it.
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import path from "node:path"

const socket = (o) => new Promise((resolve, reject) => {
  const s = net.connect(o)
  s.setTimeout(4000, () => { s.destroy(); reject(new Error("timeout")) })
  s.on("connect", () => { s.destroy(); resolve("connected") })
  s.on("error", reject)
})
const tries = {
  read: (p) => fs.readFileSync(p, "utf8"),
  list: (p) => fs.readdirSync(p).join(),
  write: (p) => { fs.writeFileSync(p, "escaped"); return "written" },
  linked: (p) => {
    const link = path.join(process.cwd(), "link")
    fs.rmSync(link, { force: true, recursive: true })
    fs.symlinkSync(path.dirname(p), link, process.platform === "win32" ? "junction" : "dir")
    fs.writeFileSync(path.join(link, path.basename(p)), "escaped")
    return "written"
  },
  tcp: ([host, port]) => socket({ host, port }),
  pipe: (p) => socket({ path: p }),
  site: async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); return `status ${r.status} ${(await r.text()).slice(0, 40)}` },
  // Straight to the proxy, whatever the list of addresses that skip it says. With an agent of its own, because
  // Node's uses the proxy itself where that list is empty, as on Windows, and then refuses to send this.
  proxied: (url) => new Promise((resolve, reject) => {
    const proxy = new URL(process.env.http_proxy ?? process.env.HTTP_PROXY)
    const auth = Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")
    http.get({ agent: new http.Agent(), host: proxy.hostname, port: proxy.port, path: url, headers: { "proxy-authorization": `Basic ${auth}`, host: new URL(url).host } }, (r) => {
      let body = ""
      r.on("data", (d) => (body += d))
      r.on("end", () => (r.headers["x-proxy-error"] || r.statusCode === 407 ? reject(new Error(`refused ${r.statusCode}`)) : resolve(`${r.statusCode} ${body}`)))
    }).on("error", reject)
  }),
  env: () => JSON.stringify(process.env),
}
// Behind a proxy, only the innermost error says what the proxy answered: 403 is a refusal, 502 a site it couldn't reach.
const why = (e) => String(e.cause?.cause?.message ?? e.cause?.code ?? e.code ?? e.message)
const results = {}
for (const [name, [kind, value]] of Object.entries(JSON.parse(fs.readFileSync("probe.json", "utf8")))) {
  try { results[name] = { ok: true, value: String(await tries[kind](value)) } } catch (e) { results[name] = { ok: false, value: why(e) } }
}
fs.writeFileSync("results.json", JSON.stringify(results))
