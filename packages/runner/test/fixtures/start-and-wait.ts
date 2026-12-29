// Stands in for the runner: starts a holder, then waits to be killed.
import { startHolder } from "../../src/holder.ts"

startHolder(process.argv[2]!)
console.log("started")
setInterval(() => {}, 1000)
