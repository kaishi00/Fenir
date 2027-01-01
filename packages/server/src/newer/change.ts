// What an installation has done to everyone's data, as the server's own account and while no server runs. It is the program of the
// version that is installed, since that one knows the data's shape. scripts/setup/server.sh and server.ps1 start it.
//   node change.ts before <folder> [idle]    makes a copy and prints its id. With `idle` it ends with 3 if something is at work
//   node change.ts back <folder> <id>        puts that copy back, and sets aside what is there
import { installed } from "./release.ts"
import { goBack, makeCopy, tidyCopies } from "./copies.ts"
import { isIdle, workIn } from "./work.ts"

const [what, dir, more] = process.argv.slice(2)
if (what === "before" && dir && (more === undefined || more === "idle")) {
  if (more === "idle" && !isIdle(workIn(dir))) process.exitCode = 3
  else {
    const copy = makeCopy(dir, installed()?.version ?? "source")
    tidyCopies(dir, { copies: null, aside: null }) // only this one, whatever the owner chose
    console.log(copy.id)
  }
// The newer version may have done something before it ended, such as send a reminder, so this counts as if it had run.
} else if (what === "back" && dir && more) goBack(dir, more, { ran: true })
else throw new Error("Usage: change.ts before <folder> [idle] | back <folder> <id>")
