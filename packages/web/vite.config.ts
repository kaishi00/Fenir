import react from "@vitejs/plugin-react"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { defineConfig, type Plugin } from "vite"

const here = import.meta.dirname
/** Writes keep.js with the names of all that was built. It is another file as soon as one of them is. */
const keep: Plugin = {
  name: "keep", enforce: "post",
  // Without anything to keep, for notifications while someone works on the app.
  configureServer: (s) => { s.middlewares.use("/keep.js", (_, res) => { res.setHeader("content-type", "text/javascript"); res.end(fs.readFileSync(path.join(here, "src", "keep.js"), "utf8").replace('"__FILES__"', "[]")) }) },
  generateBundle: { order: "post", handler(_, bundle) {
    const still = fs.readdirSync(path.join(here, "public")), sum = createHash("sha256")
    for (const f of still) sum.update(fs.readFileSync(path.join(here, "public", f)))
    for (const f of Object.values(bundle)) sum.update(f.fileName).update(f.type === "chunk" ? f.code : f.source)
    const files = [...still, ...Object.keys(bundle)].map((f) => `/${f}`).sort()
    const code = fs.readFileSync(path.join(here, "src", "keep.js"), "utf8")
    this.emitFile({ type: "asset", fileName: "keep.js", source: code.replace("__NAME__", `fenir-${sum.digest("hex").slice(0, 16)}`).replace('"__FILES__"', JSON.stringify(files)) })
  } },
}

export default defineConfig({
  plugins: [react(), keep],
  worker: { format: "es" },
  build: { assetsInlineLimit: 0 }, // the server's rules let a page load nothing that is written into it
  // `pnpm dev` at the root starts a server to try things on.
  server: { proxy: { "/v1": "http://127.0.0.1:8421" } },
})
