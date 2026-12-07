"""Casselin-Sortiment (Preisliste 2026) → daten/casselin.json (Lenn 2026-11-30).

Quelle: intern/casselin-preise-2026.xlsx (nicht im Repo). Verkaufspreis netto = UVP des Herstellers aus der Liste.
Einkaufskonditionen stehen bewusst NICHT hier; welche Artikel „ausverkauft“ sind, steht nur als Liste
in daten/casselin-ausverkauft.txt (Lenn entscheidet, wann sie freigegeben werden).

Aufruf: python3 werkzeuge/import_casselin.py [pfad.xlsx]
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
QUELLE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "intern/casselin-preise-2026.xlsx"
ZIEL = ROOT / "daten/casselin.json"
AUSVERKAUFT = ROOT / "daten/casselin-ausverkauft.txt"
PRAEFIX = "7890-"
LIEFERZEIT = [5, 10]  # Annahme bis Lenn die echte Lieferzeit nennt


def slug(s):
    s = s.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss").replace("&", "und")
    return "-".join("".join(c if c.isalnum() else " " for c in s).split())


def hat(name, muster):
    return re.search(muster, name, re.I) is not None


def einordnen(gruppe, name):
    """Casselin-Produktgruppe + Name → (Kategorie, Unterkategorie) im Shop."""
    n = name
    if gruppe in ("Linie 600", "Linie 700"):
        return "Kochen", f"Kochlinie {gruppe[-3:]}"
    if gruppe == "Kühlen":
        if hat(n, r"saladette|salattheke|kühltisch|tiefkühltisch|pizza|sushi"):
            return "Kühlen", "Kühltische & Saladetten"
        if hat(n, r"vitrine|theke|kalte|display"):
            return "Kühlen", "Kühlvitrinen & Kühltheken"
        if hat(n, r"bar|wein"):
            return "Kühlen", "Bar- & Weinkühlschränke"
        if hat(n, r"schnellkühl"):
            return "Kühlen", "Schnellkühler"
        if hat(n, r"gefrier|tiefkühl|negativ"):
            return "Kühlen", "Tiefkühlschränke"
        return "Kühlen", "Kühlschränke"
    if gruppe == "Spülen":
        return "Spülen & Wasser", "Geschirr- & Gläserspüler"
    if gruppe == "Hygiene":
        if hat(n, r"händetrockner"):
            return "Hygiene & Waschraum", "Händetrockner"
        if hat(n, r"spender"):
            return "Hygiene & Waschraum", "Spender"
        if hat(n, r"handwaschbecken"):
            return "Spülen & Wasser", "Handwaschbecken"
        return "Hygiene & Waschraum", "Hygiene & Insektenschutz"
    if gruppe == "Buffet" or hat(n, r"kakao|schokoladendispen"):
        if hat(n, r"kaffee|heißwasser|milch|saft|tassen|cerealien|kakao|schokolade"):
            return "Bar & Getränke", "Kaffee & Heißgetränke"
        return "Warmhalten & Ausgabe", "Ausgabe & Buffet"
    if gruppe == "Vorbereitung" or hat(n, r"vakuumier"):
        if hat(n, r"arbeitstisch"):
            return "Möbel & Transport", "Arbeitstische"
        if hat(n, r"regal|aufsatzbord|ständer"):
            return "Möbel & Transport", "Regale & Untergestelle"
        if hat(n, r"wagen"):
            return "Möbel & Transport", "Wagen"
        if hat(n, r"vakuumierbeutel|vakuumierfolie"):
            return "Vorbereitung", "Vakuumbeutel"
        if hat(n, r"gastronorm|deckel|trennleiste"):
            return "Vorbereitung", "Gastronorm-Behälter"
        if hat(n, r"blender|mixer|rührer|mischer"):  # Lenn 2026-11-30: alle Mixer zu Kochen
            return "Kochen", "Mixer & Rührmaschinen"
        if hat(n, r"aufschnitt|teig|eiszerkleiner|vakuum"):
            return "Vorbereitung", "Maschinen"
        return "Vorbereitung", "Zubehör"
    # Snack & Imbiss
    if hat(n, r"^korb|ofenhalter|spachtel|kelle|reinigungsstein|flasche|silikon|schaufel|messer|teigverteiler|halter|einsatz|deckel|filzstift"):
        return "Kochen", "Zubehör"
    if hat(n, r"fritteuse"):
        return "Kochen", "Fritteusen"
    if hat(n, r"pizza"):
        return "Kochen", "Pizzaöfen"
    if hat(n, r"wärmebrücke|wärmerücke|infrarot"):
        return "Warmhalten & Ausgabe", "Wärmelampen & Wärmebrücken"
    if hat(n, r"bain|saucenwärmer|saucenspender"):
        return "Warmhalten & Ausgabe", "Warmhalteplatten & Bain Marie"
    if hat(n, r"beheizt|ausgabe|warmhalte|tellerwärmer|wärmeschublade|wärmeschrank"):
        return "Warmhalten & Ausgabe", "Ausgabe & Buffet"
    if hat(n, r"griddle|grill|panini|salamander|snackplatte|kontakt"):
        return "Kochen", "Grillplatten & Grills"
    return "Kochen", "Snackgeräte"


def masse(text):
    """Außenmaße aus „Abmessungen : L 1 380 x T 650 x H 465 mm“ (auch B/T, L/B, Ø). „Abmessungen der Platte …“ zählt nicht."""
    m = [x for x in re.finditer(r"^-?\s*Abmessungen\s*(?:\([^)]*\))?\s*:\s*([^\n]+)", text, re.M | re.I)]
    if not m:
        return {}
    z = m[-1].group(1)
    werte = [(k.upper(), int(v.replace(" ", ""))) for k, v in re.findall(r"([LBTPHØ])\s*(\d[\d ]*\d|\d)(?=\s*(?:x|X|mm|cm|,|$))", z)]
    faktor = 10 if re.search(r"\bcm\b", z) and not re.search(r"\bmm\b", z) else 1
    r, flach = {}, [w for k, w in werte if k in "LBTP"]
    for k, w in werte:
        if k == "H":
            r["hoehe"] = w * faktor
        elif k == "Ø":
            r["breite"] = r["tiefe"] = w * faktor
    if flach:
        r["breite"] = flach[0] * faktor
    if len(flach) > 1:
        r["tiefe"] = flach[1] * faktor
    return {k: v for k, v in r.items() if v}


def gewicht(text):
    m = re.search(r"Gewicht[^:\n]*:\s*([\d.,]+)\s*kg", text, re.I)
    return float(m.group(1).replace(",", ".")) if m else None


def main():
    wb = openpyxl.load_workbook(QUELLE, read_only=True)
    zeilen = [r for r in wb["Preise 2026"].iter_rows(min_row=7, values_only=True) if r[0] and isinstance(r[5], (int, float))]
    aus = {x.strip().upper() for x in AUSVERKAUFT.read_text().split() if x.strip()} if AUSVERKAUFT.exists() else set()
    # Fotolink aus der Liste existiert bei casselin.com nicht (geprüft 2026-11-30): ohne Bild, bis Lenn Fotos liefert.
    # Lenn 2026-12-07: Casselin-Bilder (imagehd) für diese Artikel liegen jetzt in seite/bilder/casselin/<Nr>.webp und gehen vor.
    ohne_bild = set((ROOT / "daten/casselin-ohne-bild.txt").read_text().split()) if (ROOT / "daten/casselin-ohne-bild.txt").exists() else set()
    doppelt = {n for n, k in Counter(r[2].strip() for r in zeilen).items() if k > 1}
    produkte, slugs = [], set()
    for sku, ean, name, gruppe, besch, uvp, foto, art, *_ in zeilen:
        roh, name, besch = str(sku).strip(), re.sub(r"\s+", " ", name).strip(), besch or ""
        sku = PRAEFIX + roh  # Lenn 2026-11-30: eigene Artikelnummer 7890-<Casselin-Nr.>
        ma = masse(besch)
        if name in doppelt:  # gleich benannte Artikel unterscheidbar machen
            zusatz = f'H {ma["hoehe"]} mm' if "Gastronorm-Behälter" in name and ma.get("hoehe") else roh
            name = f"{name} ({zusatz})"
        merkmale = [re.sub(r"\s+", " ", z.lstrip("-• ").strip()) for z in besch.split("\n") if z.strip(" -•")]
        merkmale = [z.replace(" : ", ": ") for z in merkmale if not re.match(r"Abmessungen|Gewicht", z, re.I)]
        kat, unter = einordnen(gruppe, name)
        s = slug(name)
        if s in slugs:
            s = f"{s}-{slug(roh)}"
        slugs.add(s)
        produkte.append({
            "sku": sku, "gtin": str(ean) if ean else None, "name": name, "kategorie": kat, "unterkategorie": unter,
            "text": f"{name} von Casselin für die Profiküche." + (" " + "; ".join(merkmale[:3]) + "." if merkmale else ""),
            "merkmale": merkmale[:14], "masse_mm": ma, "gewicht_kg": gewicht(besch),
            "bilder": ([f"https://domogastro.de/bilder/casselin/{roh}.webp"] if (ROOT / f"seite/bilder/casselin/{roh}.webp").exists()
                       else [foto] if foto and not {roh, sku} & ohne_bild else []), "preis_netto": float(uvp), "bestand": None, "lieferzeit_tage": LIEFERZEIT,
            "spedition": art == "Pallet", "hersteller": "Casselin", "staffel_netto": None, "sicherheit": None, "energie": None,
            "varianten": [], "slug": s, "ausverkauft": bool({roh.upper(), sku.upper()} & aus), "hersteller_nr": roh, "quelle": "casselin",
        })
    ZIEL.write_text(json.dumps({"_hinweis": "Erzeugt von werkzeuge/import_casselin.py aus der Casselin-Preisliste 2026. Preise netto = UVP.",
                                "produkte": produkte}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(len(produkte), "Produkte,", sum(p["ausverkauft"] for p in produkte), "ausverkauft")
    print(Counter((p["kategorie"], p["unterkategorie"]) for p in produkte).most_common())


if __name__ == "__main__":
    main()
