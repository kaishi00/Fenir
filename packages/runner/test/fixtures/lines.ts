// Prints so many lines, and in one of them something of its own.
const [count, at, what] = process.argv.slice(2)
let all = ""
for (let i = 1; i <= Number(count); i++) all += i === Number(at) ? `${what}\n` : `line ${i} of ${count}\n`
process.stdout.write(all)
