# The letters in PDFs that Fenir makes

What Liberation Sans, which comes with pdf.js, doesn't have. All are parts of
Google's Noto fonts and of DejaVu, made by `scripts/fonts/make.py` and packed with Brotli.
A PDF gets only the letters that are in it.

| File | What it has |
| --- | --- |
| `japanese` | Noto Sans JP |
| `chinese`, `chinese-more` | Noto Sans SC, and what only Noto Sans TC has |
| `korean` | Noto Sans KR |
| `emoji` | Noto Emoji, in one color |
| `signs` | Arrows, ticks, stars and the like of Noto Sans Symbols 2 |
| `code` | DejaVu Sans Mono, where each letter is as wide as the next |

Noto Sans JP, SC, TC and KR are © 2014-2021 Adobe, with Reserved Font Name
"Source". Noto Emoji is © 2013 Google LLC. Noto Sans Symbols 2 is © 2022 The
Noto Project Authors. All are under the SIL Open Font License 1.1, in `OFL.txt`.
DejaVu Sans Mono is © 2003 Bitstream, Inc., with changes in the public domain,
under the license in `DEJAVU.txt`.
