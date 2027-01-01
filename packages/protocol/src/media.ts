// Sound and video, told by their first bytes, as the server and every app have to tell them. A name says nothing.

const word = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
/** Such as "audio/mpeg", or undefined for anything else. Some kinds hold sound or video alike, and only a look at the rest tells which: those are said to be video, and Ogg to be sound. */
export function mediaOf(b: Uint8Array): string | undefined {
  if (b[0] === 0 && b[1] === 0 && word(b, 4, 8) === "ftyp") { // its size is before it, which no text begins with
    const brand = word(b, 8, 12)
    if (/^(?:hei[cxms]|hev[cxms]|mif1|msf1|avi[fs])$/.test(brand)) return undefined // a picture
    return brand === "qt  " ? "video/quicktime" : /^M4[AB] $/.test(brand) ? "audio/mp4" : "video/mp4"
  }
  if (word(b, 0, 4) === "\x1a\x45\xdf\xa3") return "video/webm"
  if (word(b, 0, 4) === "OggS") return "audio/ogg"
  if (word(b, 0, 4) === "RIFF" && word(b, 8, 12) === "WAVE") return "audio/wav"
  if (word(b, 0, 4) === "fLaC") return "audio/flac"
  const [first = 0, second = 0, third = 0, fourth = 0, fifth = 0xff] = b
  if (word(b, 0, 3) === "ID3" && fourth >= 2 && fourth <= 4 && fifth < 0xff) return "audio/mpeg" // with its version, since text can begin with the word
  if (first !== 0xff) return undefined
  if ([0xf0, 0xf1, 0xf8, 0xf9].includes(second) && (third >> 2 & 15) < 13) return "audio/aac"
  // The beginning of a piece of MP3. "\xff\xfe" is how text can begin.
  return [0xe2, 0xe3, 0xf2, 0xf3, 0xfa, 0xfb].includes(second) && third >> 4 > 0 && third >> 4 < 15 && (third >> 2 & 3) !== 3 ? "audio/mpeg" : undefined
}
export const isSound = (type: string | null | undefined): boolean => !!type?.startsWith("audio/")
export const isVideo = (type: string | null | undefined): boolean => !!type?.startsWith("video/")
export const isMedia = (type: string | null | undefined): boolean => isSound(type) || isVideo(type)
