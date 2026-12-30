// The thread that works out what texts mean. It opens no database, is told no
// more than the text, and keeps nothing between two.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { parentPort, workerData } from "node:worker_threads"
import { before, piecesOf } from "./model.ts"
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
const vocabulary = new Map(Object.entries((JSON.parse(fs.readFileSync(at("tokenizer.json"), "utf8")) as { model: { vocab: Record<string, number> } }).model.vocab))
const session = await runtime.InferenceSession.create(fs.readFileSync(at("model.onnx")), { executionProviders: ["wasm"] })

async function meaningOf(text: string): Promise<Float32Array> {
  const pieces = piecesOf(vocabulary, text), n = pieces.length, tensor = (data: BigInt64Array) => new runtime.Tensor("int64", data, [1, n])
  const all: Record<string, unknown> = { input_ids: tensor(BigInt64Array.from(pieces, BigInt)), attention_mask: tensor(new BigInt64Array(n).fill(1n)), token_type_ids: tensor(new BigInt64Array(n)) }
  const { data, dims } = (await session.run(Object.fromEntries(session.inputNames.map((name) => [name, all[name]]))))[session.outputNames[0]!]!
  const first = Float32Array.from(data.subarray(0, dims.at(-1))), length = Math.hypot(...first)
  return first.map((x) => x / length)
}

let last = Promise.resolve()
parentPort!.on("message", ({ nr, text, kind }: Asked) => {
  last = last.then(async () => {
    let answer: Answered
    try { answer = { nr, vector: await meaningOf(before[kind] + text) } } catch (e) { answer = { nr, failed: (e as Error).name } } // its message could hold the text
    parentPort!.postMessage(answer)
  })
})
parentPort!.postMessage("ready")
