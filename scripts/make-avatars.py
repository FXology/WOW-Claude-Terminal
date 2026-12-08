# The WoW look's portraits (ui/wow/avatar-*.webp): a warcraftcn/ui hero portrait in one of its portrait frames, laid
# out as the kit's own Avatar does it (the portrait in the middle 60 %, the frame on top at 105 %).
# Run with the kit's public/warcraftcn folder (github.com/TheOrcDev/warcraftcn-ui, MIT):
#   python scripts/make-avatars.py path/to/warcraftcn-ui/public/warcraftcn
import sys
from pathlib import Path
from PIL import Image, ImageOps

SIZE = 192  # px: sharp at the largest avatar size (72 px) at 150 % zoom on a 1.5x display, nearly
OUT = Path(__file__).resolve().parent.parent / "ui" / "wow"

# name: (hero portrait, frame). Claude is the orc grunt (the widget's peon's people); yours are the Horde's, or the
# Alliance knight the look started with.
AVATARS = {
    "claude": ("orc-hero", "orc"),
    "troll": ("orc-hero-2", "orc"),
    "shaman": ("orc-hero-1", "orc"),
    "hooded-orc": ("orc-hero-3", "orc"),
    "forsaken": ("undead-hero", "orc"),
    "blood-elf": ("elf-hero", "orc"),
    "alliance": ("human-hero", "human"),
}


def avatar(kit: Path, hero: str, frame: str) -> Image.Image:
    out = Image.new("RGBA", (SIZE, SIZE))
    inner = round(SIZE * 0.6)
    face = ImageOps.fit(Image.open(kit / f"{hero}.webp").convert("RGBA"), (inner, inner), Image.LANCZOS)
    out.alpha_composite(face, (round(SIZE * 0.2), round(SIZE * 0.2)))
    big = round(SIZE * 1.05)
    rim = Image.open(kit / f"avatar-{frame}.webp").convert("RGBA").resize((big, big), Image.LANCZOS)
    cut = (big - SIZE) // 2
    out.alpha_composite(rim.crop((cut, cut, cut + SIZE, cut + SIZE)))
    return out


if __name__ == "__main__":
    kit = Path(sys.argv[1])
    for name, (hero, frame) in AVATARS.items():
        avatar(kit, hero, frame).save(OUT / f"avatar-{name}.webp", quality=90, method=6)
        print(f"avatar-{name}.webp")
