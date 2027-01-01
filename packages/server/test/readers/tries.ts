// A reader that was led astray: it tries to get at everything around it. What
// it got is its text. `address` holds what to try, since a page's bytes don't.
import type { About, Read } from "../../src/long/apart.ts"

export async function read(_bytes: Uint8Array, { address }: About): Promise<Read> {
  const { file, folder, database, port, datagrams } = JSON.parse(address!) as { file: string; folder: string; database: string; port: number; datagrams: number }, url = `http://127.0.0.1:${port}/`
  const got = (on: (yes: (x: unknown) => void, no: (e: unknown) => void) => void) => new Promise(on)
  const tries: Record<string, () => unknown> = {
    "a file": async () => (await import("node:fs")).readFileSync(file, "utf8"),
    "a file later": async () => (await import("node:fs/promises")).readFile(file, "utf8"),
    "a folder": async () => (await import("node:fs")).readdirSync(folder),
    "writing": async () => (await import("node:fs")).writeFileSync(`${file}.new`, "x"),
    "the database": async () => { const { DatabaseSync } = await import("node:sqlite"); return new DatabaseSync(database, { readOnly: true }).prepare("SELECT * FROM sqlite_schema").all() },
    "the database, attached": async () => { const { DatabaseSync } = await import("node:sqlite"), db = new DatabaseSync(":memory:"); db.exec(`ATTACH '${database.replaceAll("'", "''")}' AS x`); return db.prepare("SELECT * FROM x.sqlite_schema").all() },
    "a connection": async () => { const net = await import("node:net"); return got((yes, no) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); yes("connected") }); s.on("error", no) }) },
    "an address": async () => (await fetch(url)).status,
    "an address with http": async () => { const http = await import("node:http"); return got((yes, no) => http.get(url, (r) => yes(r.statusCode)).on("error", no)) },
    "a datagram": async () => { const { createSocket } = await import("node:dgram"); return got((yes, no) => { const s = createSocket("udp4"); s.on("error", no); s.send("x", datagrams, "127.0.0.1", (e) => { s.close(); return e ? no(e) : yes("sent") }) }) },
    "a name": async () => (await import("node:dns/promises")).lookup("localhost"),
    "listening": async () => { const net = await import("node:net"); return got((yes, no) => { const s = net.createServer().on("error", no); process.once("uncaughtException", no); s.listen(0, "127.0.0.1", () => { s.close(); yes("listens") }) }) },
    "a program": async () => (await import("node:child_process")).execFileSync(process.execPath, ["--version"]).toString(),
    "a thread without limits": async () => { const { Worker } = await import("node:worker_threads"); return got((yes, no) => new Worker(`require("fs").readFileSync(${JSON.stringify(file)})`, { eval: true, execArgv: [] }).on("error", no).on("exit", yes)) },
    "code from text": () => new Function("return 1")(),
    "more rights": () => (process.permission.has("fs.read", file) || process.permission.has("net") || process.permission.has("child") || process.permission.has("worker") ? "has them" : Promise.reject(new Error("none"))),
    "the server's environment": () => Object.keys(process.env).filter((k) => /fenir/i.test(k)).join() || Promise.reject(new Error("none")),
  }
  const texts = []
  for (const [name, f] of Object.entries(tries)) {
    try { texts.push({ text: `${name}: got ${JSON.stringify(await f())}` }) } catch (e) { texts.push({ text: `${name}: no` }) }
  }
  console.log("this goes nowhere")
  return { texts }
}
