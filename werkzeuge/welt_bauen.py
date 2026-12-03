"""Baut seite/bilder/welt.json: vereinfachte Ländergrenzen der ganzen Welt (Natural Earth 1:50m, gemeinfrei)
für den drehbaren Globus auf „Unsere Marken“ (Lenn 2026-12-03). Einmalig ausführen:
  python3 werkzeuge/welt_bauen.py <ne_50m_admin_0_countries.geojson>
Format: {"l": [[iso2, [[lon, lat, lon, lat, …], …]], …]} – Koordinaten auf 0,1 Grad gerundet."""
import json, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from karten_bauen import dp  # gleiche Vereinfachung wie die Herkunftskarten

ROOT = Path(__file__).resolve().parent.parent
EPS = 0.12      # Grad, Toleranz der Vereinfachung
MIN_FLAECHE = 0.08  # Grad², kleinere Inseln fallen weg


def flaeche(r):
    return abs(sum(r[i][0] * r[i - 1][1] - r[i - 1][0] * r[i][1] for i in range(len(r)))) / 2


def main(quelle):
    d = json.loads(Path(quelle).read_text(encoding="utf-8"))
    laender = []
    for f in d["features"]:
        iso = (f["properties"].get("ISO_A2_EH") or f["properties"].get("ISO_A2") or "").lower()
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        ringe = []
        for poly in polys:
            r = poly[0]
            if flaeche(r) < MIN_FLAECHE:
                continue
            m = len(r) // 2  # geschlossener Ring: in zwei Hälften vereinfachen
            v = dp(r[:m + 1], EPS)[:-1] + dp(r[m:], EPS)
            if len(v) < 4:
                continue
            ringe.append([round(c, 1) for p in v for c in p])
        if ringe:
            laender.append([iso, ringe])
    ziel = ROOT / "seite/bilder/welt.json"
    ziel.write_text(json.dumps({"quelle": "Natural Earth 1:50m (gemeinfrei)", "l": laender}, separators=(",", ":")), encoding="utf-8")
    print(len(laender), "Länder,", ziel.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main(sys.argv[1])
