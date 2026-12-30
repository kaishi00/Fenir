// The small model that says what a text means, as numbers: which files it needs,
// and what it is asked. It runs on this computer, in worker threads' own time,
// and nothing of what it reads leaves the computer.

/** Whose numbers they are. Another model makes others, so this changes with the files. */
export const model = "snowflake-arctic-embed-xs/d8c86521/int8"

export type File = { name: string; from: string; size: number; sha256: string }
const runtime = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist", weights = "https://huggingface.co/Snowflake/snowflake-arctic-embed-xs/resolve/d8c86521100d3556476a063fc2342036d45c106f"
/** ONNX Runtime for WebAssembly (MIT), which is the same on every system, and the model (Apache 2.0). What doesn't have this fingerprint is never used. */
export const files: File[] = [
  { name: "ort.wasm.min.mjs", from: `${runtime}/ort.wasm.min.mjs`, size: 53_725, sha256: "c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234" },
  { name: "ort-wasm-simd-threaded.mjs", from: `${runtime}/ort-wasm-simd-threaded.mjs`, size: 24_738, sha256: "30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3" },
  { name: "ort-wasm-simd-threaded.wasm", from: `${runtime}/ort-wasm-simd-threaded.wasm`, size: 14_848_852, sha256: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d" },
  { name: "tokenizer.json", from: `${weights}/tokenizer.json`, size: 711_649, sha256: "91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854" },
  { name: "model.onnx", from: `${weights}/onnx/model_quantized.onnx`, size: 22_972_992, sha256: "e6aa5e656466a73d7c3111e9a3378bd13e5b93af30eaac2b3f13fd56692589a1" },
]
/** What stands before a question, as the model was taught. A memory has nothing before it. */
export const before = { asked: "Represent this sentence for searching relevant passages: ", kept: "" }
export type Kind = keyof typeof before

const mostPieces = 512, longestWord = 100
/** What the text is for the model: the numbers of its pieces, as BERT takes words apart. */
export function piecesOf(vocabulary: ReadonlyMap<string, number>, text: string): number[] {
  const clean = text.replace(/[\0\ufffd]|(?![\t\n\r])\p{C}/gu, "").replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{2ceaf}\u{2f800}-\u{2fa1f}]/gu, " $& ").toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "")
  const id = (piece: string) => vocabulary.get(piece)!, found = [id("[CLS]")]
  for (const [word] of clean.matchAll(/[!-/:-@[-`{-~]|\p{P}|[^\s!-/:-@[-`{-~\p{P}]+/gu)) {
    const letters = [...word], pieces: number[] = []
    for (let at = 0; at < letters.length;) {
      let end = letters.length, piece: number | undefined
      if (letters.length <= longestWord) for (; end > at && (piece = vocabulary.get((at ? "##" : "") + letters.slice(at, end).join(""))) === undefined;) end--
      if (piece === undefined) { pieces.splice(0, Infinity, id("[UNK]")); break }
      pieces.push(piece)
      at = end
    }
    found.push(...pieces)
    if (found.length >= mostPieces) break
  }
  return [...found.slice(0, mostPieces - 1), id("[SEP]")]
}
