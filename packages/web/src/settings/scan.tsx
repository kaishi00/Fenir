// A code for a phone's camera. Dark on white in every color scheme, since that is what cameras read.
import { encode } from "uqr"

export function Scan({ text, name }: { text: string; name: string }) {
  const { data, size } = encode(text, { ecc: "L", border: 4 })
  return <svg className="scan" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={name} shapeRendering="crispEdges"><rect width={size} height={size} fill="#fff" /><path fill="#000" d={data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("")} /></svg>
}
