// The thread that works out what texts mean. It opens no database, is told no
// more than the text, and keeps nothing between two.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { parentPort, workerData } from "node:worker_threads"
import { piecesOf } from "./model.ts"
import type { Answered, Asked } from "./meaning.ts"

type Tensor = { data: Float32Array; dims: number[] }
type Runtime = {
  env: { wasm: { wasmPaths: string; numThreads: number } }
  Tensor: new (type: "int64", data: BigInt64Array, dims: number[]) => unknown
  InferenceSession: { create(model: Uint8Array, o: object): Promise<{ inputNames: string[]; outputNames: string[]; run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>> }> }
}
const { dir } = workerData as { dir: string }, at = (name: string) => path.join(dir, name)
const runtime = await import(pathToFileURL(at("ort.wasm.min.mjs")).href) as Runtime
runtime.env.wasm.wasmPaths = pathToFileURL(dir + path.sep).href
runtime.env.wasm.numThreads = 1 // the rest of the computer is for everything else
// Only the list of pieces is read out of this file. The rest of it, twice as much, says the same another way.
const vocabulary = (() => {
  const all = fs.readFileSync(at("tokenizer.json")), from = all.indexOf('"vocab"'), to = all.lastIndexOf("}", all.indexOf('"merges"', from))
  return new Map(Object.entries((JSON.parse(`{${all.toString("utf8", from, to + 1)}}`) as { vocab: Record<string, number> }).vocab))
})()
const bytes = fs.readFileSync(at("model.onnx")), session = await runtime.InferenceSession.create(bytes, { executionProviders: ["wasm"] })
bytes.buffer.transfer(0) // the runtime has its own copy, so these 124 MB are given back now and not at some later time

async function meaningOf(text: string): Promise<Float32Array> {
  const pieces = piecesOf(vocabulary, text), n = pieces.length, tensor = (data: BigInt64Array) => new runtime.Tensor("int64", data, [1, n])
  const all: Record<string, unknown> = { input_ids: tensor(BigInt64Array.from(pieces, BigInt)), attention_mask: tensor(new BigInt64Array(n).fill(1n)), token_type_ids: tensor(new BigInt64Array(n)) }
  const { data, dims } = (await session.run(Object.fromEntries(session.inputNames.map((name) => [name, all[name]]))))[session.outputNames[0]!]!
  // What each piece means here, taken together.
  const wide = dims.at(-1)!, sum = new Float32Array(wide)
  for (let i = 0; i < data.length; i++) sum[i % wide]! += data[i]!
  const length = Math.hypot(...sum)
  return sum.map((x) => x / length)
}

let last = Promise.resolve()
parentPort!.on("message", ({ nr, text }: Asked) => {
  last = last.then(async () => {
    let answer: Answered
    try { answer = { nr, vector: await meaningOf(text) } } catch (e) { answer = { nr, failed: (e as Error).name } } // its message could hold the text
    parentPort!.postMessage(answer)
  }).catch(() => {}) // the next one gets its answer all the same
})
parentPort!.postMessage("ready")
