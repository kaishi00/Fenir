// Prints what a test writes into a file, as it comes: one line of base64 for each piece. An empty one ends it.
import fs from "node:fs"

const file = process.argv[2]!
for (let n = 0; ;) {
  const all = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").slice(0, -1) : []
  for (; n < all.length; n++) {
    if (!all[n]) process.exit(0)
    fs.writeSync(1, Buffer.from(all[n]!, "base64"))
  }
  await new Promise((r) => setTimeout(r, 20))
}
