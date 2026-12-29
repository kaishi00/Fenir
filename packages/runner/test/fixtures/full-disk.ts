// Loaded into a holder with --import: saving an outcome fails while a file named "full" sits beside its record.
import fs from "node:fs"
import path from "node:path"

const real = fs.writeSync
const full = path.join(process.argv[2]!, "full")
fs.writeSync = ((...args: Parameters<typeof fs.writeSync>) => {
  if (fs.existsSync(full) && String(args[1]).includes('"outcome"')) {
    real(1, "refused\n")
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" })
  }
  return real(...args)
}) as typeof fs.writeSync
