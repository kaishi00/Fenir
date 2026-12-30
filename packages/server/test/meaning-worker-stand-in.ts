// In place of the thread with the model: knows a few words that mean the same.
import { parentPort } from "node:worker_threads"
import type { Asked } from "../src/memory/meaning.ts"

const alike = [["canoe", "vessel", "kayak"], ["walnuts", "pecans", "pesto"], ["trumpet", "brass"]]
parentPort!.on("message", ({ nr, text }: Asked) => {
  if (/\bhang/.test(text)) return
  if (text.includes("break")) process.exit(1)
  if (text.includes("fail")) return parentPort!.postMessage({ nr, failed: "Error" })
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [], found = alike.map((all) => (words.some((w) => all.includes(w)) ? 1 : 0)), length = Math.hypot(...found) || 1
  parentPort!.postMessage({ nr, vector: Float32Array.from([...found.map((x) => x / length)]) })
})
parentPort!.postMessage("ready")
