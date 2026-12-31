// Hands over the access token that Fenir itself would use now, renewed by Fenir's own code in the server's own data if it is about to end.
//   node token.ts <Fenir's code> <the server's data, with that server stopped> <file in /dev/shm>
// One request of a few tokens. It prints only when the token ends.
import fs from "node:fs"; import path from "node:path"; import { pathToFileURL } from "node:url"
const [, , fenir, dir, to] = process.argv as string[], load = (f: string) => import(pathToFileURL(path.join(fenir!, "packages/server/src", f)).href), { openServer } = await load("storage.ts"), { openChatGPT } = await load("chatgpt.ts")
if (!to!.startsWith("/dev/shm/")) throw new Error("Only into /dev/shm.")
const server = openServer(dir!), plan = openChatGPT(server), all = server.db.prepare("SELECT id, space FROM people").all().filter((p: any) => { try { return plan.signedIn(server.access(p.id, p.space)) } catch { return false } })
if (all.length !== 1) throw new Error(`${all.length} people have signed in to ChatGPT here.`)
const real = globalThis.fetch; let token = ""
globalThis.fetch = async (i: any, o: any) => { const r = new Request(i, o); if (r.url === "https://api.openai.com/v1/responses") token = (r.headers.get("authorization") ?? "").replace("Bearer ", ""); return real(r) }
try {
  const a = await plan.ask(server.access(all[0].id, all[0].space), { model: "gpt-6.2-sol", system: "Be brief.", messages: [{ from: "person", text: "Say OK." }], tools: [], signal: AbortSignal.timeout(60_000), write() {}, heard() {} })
  if (!("text" in a) || !token) throw new Error(`The plan didn't answer: ${"wait" in a ? a.wait : "no token"}`)
  fs.writeFileSync(to!, `${token}\n`, { mode: 0o600 })
  let ends = ""; try { ends = new Date(JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()).exp * 1000).toISOString() } catch {}
  console.log(`Ready. Ends ${ends || "at a time that it doesn't say"}.`)
} finally { plan.close(); server.close() }
