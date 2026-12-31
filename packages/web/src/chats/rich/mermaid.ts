import mermaid from "mermaid"

export type Picture = { src: string; width: number; height: number }
/** More would take longer to draw than a click may wait. */
const most = 20_000
/** Undefined if it can't be read. `room`: how wide it should be, if it can. */
export async function draw(text: string, c: Record<string, string>, light: boolean, room: number): Promise<Picture | undefined> {
  if (text.length > most) return undefined
  const series = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [[`pie${i + 1}`, c[`--series-${i + 1}`]!], [`cScale${i}`, c[`--series-${i + 1}`]!], [`git${i}`, c[`--series-${i + 1}`]!]]).flat())
  const { svg, width, height } = await mermaid.render("d", text, {
    availableWidth: room,
    config: {
      securityLevel: "strict", theme: "base", darkMode: !light, output: { cssVariables: false }, gantt: { axisFormat: "%b %d" },
      themeVariables: {
        ...series, darkMode: String(!light), background: c["--bg"]!, mainBkg: c["--raised-more"]!, primaryColor: c["--raised-more"]!, primaryTextColor: c["--ink"]!, primaryBorderColor: c["--turn"]!,
        secondaryColor: c["--raised"]!, secondaryTextColor: c["--ink"]!, secondaryBorderColor: c["--edge"]!, tertiaryColor: c["--raised"]!, tertiaryTextColor: c["--ink"]!, tertiaryBorderColor: c["--edge"]!,
        lineColor: c["--muted"]!, textColor: c["--ink"]!, titleColor: c["--ink"]!, edgeLabelBackground: c["--bg"]!, clusterBkg: c["--raised"]!, clusterBorder: c["--edge"]!,
        pieStrokeColor: c["--bg"]!, pieOuterStrokeColor: c["--bg"]!, noteBkgColor: c["--raised"]!, noteTextColor: c["--ink"]!, noteBorderColor: c["--edge"]!,
      },
    } as Parameters<typeof mermaid.render>[2] extends { config?: infer C } | undefined ? C : never,
  })
  // As a picture it needs a size of its own.
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace('width="100%"', `width="${width}" height="${height}"`))}`, width, height }
}
