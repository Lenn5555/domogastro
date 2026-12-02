"""Prüft alle Produktbilder im Shop (Lenn 2026-12-02): lädt jede Bildadresse und meldet tote Links,
Nicht-Bilder und Produkte ganz ohne Bild. Läuft im Workflow „Bilder prüfen“ (der Container hier erreicht die
Bildserver nicht). Ergebnis: bilder-pruefung.csv (nur öffentliche Produktangaben)."""
import csv, sys, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_site as b  # noqa: E402

UA = {"User-Agent": "Mozilla/5.0 (compatible; DomoGastro-Bildpruefung/1.0)", "Accept": "image/*,*/*;q=0.5"}


def pruefen(url):
    if not url.startswith("http"):
        url = b.SITE_URL + url
    try:
        req = urllib.request.Request(url, headers={**UA, "Range": "bytes=0-2047"})
        with urllib.request.urlopen(req, timeout=25) as r:
            daten = r.read(2048)
            typ = r.headers.get("Content-Type", "")
            if not typ.startswith("image/"):
                return f"kein Bild ({typ or 'ohne Typ'})"
            if len(daten) < 100:
                return "Datei leer"
            return ""
    except urllib.error.HTTPError as f:
        return f"Fehler {f.code}"
    except Exception as f:  # Zeitüberschreitung, DNS, TLS …
        return f"nicht erreichbar ({type(f).__name__})"


def main():
    zeilen, urls = [], set()
    for p in b.PRODUKTE:
        urls.update(p.get("bilder") or [])
    with ThreadPoolExecutor(16) as pool:
        ergebnis = dict(zip(sorted(urls), pool.map(pruefen, sorted(urls))))
    for p in b.PRODUKTE:
        grund = {"sku": p.get("sku") or (p.get("varianten") or [{}])[0].get("sku"), "name": p["name"], "hersteller": p["hersteller"],
                 "kategorie": f'{p["kategorie"]} › {p["unterkategorie"]}', "seite": f'{b.SITE_URL}/produkt/{p["slug"]}/'}
        bilder = p.get("bilder") or []
        if not bilder:
            zeilen.append({**grund, "bild_nr": "", "bildadresse": "", "problem": "kein Bild hinterlegt", "noch_gute_bilder": 0})
            continue
        gut = sum(1 for u in bilder if not ergebnis[u])
        for i, u in enumerate(bilder, 1):
            if ergebnis[u]:
                zeilen.append({**grund, "bild_nr": i, "bildadresse": u, "problem": ergebnis[u], "noch_gute_bilder": gut})
    with open("bilder-pruefung.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["sku", "name", "hersteller", "kategorie", "seite", "bild_nr", "bildadresse", "problem", "noch_gute_bilder"])
        w.writeheader(); w.writerows(zeilen)
    kaputt = sum(1 for v in ergebnis.values() if v)
    print(f"{len(urls)} Bildadressen geprüft, {kaputt} defekt; {len(zeilen)} Zeilen in bilder-pruefung.csv")


if __name__ == "__main__":
    main()
