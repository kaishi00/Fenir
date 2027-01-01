// Copies parts of a folder into another one: copy.mjs <from> <to> <name>...
// Its links lead into the copy. On Windows, pnpm's name whole paths, so as they are they would lead back.
import fs from "node:fs"
import path from "node:path"

const [from, to, ...names] = process.argv.slice(2).map((x, i) => (i < 2 ? path.resolve(x) : x))
function copy(name) {
  const at = path.join(from, name), there = path.join(to, name), is = fs.lstatSync(at)
  if (is.isSymbolicLink()) {
    const leads = path.relative(from, path.resolve(path.dirname(at), fs.readlinkSync(at)))
    if (leads.startsWith("..") || path.isAbsolute(leads)) throw new Error(`${at} leads out of ${from}`)
    fs.symlinkSync(path.join(to, leads), there, "junction")
  } else if (is.isDirectory()) {
    fs.mkdirSync(there, { recursive: true })
    for (const one of fs.readdirSync(at)) copy(path.join(name, one))
  } else fs.copyFileSync(at, there)
}
for (const name of names) copy(name)
