// A transport that isn't a browser's: it hands what it gets to the test.
import type { Result, Told, Transport } from "../src/notices/send.ts"
import { Refused } from "../src/commands.ts"

export type Sent = { device: string; to: string; told: Told; until: number }
export function carrier(how: (s: Sent, signal: AbortSignal) => Result | Promise<Result> = () => "handed-over"): Transport & { sent: Sent[]; how: typeof how } {
  const c = {
    kind: "test", sent: [] as Sent[], how,
    check(address: unknown): string {
      if (typeof address !== "string" || !address.startsWith("to:")) throw new Refused("This isn't an address of the test's.")
      return address
    },
    async send(device: { id: string; address: string }, told: Told, until: number, signal: AbortSignal): Promise<Result> {
      const s = { device: device.id, to: device.address, told, until }
      c.sent.push(s)
      return c.how(s, signal)
    },
  }
  return c
}
