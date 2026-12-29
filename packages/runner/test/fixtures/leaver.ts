// Starts a child in a session of its own, and ends before it.
import { spawn } from "node:child_process"
import fs from "node:fs"

const [file, role] = process.argv.slice(2)
if (role === "child") {
  fs.appendFileSync(file!, `${process.pid}\n`)
  setInterval(() => {}, 1000)
} else spawn(process.execPath, [import.meta.filename, file!, "child"], { detached: true, stdio: "ignore" }).unref()
