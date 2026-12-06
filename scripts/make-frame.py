# The WoW look's textures made to repeat without a seam, from warcraftcn/ui's (ui/wow, MIT):
# - card-frame.webp, the boards' frame, from card-bg.webp: the same corners, hinges and edges, but each iron side's
#   middle made to repeat. The kit's sides run once down the card, ending differently at the top and the bottom;
#   repeated down a tall panel (border-image: round) they broke wherever one copy met the next. Here a long clean
#   stretch of each side is followed by its mirror image, which meets it, and the next copy, edge to edge. Only the
#   frame is kept (the planks are their own texture), so the middle is empty.
# - wood.webp, the dark wood inside the iron-cornered frame (textarea-bg.webp: the message box, menus, Settings), from
#   that frame's middle. Repeated by border-image at its 0.18 scale it showed a grid of small tiles; on its own it is
#   drawn behind the frame at the box's width, and down a tall box it meets its mirror image: the grain runs on.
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

INSET = 96  # past the frame's iron and its inner shadow (to ~90 px): plain wood
box = Image.open(WOW / "textarea-bg.webp").convert("RGB")
wood = box.crop((INSET, INSET, box.width - INSET, box.height - INSET))
tile = Image.new("RGB", (wood.width, 2 * wood.height))
tile.paste(wood, (0, 0))
tile.paste(ImageOps.flip(wood), (0, wood.height))
tile.save(WOW / "wood.webp", quality=90, method=6)
print(f"wood.webp {tile.size[0]}x{tile.size[1]}: repeats down without a seam")
