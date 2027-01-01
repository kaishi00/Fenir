// What an installation has done to everyone's data, as the server's own account. Only `may` is for while a server runs. It is the program of the
// version that is installed, since that one knows the data's shape. scripts/setup/server.sh and server.ps1 start it.
//   node change.ts may <folder>              ends with 3 if an update may not start now: something is at work, or its hours are over
//   node change.ts before <folder> [idle]    makes a copy and prints its id. With `idle` it does the same first
//   node change.ts back <folder> <id>        puts that copy back, and sets aside what is there
import { installed } from "./release.ts"
import { goBack, makeCopy, tidyCopies } from "./copies.ts"
import { mayIn } from "./when.ts"
import { look } from "../storage.ts"
import path from "node:path"

const [what, dir, more] = process.argv.slice(2)
const may = (dir: string): boolean => { const db = look(path.join(dir, "server.db")); try { return mayIn(db, dir) === "go" } finally { db.close() } }
if (what === "may" && dir && more === undefined) { if (!may(dir)) process.exitCode = 3 } else if (what === "before" && dir && (more === undefined || more === "idle")) {
  if (more === "idle" && !may(dir)) process.exitCode = 3
  else {
    const copy = makeCopy(dir, installed()?.version ?? "source")
    tidyCopies(dir, { copies: null, aside: null }) // only this one, whatever the owner chose
    console.log(copy.id)
  }
// The newer version may have done something before it ended, such as send a reminder, so what there is now is kept.
} else if (what === "back" && dir && more) goBack(dir, more, { ran: true })
else throw new Error("Usage: change.ts may <folder> | before <folder> [idle] | back <folder> <id>")
