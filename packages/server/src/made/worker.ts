// The thread that builds one file, and then ends.
import { parentPort, workerData } from "node:worker_threads"
import { build, type Asked } from "./build.ts"
import { CantMake } from "./office.ts"

try { parentPort!.postMessage(await build(workerData as Asked)) } catch (e) {
  if (!(e instanceof CantMake)) throw e
  parentPort!.postMessage({ problem: e.message })
}
