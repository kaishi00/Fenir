// The web app's built files. An address that isn't a file gets index.html,
// since the app works those out itself.
import fs from "node:fs/promises"
import type http from "node:http"
import path from "node:path"
import { smaller } from "./compress.ts"

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
}
/** Pictures and fonts are packed already. */
const loose = new Set([".html", ".js", ".css", ".json", ".webmanifest", ".svg", ".txt"])
/** What an answer of a model holds can't run or load anything, whatever the app does with it. */
const headers = {
  "content-security-policy": "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
}

/** Answers and returns true, unless the request is for the API. */
export function files(folder: string): (req: http.IncomingMessage, res: http.ServerResponse) => Promise<boolean> {
  /** Undefined unless it is a file that really is in the folder, wherever links lead. */
  async function find(at: string): Promise<{ file: string; data: Buffer } | undefined> {
    try {
      const root = await fs.realpath(folder), file = await fs.realpath(path.join(root, decodeURIComponent(at)))
      const inside = path.relative(root, file)
      if (!inside || inside.split(path.sep)[0] === ".." || path.isAbsolute(inside)) return undefined
      return { file, data: await fs.readFile(file) }
    } catch { return undefined }
  }
  return async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") return false
    const at = URL.parse(req.url ?? "/", "http://fenir")?.pathname ?? "/"
    if (at === "/v1" || at.startsWith("/v1/")) return false
    const asked = await find(at), found = asked ?? await find("/index.html")
    if (!found) res.writeHead(404, { ...headers, "content-type": "text/plain; charset=utf-8" }).end("The web app isn't there")
    else {
      const type = path.extname(found.file), sent = loose.has(type) ? await smaller(req, found.data) : { data: found.data, headers: { "content-length": found.data.length } }
      res.writeHead(200, {
        ...headers, ...sent.headers, "content-type": types[type] ?? "application/octet-stream",
        // The build names these after what is in them.
        "cache-control": asked && at.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      }).end(req.method === "HEAD" ? undefined : sent.data)
    }
    return true
  }
}
