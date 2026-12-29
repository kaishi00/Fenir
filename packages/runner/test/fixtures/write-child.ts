import { writeDurable } from "../../src/records.ts"

const [mode, file, text] = process.argv.slice(2)
if (mode === "claim") console.log(writeDurable(file!, text!, { exclusive: true }))
else
  for (let i = 0; ; i++) {
    writeDurable(file!, (i % 2 ? "b" : "a").repeat(200_000))
    if (i === 0) process.stdout.write("ready\n")
  }
