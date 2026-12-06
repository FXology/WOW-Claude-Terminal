# The WoW look's board frame, ui/wow/card-frame.webp, from warcraftcn/ui's card-bg.webp (ui/wow, MIT): the same corners,
# hinges and edges, but each iron side's middle made to repeat without a seam. The kit's sides run once down the card,
# ending differently at the top and the bottom; repeated down a tall panel (border-image: round) they broke wherever
# one copy met the next. Here a long clean stretch of each side is followed by its mirror image, which meets it, and
# the next copy, edge to edge. Only the frame is kept (the planks are their own texture), so the middle is empty.
#   python scripts/make-frame.py
from pathlib import Path
from PIL import Image, ImageOps

WOW = Path(__file__).resolve().parent.parent / "ui" / "wow"
TOP, SIDE, BOTTOM = 64, 52, 48  # the border-image slices (skin-wow.css)
CLEAN = (24, 548)  # rows of each side's middle (below the top slice) with plain iron: past the top's cap, before the
                   # bottom's rust

card = Image.open(WOW / "card-bg.webp").convert("RGBA")
w, h = card.size
seg = CLEAN[1] - CLEAN[0]
out = Image.new("RGBA", (w, TOP + 2 * seg + BOTTOM))
out.alpha_composite(card.crop((0, 0, w, TOP)), (0, 0))
out.alpha_composite(card.crop((0, h - BOTTOM, w, h)), (0, TOP + 2 * seg))
for x0 in (0, w - SIDE):
    side = card.crop((x0, TOP + CLEAN[0], x0 + SIDE, TOP + CLEAN[1]))
    out.alpha_composite(side, (x0, TOP))
    out.alpha_composite(ImageOps.flip(side), (x0, TOP + seg))
out.save(WOW / "card-frame.webp", quality=92, method=6)
print(f"card-frame.webp {out.size[0]}x{out.size[1]}: sides repeat every {2 * seg} px")
