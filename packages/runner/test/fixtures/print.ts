// Prints a lot, or bytes that aren't text.
import fs from "node:fs"

function write(bytes: Uint8Array) { for (let at = 0; at < bytes.length;) at += fs.writeSync(1, bytes, at) }
if (process.argv[2] === "big") {
  const block = Buffer.alloc(1 << 20, "0123456789abcdef")
  write(Buffer.from("first"))
  for (let i = 0; i < 2048; i++) write(block)
  write(Buffer.from("last"))
} else write(Buffer.concat([Buffer.from("héllo "), Buffer.from([0xff, 0xfe, 0x00, 0xc3])]))
