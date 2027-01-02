"""Derive the tabular-figure fonts in frontend/fonts/ from the vendored files.

Neither DM Sans nor DM Serif Display ships a `tnum` feature, so
`font-variant-numeric: tabular-nums` has no effect on them and amounts in a
column do not line up. This script takes the digits 0-9 out of the vendored
latin subsets, centres each one on a common advance width and writes them as
digit-only fonts, which styles.css layers over the originals by unicode-range.

The SIL Open Font License allows modified versions; neither family declares a
Reserved Font Name (see frontend/fonts/OFL.txt).

Usage (from the repo root):

    pip install fonttools==4.69.1 brotli==1.2.1
    python tools/fonts/build_tabular_figures.py

Afterwards update the SHA256 manifest in frontend/fonts/SOURCES.txt.
"""

from pathlib import Path

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

FONTS = Path(__file__).resolve().parents[2] / "frontend" / "fonts"

# source file, output file, family name, fixed axis location (variable fonts)
JOBS = [
    (
        "dm-serif-display-latin.woff2",
        "dm-serif-display-tabular.woff2",
        "DM Serif Display Tabular",
        None,
    ),
    (
        "dm-sans-latin.woff2",
        "dm-sans-tabular.woff2",
        "DM Sans Tabular",
        {"wght": 400},
    ),
]


def build(source: str, output: str, family: str, location: dict | None) -> None:
    font = TTFont(FONTS / source, recalcTimestamp=False)
    if location:
        font = instantiateVariableFont(font, location)

    options = Options()
    options.layout_features = []  # kerning would undo the equal widths
    options.hinting = False
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=range(0x30, 0x3A))
    subsetter.subset(font)

    cmap = font.getBestCmap()
    digits = [cmap[c] for c in range(0x30, 0x3A)]
    metrics = font["hmtx"].metrics
    # The second-widest digit: the 0 of DM Sans is far wider than the rest and
    # would space every other digit out; it has side bearing to spare.
    width = sorted(metrics[g][0] for g in digits)[-2]
    glyphs = font.getGlyphSet()
    shifted = {}
    for name in digits:
        dx = round((width - metrics[name][0]) / 2)
        recording = DecomposingRecordingPen(glyphs)
        glyphs[name].draw(recording)
        pen = TTGlyphPen(None)
        recording.replay(TransformPen(pen, (1, 0, 0, 1, dx, 0)))
        shifted[name] = pen.glyph()
    for name, glyph in shifted.items():
        font["glyf"][name] = glyph
        glyph.recalcBounds(font["glyf"])
        metrics[name] = (width, glyph.xMin)

    for record in font["name"].names:
        if record.nameID in (1, 4, 16):
            record.string = family
        elif record.nameID == 6:
            record.string = family.replace(" ", "")

    font.flavor = "woff2"
    font.save(FONTS / output)
    print(f"{output}: digit width {width}, {(FONTS / output).stat().st_size} bytes")


if __name__ == "__main__":
    for job in JOBS:
        build(*job)
