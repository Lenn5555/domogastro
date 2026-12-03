"""Baut daten/karten.json: vereinfachte Länderumrisse (Natural Earth 1:50m, gemeinfrei) für die Herkunftskarte
auf Produkt- und Markenseiten. Einmalig bzw. bei neuen Ländern ausführen:
  python3 werkzeuge/karten_bauen.py <ne_50m_admin_0_countries.geojson>
Projektion: einfache Plattkarte mit cos(Mittelbreite) – für ein Land genau genug. Die Seite rechnet Orte mit
denselben Werten (lon0, lat0, k, x0, y0) in Bildpunkte um."""
import json, math, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LAENDER = {"de": "DEU", "fr": "FRA", "es": "ESP", "it": "ITA", "cn": "CHN", "nl": "NLD", "tr": "TUR"}
# nur Festland + nahe Inseln (Frankreich ohne Übersee, Spanien ohne Kanaren)
RAHMEN = {"fr": (-6, 41, 10, 52), "es": (-10, 35, 5, 44.5), "nl": (3, 50.5, 7.5, 54)}
B, H, RAND = 200, 200, 8


def dp(pkt, eps):
    if len(pkt) < 3:
        return pkt
    (x1, y1), (x2, y2) = pkt[0], pkt[-1]
    dx, dy = x2 - x1, y2 - y1
    n = math.hypot(dx, dy) or 1e-9
    i, dmax = 0, 0
    for j in range(1, len(pkt) - 1):
        d = abs(dy * pkt[j][0] - dx * pkt[j][1] + x2 * y1 - y2 * x1) / n
        if d > dmax:
            i, dmax = j, d
    if dmax <= eps:
        return [pkt[0], pkt[-1]]
    return dp(pkt[:i + 1], eps)[:-1] + dp(pkt[i:], eps)


def flaeche(r):
    return abs(sum(r[i][0] * r[i - 1][1] - r[i - 1][0] * r[i][1] for i in range(len(r)))) / 2


def main(quelle):
    geo = json.loads(Path(quelle).read_text(encoding="utf-8"))
    aus = {}
    for land, iso in LAENDER.items():
        f = next(f for f in geo["features"] if f["properties"].get("ADM0_A3") == iso)
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        ringe = [p[0] for p in polys]
        if land in RAHMEN:
            a, b, c, d = RAHMEN[land]
            ringe = [r for r in ringe if all(a <= x <= c and b <= y <= d for x, y in r)]
        xs = [x for r in ringe for x, _ in r]; ys = [y for r in ringe for _, y in r]
        lon0, lat0 = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        c = math.cos(math.radians(lat0))
        w, h = (max(xs) - min(xs)) * c, max(ys) - min(ys)
        k = min((B - 2 * RAND) / w, (H - 2 * RAND) / h)
        proj = lambda x, y: ((x - lon0) * c * k + B / 2, (lat0 - y) * k + H / 2)
        teile = []
        for r in ringe:
            pr = [proj(x, y) for x, y in r]
            if flaeche(pr) < 6:  # winzige Inseln weglassen
                continue
            m = max(range(len(pr)), key=lambda i: (pr[i][0] - pr[0][0]) ** 2 + (pr[i][1] - pr[0][1]) ** 2)
            s = dp(pr[:m + 1], 0.45)[:-1] + dp(pr[m:], 0.45)  # geschlossener Ring: am fernsten Punkt teilen
            if len(s) >= 4:
                teile.append("M" + "L".join(f"{x:.1f},{y:.1f}" for x, y in s[:-1]) + "Z")
        aus[land] = {"pfad": "".join(teile), "lon0": round(lon0, 4), "lat0": round(lat0, 4), "k": round(k, 5), "c": round(c, 6), "b": B, "h": H}
        print(land, len(aus[land]["pfad"]), "Zeichen")
    (ROOT / "daten/karten.json").write_text(json.dumps(aus, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1])
