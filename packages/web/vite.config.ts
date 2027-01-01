import react from "@vitejs/plugin-react"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { defineConfig, type Plugin, type Rolldown } from "vite"

const here = import.meta.dirname
/** What draws formulas, colors and diagrams (src/chats/rich) is as large as the rest together, so only who needs it gets it. All that only this brings along. */
function later(bundle: Rolldown.OutputBundle): Set<string> {
  const chunks = Object.values(bundle).filter((f) => f.type === "chunk"), of = new Map(chunks.map((c) => [c.fileName, c])), first = new Set<string>()
  const go = (name: string) => {
    const c = of.get(name)
    if (!c || first.has(name)) return
    first.add(name)
    for (const next of [...c.imports, ...c.dynamicImports]) if (!of.get(next)?.facadeModuleId?.replaceAll("\\", "/").includes("/src/chats/rich/") || c.imports.includes(next)) go(next)
  }
  for (const c of chunks) if (c.isEntry) go(c.fileName)
  const brings = (c: Rolldown.OutputChunk) => [c.fileName, ...(c.viteMetadata?.importedCss ?? []), ...(c.viteMetadata?.importedAssets ?? [])], now = new Set(chunks.filter((c) => first.has(c.fileName)).flatMap(brings))
  return new Set(chunks.filter((c) => !first.has(c.fileName)).flatMap(brings).filter((f) => !now.has(f)))
}
/**
 * Some browsers remember for good that a part of the app couldn't be fetched, so asking again would never help. Now nothing is
 * imported before all of it has come (`fenirLoad` in src/chats/rich/load.ts).
 */
const again: Plugin = { name: "again", apply: "build", renderChunk: { order: "post", handler(code, chunk, _, { chunks }) {
  if (!chunk.dynamicImports.length) return null
  const needs = (name: string, all = new Set<string>()) => { if (!all.has(name) && chunks[name]) { all.add(name); for (const n of chunks[name].imports) needs(n, all) } return all }
  const file = (from: string) => path.posix.join(path.posix.dirname(chunk.fileName), from)
  return { code: code.replace(/\bimport\(\s*(["'`])(\.[^"'`]+)\1\s*\)/g, (whole, _, from) => (chunks[file(from)] ? `fenirLoad(${JSON.stringify([...needs(file(from))])},()=>${whole})` : whole)), map: null }
} } }
/** Every browser Fenir runs in reads woff2. */
const oneFont: Plugin = { name: "one-font", enforce: "pre", transform: { filter: { id: /katex\.css/ }, handler: (code) => code.replace(/,\s*url\([^)]*\.(woff|ttf)\)\s*format\([^)]*\)/g, "") } }

/** Writes keep.js with the names of all that was built. It is another file as soon as one of them is. */
const keep: Plugin = {
  name: "keep", enforce: "post",
  // Without anything to keep, for notifications while someone works on the app.
  configureServer: (s) => { s.middlewares.use("/keep.js", (_, res) => { res.setHeader("content-type", "text/javascript"); res.end(fs.readFileSync(path.join(here, "src", "keep.js"), "utf8").replace('"__FILES__"', "[]")) }) },
  generateBundle: { order: "post", handler(_, bundle) {
    // The words of a language are kept only where it is spoken (src/keep.js).
    const all = fs.readdirSync(path.join(here, "public"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(path.join(here, "public"), path.join(f.parentPath, f.name)).replaceAll("\\", "/")).sort()
    const still = all.filter((f) => !f.startsWith("words/")), sum = createHash("sha256")
    for (const f of all) sum.update(fs.readFileSync(path.join(here, "public", f)))
    for (const f of Object.values(bundle)) sum.update(f.fileName).update(f.type === "chunk" ? f.code : f.source)
    const not = later(bundle), files = [...still, ...Object.keys(bundle).filter((f) => !not.has(f))].map((f) => `/${f}`).sort()
    const code = fs.readFileSync(path.join(here, "src", "keep.js"), "utf8")
    this.emitFile({ type: "asset", fileName: "keep.js", source: code.replace("__NAME__", `fenir-${sum.digest("hex").slice(0, 16)}`).replace('"__FILES__"', JSON.stringify(files)) })
  } },
}

export default defineConfig({
  plugins: [react(), oneFont, again, keep],
  worker: { format: "es" },
  build: { assetsInlineLimit: 0, modulePreload: false }, // the server's rules let a page load nothing that is written into it
  // `pnpm dev` at the root starts a server to try things on.
  server: { proxy: { "/v1": "http://127.0.0.1:8421" } },
})
