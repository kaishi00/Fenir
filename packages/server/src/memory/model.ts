// The small model that says what a text means, as numbers: which files it needs,
// and what it is asked. It runs on this computer, in worker threads' own time,
// and nothing of what it reads leaves the computer.

/** Whose numbers they are. Another model makes others, so this changes with the files. */
export const model = "bekko-embedding-v1-a25m/44f0b8af/uint8"

export type File = { name: string; from: string; size: number; sha256: string }
const runtime = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist", weights = "https://huggingface.co/hotchpotch/bekko-embedding-v1-a25m/resolve/44f0b8af0f487acd0ccf1a7cb7ae7a29a6dfc09c"
/** ONNX Runtime for WebAssembly (MIT), which is the same on every system, and the model (MIT), which knows many languages. What doesn't have this fingerprint is never used. */
export const files: File[] = [
  { name: "ort.wasm.min.mjs", from: `${runtime}/ort.wasm.min.mjs`, size: 53_725, sha256: "c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234" },
  { name: "ort-wasm-simd-threaded.mjs", from: `${runtime}/ort-wasm-simd-threaded.mjs`, size: 24_738, sha256: "30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3" },
  { name: "ort-wasm-simd-threaded.wasm", from: `${runtime}/ort-wasm-simd-threaded.wasm`, size: 14_848_852, sha256: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d" },
  { name: "tokenizer.json", from: `${weights}/tokenizer.json`, size: 34_363_442, sha256: "8bd47075711f75a143d1b78e01a41cc65c1c591b00d3cfeffc23db07adce1392" },
  { name: "model.onnx", from: `${weights}/onnx/model_quint8_avx2_not_recommended.onnx`, size: 124_034_810, sha256: "0048a14dfdc9adc105920810e4faa467ce66b5311f863ebb5e22cf4842e09c3b" }, // as its name says, its makers advise the one of 199 MB. This one found as much with our cases
]
const mostPieces = 512, unknown = "<unk>"
/** What the text is for the model: the numbers of its pieces. Each word begins as its letters, and the two that the model learned first become one, again and again. */
export function piecesOf(vocabulary: ReadonlyMap<string, number>, text: string): number[] {
  const id = (piece: string) => vocabulary.get(piece), found = [id("<bos>")!], never = Infinity
  for (const [word] of `\u2581${text.trim().replace(/\s+/g, "\u2581")}`.matchAll(/\u2581?[^\u2581]+|\u2581/g)) {
    // A letter that it doesn't know is spelled out in bytes.
    const parts = [...word].flatMap((c) => (id(c) !== undefined ? [c] : Array.from(new TextEncoder().encode(c), (b) => `<0x${b.toString(16).toUpperCase().padStart(2, "0")}>`)))
    const both = (i: number) => (i + 1 < parts.length ? id(parts[i]! + parts[i + 1]!) ?? never : never), ranks = parts.map((_, i) => both(i))
    for (;;) {
      let at = -1, first = never
      for (let i = 0; i < ranks.length; i++) if (ranks[i]! < first) { first = ranks[i]!; at = i }
      if (at < 0) break
      parts.splice(at, 2, parts[at]! + parts[at + 1]!)
      ranks.splice(at + 1, 1)
      ranks[at] = both(at)
      if (at) ranks[at - 1] = both(at - 1)
    }
    for (const p of parts) found.push(id(p) ?? id(unknown)!)
    if (found.length >= mostPieces) break
  }
  return [...found.slice(0, mostPieces - 1), id("<eos>")!]
}
