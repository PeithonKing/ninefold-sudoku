# /// script
# dependencies = ["pillow"]
# ///
from pathlib import Path

from PIL import Image, ImageDraw

out = Path(__file__).parent.parent / "extension" / "icons"


def mark(size):
    """3x3 tile mark, drawn large and scaled down. 128px keeps the store's 16px padding."""
    im = Image.new("RGBA", (1024, 1024))
    d = ImageDraw.Draw(im)
    pad = 128 if size == 128 else 24
    d.rounded_rectangle((pad, pad, 1024 - pad, 1024 - pad), 180, fill="#3b6fe0")
    inner = pad + 96
    gap = 40
    cell = (1024 - 2 * inner - 2 * gap) / 3
    for r in range(3):
        for c in range(3):
            x, y = inner + c * (cell + gap), inner + r * (cell + gap)
            d.rounded_rectangle((x, y, x + cell, y + cell), 40, fill="#ffd166" if (r, c) in {(0, 2), (1, 1), (2, 0)} else "#ffffff")
    return im.resize((size, size), Image.LANCZOS)


for s in (16, 32, 48, 128):
    mark(s).save(out / f"{s}.png")
