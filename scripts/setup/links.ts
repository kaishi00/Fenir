// A release holds no links, since neither a zip nor every account on Windows can make them. This puts back those from
// node_modules to Fenir's own packages, which can't be in there themselves because Node runs no TypeScript from it:
//   links.ts <the release's folder>
import fs from "node:fs"
import path from "node:path"

const from = path.resolve(process.argv[2]!), scope = path.join(from, "node_modules", "@fenir")
fs.mkdirSync(scope, { recursive: true })
for (const name of fs.readdirSync(path.join(from, "packages"))) {
  const at = path.join(scope, name), to = path.join(from, "packages", name)
  fs.rmSync(at, { force: true, recursive: true }) // a link itself, never what it leads to
  fs.symlinkSync(process.platform === "win32" ? to : path.relative(scope, to), at, "junction")
}
