"""Skyrainbow-Lagerbestand → daten/skyrainbow-lager.json (Lenn 2026-12-15).

Skyrainbow aktualisiert https://skyrainbowgermany.com/skyrainbow_products/products/skyrainbow_stocks.csv einmal täglich.
Der Workflow .github/workflows/lager.yml ruft dieses Skript täglich gegen 16 Uhr auf. build_site.py setzt danach bei
jedem Skyrainbow-Artikel (Hersteller im Shop „T&S“, SKU 7880-…) den Bestand. Bei 0, oder wenn der Artikel in der Liste
fehlt, gilt er als ausverkauft: nicht bestellbar und nicht im Shopping-Feed.
Gespeichert wird nur der Bestand unserer eigenen Shop-Artikel, keine weiteren Lieferantendaten.

Aufruf: python3 werkzeuge/skyrainbow_lager.py [URL oder Datei]
"""
import base64, csv, io, json, os, re, sys, urllib.error, urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QUELLE = "https://skyrainbowgermany.com/skyrainbow_products/products/skyrainbow_stocks.csv"
ZIEL = ROOT / "daten/skyrainbow-lager.json"
PRAEFIX = "7880-"


def laden(ort):
    if re.match(r"https?://", ort):
        # Händler-Zugang (Basic Auth) als GitHub-Secret SKYRAINBOW_ZUGANG im Format „benutzer:passwort“
        zugang = os.environ.get("SKYRAINBOW_ZUGANG", "").strip()
        versuche = [zugang.encode("utf-8")] + ([zugang.encode("latin-1")] if zugang and zugang.encode("utf-8") != zugang.encode("latin-1", "ignore") else [])
        roh, fehler = None, None
        for z in versuche or [b""]:
            kopf = {"User-Agent": "domogastro-lagerabgleich"}
            if z:
                kopf["Authorization"] = "Basic " + base64.b64encode(z).decode()
            try:
                with urllib.request.urlopen(urllib.request.Request(ort, headers=kopf), timeout=60) as r:
                    roh = r.read(); break
            except urllib.error.HTTPError as f:
                fehler = f
        if roh is None:
            hinweis = "" if ":" in zugang else " (Secret fehlt oder ohne Doppelpunkt zwischen Benutzer und Passwort)"
            sys.exit(f"Abruf fehlgeschlagen: HTTP {fehler.code}{hinweis}, Benutzername hat {len(zugang.split(':', 1)[0])} Zeichen")
    else:
        roh = Path(ort).read_bytes()
    return list(csv.DictReader(io.StringIO(roh.decode("latin-1")), delimiter=";"))


def zahl(s):
    try:
        return int(float((s or "0").strip().replace(",", ".")))
    except ValueError:
        return 0


def main():
    zeilen = laden(sys.argv[1] if len(sys.argv) > 1 else QUELLE)
    if len(zeilen) < 50 or "Lagerbestand" not in zeilen[0]:
        sys.exit(f"Liste sieht kaputt aus ({len(zeilen)} Zeilen) – nichts geändert")
    lager = {PRAEFIX + re.sub(r"\s+", "-", z["Artikelnummer"].strip()): max(0, zahl(z["Lagerbestand"])) for z in zeilen}
    unsere = [p["sku"] for p in json.loads((ROOT / "daten/skyrainbow.json").read_text(encoding="utf-8"))["produkte"]]
    bestand = {s: lager.get(s, 0) for s in sorted(unsere)}
    alt = json.loads(ZIEL.read_text(encoding="utf-8"))["bestand"] if ZIEL.exists() else None
    if alt == bestand:
        print("unverändert"); return
    ZIEL.write_text(json.dumps({"_hinweis": "Erzeugt von werkzeuge/skyrainbow_lager.py (täglich per Workflow lager.yml) – nicht von Hand ändern.",
                                "stand": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), "bestand": bestand},
                               ensure_ascii=False, indent=0), encoding="utf-8")
    leer = [s for s, n in bestand.items() if n <= 0]
    fehlt = [s for s in unsere if s not in lager]
    print(f"{len(bestand)} Artikel, {len(leer)} ausverkauft (davon {len(fehlt)} nicht in der Liste)")


if __name__ == "__main__":
    main()
