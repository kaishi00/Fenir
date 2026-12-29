// A command with a child and a grandchild. Each writes down its process id.
// With "stubborn", each also ignores a polite request to stop.
import { spawn } from "node:child_process"
import fs from "node:fs"

const [file, depth, mood] = process.argv.slice(2)
if (mood === "stubborn") process.on("SIGTERM", () => {})
if (Number(depth) > 1) spawn(process.execPath, [import.meta.filename, file!, String(Number(depth) - 1), mood!], { stdio: "inherit" })
fs.appendFileSync(file!, `${process.pid}\n`)
setInterval(() => {}, 1000)
