/** "need" and "halt" are the mark at rest, which mark.tsx then dims. */
export type Pose = "idle" | "think" | "speak" | "out" | "hold" | "back" | "done"
/** `x`: seconds since the pose began. `veil`: the large sign, which glows. */
export function paint(canvas: OffscreenCanvas, pose: Pose, x: number, veil: boolean, off?: number): void
/** `f` gives the scheme's version of one of the drawing's colors. `stroke`: 0 for the upper, 1 for the lower. */
export function tint(f: (hex: string, stroke: number) => string): void
/** Drops what was kept for sizes that may never come again. */
export function forgetSizes(): void
