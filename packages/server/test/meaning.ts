// What search by meaning downloads, from a place of our own and much smaller.
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import http from "node:http"
import type { AddressInfo } from "node:net"
import type { TestContext } from "node:test"
import type { Options } from "../src/memory/meaning.ts"

export async function meaningStandIn(t: TestContext, o: { answer?: (name: string, data: Buffer, res: http.ServerResponse) => boolean } = {}): Promise<Options & { asked: string[] }> {
  const all = new Map(["one.mjs", "two.onnx"].map((name) => [name, randomBytes(50_000)])), asked: string[] = []
  const web = http.createServer((req, res) => {
    const name = req.url!.slice(1), data = all.get(name)!
    asked.push(name)
    if (!o.answer?.(name, data, res)) res.end(data)
  }).listen(0, "127.0.0.1")
  await once(web, "listening")
  t.after(() => { web.closeAllConnections(); web.close() })
  return {
    asked, worker: new URL("./meaning-worker-stand-in.ts", import.meta.url),
    files: [...all].map(([name, data]) => ({ name, from: `http://127.0.0.1:${(web.address() as AddressInfo).port}/${name}`, size: data.length, sha256: createHash("sha256").update(data).digest("hex") })),
  }
}
