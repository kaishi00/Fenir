// What hearing needs, and where it comes from. Nothing of it is part of Fenir: it is fetched the first time that somebody
// sends a recording, or with the owner's switch, and only the languages that people here speak.
import type { File } from "../fetched.ts"

const speech = "https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84", decoder = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.13.0/dist/esm"
/** FFmpeg for WebAssembly (GPL), which opens recordings of every kind. It runs as a program of its own, beside Fenir. */
export const opening: File[] = [
  { name: "ffmpeg-core.js", from: `${decoder}/ffmpeg-core.js`, size: 114_239, sha256: "3768cf6956aed622263e073851e8fbda70fc18edf6b4daa66d04ae55ed262b5f" },
  { name: "ffmpeg-core.wasm", from: `${decoder}/ffmpeg-core.wasm`, size: 34_716_119, sha256: "835a6df221f059011db44c2d3a77bdfc3028518e505e9deb05c380ccc6fd5996" },
]
const program = (name: string, size: number, sha256: string): File => ({ name: `${name}.wasm`, from: `${speech}/web/${name}.wasm`, size, sha256 })
/** TinyASR (Apache 2.0): the program, what tells speech from noise, and what tells languages apart. */
export const hearing: File[] = [
  program("tinyasr", 885_977, "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7"),
  program("tinyasr-relaxed", 881_201, "02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d"),
  program("tinyasr-mt", 940_066, "80207fee72bef4b7302531f47707c33529e33c2d49f2e6cb9b9f227e8c91676e"),
  program("tinyasr-mt-relaxed", 935_138, "a129bb4e1eb5beabd3bdf544fc0491c7d3231d2f01aad5d1273eeb960dc4923f"),
  { name: "voice", from: `${speech}/models/silero_vad.onnx.gz`, size: 1_936_861, sha256: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13", packed: true },
  { name: "which", from: `${speech}/models/tinylid.bin.gz`, size: 3_878_012, sha256: "3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79", packed: true },
]
/** Its packs, each with the languages that are taken from it. English is in several, and this one was the best with times of day. */
const packs: [name: string, languages: string, size: number, sha256: string][] = [
  ["yue", "yue", 39_728_127, "8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e"],
  ["zh", "zh-Hans zh-Hant", 37_248_441, "5c381dab6ed388ac485c957835e3fe0d67edaebf00c98163b0666dabab478eea"],
  ["en-es-it-pt", "en es it pt", 32_201_841, "7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20"],
  ["am", "am", 36_730_123, "51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827"],
  ["ar", "ar", 31_288_207, "5fe1ead077de58c3ad899b9ca8f25bf64797872ca8f8a380d41a8ed927e8cbb4"],
  ["be", "be", 36_771_925, "550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744"],
  ["bg-sr-hr-bs-sl-mk", "bg sr hr bs sl mk", 36_792_926, "633afa5ce0d5f8395bf340c40d74135e8c688e9039d7a29b2f3793ceb1fe55a9"],
  ["bn", "bn", 35_834_382, "acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791"],
  ["el", "el", 35_845_004, "d3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361"],
  ["fa", "fa", 35_815_700, "aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514"],
  ["fr-de", "fr de", 32_274_593, "bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226"],
  ["gu-bn-pa-si-or-as", "gu pa si or as", 38_290_793, "5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d"],
  ["he", "he", 37_799_563, "dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365"],
  ["hi-mr-ur", "hi mr ur", 31_845_599, "5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840"],
  ["hu-fi-et", "hu fi et", 37_774_766, "1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353"],
  ["id-ms", "id ms", 31_307_751, "6182c427226c7ac59e92690fb86cde8414eba8ecb41af1d048bfb19d0e552756"],
  ["ja", "ja", 38_764_152, "a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7"],
  ["ka-hy", "ka hy", 36_813_389, "28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b"],
  ["kk-ky", "kk ky", 37_766_871, "8cebf29c2f128fbbeed46a93681f47303dc80d0418a723671ba56fe2c2da1f06"],
  ["ko", "ko", 37_771_646, "90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0"],
  ["ku", "ku-Kurmanji ku-Sorani", 36_787_172, "9036cad19914bbdef6e57e75632c397bfea8a38fa2c247ac07098deb73e4b04a"],
  ["lt-lv", "lt lv", 36_807_639, "908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991"],
  ["mn", "mn", 36_715_471, "4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295"],
  ["my", "my", 35_838_550, "d0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce"],
  ["nl-sv-no-da-is-af", "nl sv no-Bokmål da is af", 38_278_216, "f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234"],
  ["pl-cs-sk", "pl cs sk", 31_813_790, "571550b959e5214de3d8426db75cf108eda63bb532795200c32f0838fbb91849"],
  ["ro-sq", "ro sq", 36_809_390, "3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91"],
  ["ta-te-kn-ml", "ta te kn ml", 38_749_394, "650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853"],
  ["tg", "tg", 36_742_404, "33eaf337b15c98673606e8865be06aa5847c329aed16fd623ac80cdf46592785"],
  ["th-lo", "th lo", 36_804_890, "eb8454822468b5d6b84846cd51ad92b1714278d435cefb818f8b43de68916e5c"],
  ["tk", "tk", 36_778_359, "17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967"],
  ["tr-az", "tr az", 31_313_514, "84120b4649fa4d0d44888ef149d03cac9e4cdfd895d3dd17739f07cc63c85f67"],
  ["tt-ba", "tt ba", 37_754_690, "ef115fb5378a2dfed47504c39383fb64a57561fdc417044e1732a2959b7feb7c"],
  ["vi", "vi", 36_794_081, "3181dd5e2382c447fb09e204b90dd43f5cf93d44dab32ee20bb2b162cee139bb"],
  ["uz", "uz-Latn", 34_192_850, "525696fb30a35ca5adb5615faec55553f451b9c2aa5401b33fa15bec2ae833b6"],
  ["en-km", "km", 30_127_841, "3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590"],
  ["en-ru-uk", "ru uk", 33_400_935, "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53"],
]
export type Pack = { file: File; languages: string[] }
export const packsOfSpeech: Pack[] = packs.map(([name, languages, size, sha256]) => ({ languages: languages.split(" "), file: { name, from: `${speech}/models/${name}.tzf.gz`, size, sha256, packed: true } }))
