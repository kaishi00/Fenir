# Makes the letters that Fenir puts into PDFs, in packages/server/src/made/fonts,
# out of the Noto fonts as the @fontsource packages have them, and DejaVu for code. pdfkit takes a
# part of a font only from a TTF, and the packages have WOFF2. Run it only to
# take newer ones:
#   npm install @fontsource/noto-sans-jp @fontsource/noto-sans-sc @fontsource/noto-sans-kr @fontsource/noto-sans-tc @fontsource/noto-emoji @fontsource/noto-sans-symbols-2 dejavu-fonts-ttf
#   pip install fonttools brotli
#   python3 scripts/fonts/make.py <the folder that node_modules is in>
import io, os, sys
import brotli
from fontTools import subset
from fontTools.ttLib import TTFont

root, to = sys.argv[1], os.path.join(os.path.dirname(__file__), "../../packages/server/src/made/fonts")
def load(package, part): return TTFont(f"{root}/node_modules/@fontsource/{package}/files/{package}-{part}-400-normal.woff2")
def letters(font): return set(font.getBestCmap())

def save(name, font, keep=None, features=()):
    o = subset.Options()
    o.layout_features, o.hinting, o.notdef_outline, o.glyph_names, o.legacy_kern = list(features), False, True, False, False
    o.drop_tables += ["BASE", "STAT", "vhea", "vmtx", "gasp", "GPOS"] + ([] if features else ["GSUB", "GDEF"])
    s = subset.Subsetter(o)
    s.populate(unicodes=letters(font) if keep is None else letters(font) & keep)
    s.subset(font)
    font.flavor = None
    for n in font["name"].names: # they name the thinnest, which the package was made from
        if n.nameID in (2, 4, 6, 17): n.string = str(n).replace("Thin", "Regular").replace("Light", "Regular")
    out = io.BytesIO()
    font.save(out)
    small = brotli.compress(out.getvalue(), quality=11, lgwin=24)
    open(f"{to}/{name}.ttf.br", "wb").write(small)
    print(name, len(letters(font)), len(out.getvalue()), len(small))

japanese, simple, korean = load("noto-sans-jp", "japanese"), load("noto-sans-sc", "chinese-simplified"), load("noto-sans-kr", "korean")
more = load("noto-sans-tc", "chinese-traditional")
rest = letters(more) - letters(japanese) - letters(simple)
save("japanese", japanese)
save("chinese", simple)
save("korean", korean)
save("chinese-more", more, rest) # what only the traditional one has
save("emoji", load("noto-emoji", "emoji"), None, ["ccmp", "liga", "rlig"])
save("signs", load("noto-sans-symbols-2", "symbols"), {*range(0x2190, 0x2200), *range(0x2300, 0x2400), *range(0x2460, 0x2800), *range(0x2900, 0x2980), *range(0x2B00, 0x2C00)})
save("code", TTFont(f"{root}/node_modules/dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf"), {*range(0x20, 0x530), *range(0x1E00, 0x2000), *range(0x2010, 0x2300), *range(0x2500, 0x2600)})
