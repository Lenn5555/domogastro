"""Prisma-Food-Fotos (WeTransfer von Lenn, 2026-12-02) → seite/bilder/prisma/*.webp (max. 1600 px, weißer Hintergrund bleibt).

Aufruf: python3 werkzeuge/prisma_bilder.py <ordner „Bilder“ aus dem Zip>
Welche Datei zu welchem Artikel gehört, steht in werkzeuge/import_prisma.py (BILDER).
"""
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ZIEL = ROOT / "seite/bilder/prisma"


def name(p):
    s = p.stem.lower().replace(" copia", "").replace(" ", "-").replace("_", "-")
    return "".join(c for c in s if c.isalnum() or c == "-").strip("-")


def main(quelle):
    ZIEL.mkdir(parents=True, exist_ok=True)
    for f in sorted(Path(quelle).rglob("*.jpg")):
        im = Image.open(f).convert("RGB")
        im.thumbnail((1600, 1600), Image.LANCZOS)
        out = ZIEL / f"{name(f)}.webp"
        im.save(out, "WEBP", quality=80, method=6)
        print(out.name, im.size, out.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main(sys.argv[1])
