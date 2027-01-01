// Short recordings to try things with, which every browser that knows their kind can play. Made with FFmpeg: a test picture and a hum.
import fs from "node:fs"

export const clip = (name: "clip.webm" | "clip.mp4" | "voice.m4a" | "voice.mp3" | "voice.mp4" | "voice.ogg" | "voice.wav" | "voice.webm"): Buffer => fs.readFileSync(new URL(`./media/${name}`, import.meta.url))
