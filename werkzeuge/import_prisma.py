"""Prisma-Food-Sortiment (Pizzaöfen, Spiral-Teigkneter, Teigausroller) → daten/prisma.json (Lenn 2026-12-02).

Ersetzt die gleichwertigen Casselin-Artikel (die stehen in daten/entfernt.txt).
Quelle: intern/prisma/prisma-produkte.xlsx (Produktliste des Lieferanten, nicht im Repo; Kopie in project-files).
Verkaufspreis netto = Listenpreis netto aus der Liste. Einkaufspreise stehen bewusst NICHT hier.
Fotos: werkzeuge/prisma_bilder.py → seite/bilder/prisma/ (Zuordnung unten in BILDER).

Aufruf: python3 werkzeuge/import_prisma.py [pfad.xlsx]
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
QUELLE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "intern/prisma/prisma-produkte.xlsx"
ZIEL = ROOT / "daten/prisma.json"
PRAEFIX = "7895-"
LIEFERZEIT = [5, 10]  # Annahme, bis Lenn die echte Lieferzeit nennt
HERSTELLER = "Prismafood"  # Schreibweise des Herstellers (Firmenpräsentation 2026-12-02)
B = "https://domogastro.de/bilder/prisma/"


def bilder(*namen):
    return [B + n + ".webp" for n in namen]


MIXER_FEST = ("mixer-ibm-ibt-h", "mixer-ibm-ibt-01-h", "p-impastatrice-ibm-ibt-fianco-dx", "p-impastatrice-ibm-ibt-vasca")
MIXER_KLAPP = ("mixer-imr-itr-h", "mixer-imr-itr-01-h", "p-impastatrice-imr-itr-laterale-testa-alzata")
ZWEI_STUFEN = "mixer-ibt-itr-h2o-04-h-2-geschwindigkeiten"
PROFI_1 = ("profi4-frontale-spento", "profi-4-fianco-spento", "profi4-camera-accesa", "profi-03-h")
PROFI_2 = ("profi44-frontale-spento", "profi4-camera-accesa", "profi-03-h")
VALV_1 = ("bl0a1109-valvasone-4-6", "bl0a1109", "bl0a1083", "bl0a1090", "bl0a1078", "bl0a1086")
VALV_2 = ("bl0a1109-valvasone-44-66", "bl0a1113", "bl0a1083", "bl0a1090", "bl0a1078")
GAS = ("p-gas-4-6-frontale-spento", "p-gas-4-6-fianco-acceso", "p-gas-4-6-fianco-spento", "gas-particolare-camera", "dettaglio-gas")


def bilder_fuer(nr):
    """Artikelnummer des Lieferanten → Fotos (erstes = Hauptbild). Roma-Ausroller: noch keine Fotos."""
    n = nr.upper().replace(" ", "")
    if re.match(r"IB[MT]\d+2G$", n):
        return bilder(*MIXER_FEST[:1], ZWEI_STUFEN, *MIXER_FEST[1:])
    if re.match(r"IB[MT]", n):
        return bilder(*MIXER_FEST)
    if re.match(r"I[MT]R\d+2G$", n):
        return bilder(*MIXER_KLAPP[:1], ZWEI_STUFEN, *MIXER_KLAPP[1:])
    if re.match(r"I[MT]R", n):
        return bilder(*MIXER_KLAPP)
    if re.match(r"PRISMA\d+/1$", n):
        return bilder("prisma-310-1-front-h", "prisma-310-1-fianco-dx-h", "prisma-310-1-500-1-fianco-sin-h", "prisma-manopola-regolatore-spessore")
    if n == "PRISMA420RPTG":
        return bilder("prisma-tandgo-420rp-fianco-sin-h", "prisma-tandgo-front-h", "prisma-tandgo-01-h")
    if n.startswith("PRISMA") and n.endswith("TG"):
        return bilder("prisma-tandgo-front-h", "prisma-tandgo-310-420-fianco-dx-h", "prisma-tandgo-310-420-fiancosin-h", "prisma-tandgo-01-h", "prisma-tandgo-02-h")
    if n == "PRISMA420RP":
        return bilder("prisma-420-rp", "prisma-front-h")
    if n.startswith("PRISMA"):
        return bilder("prisma-front-h", "prisma-310-420-fianco-sin", "prisma-03-h")
    if n.startswith("GASLINE"):
        return bilder(*GAS)
    m = re.match(r"(PROFI|VALVASONE|SPECIAL|VIRTUOSO)(\d+)", n)
    if m:
        serie, zahl = m.groups()
        doppelt = len(zahl) == 2
        if serie == "PROFI":
            return bilder(*(PROFI_2 if doppelt else PROFI_1))
        if serie == "VALVASONE":
            return bilder(*(VALV_2 if doppelt else VALV_1))
        if serie == "SPECIAL":
            return bilder("special-44---66---99" if doppelt else "special-4---6---9")
        if zahl == "4":
            return bilder("p-virtuoso-4-frontale-spento")
        if zahl == "44":
            return bilder("p-virtuoso44-frontale-spento")
        return bilder("p-virtuoso66b-99-frontale-spento" if doppelt else "p-virtuoso-glass-6b-9-frontale-spento")
    return []


def slug(s):
    s = s.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss").replace("&", "und").replace("ø", "")
    return "-".join("".join(c if c.isalnum() else " " for c in s).split())


def zahl(s):
    return float(s.replace(",", "."))


def masse(kurz, lang):
    m = re.search(r"Maße \(BxTxH\):\s*([\d.,]+)\s*x\s*([\d.,]+)\s*x\s*([\d.,]+)\s*(mm|cm)", lang)
    if not m:  # Kurzbeschreibung: „Pizzaofen … (BxTxH): 90 x 87,1 x 74,5 cm - 2 Kammern …“ – erste Angabe ist das Gerät
        m = re.search(r"BxTxH\)?:\s*([\d.,]+)\s*x\s*([\d.,]+)\s*x\s*([\d.,]+)\s*(mm|cm)", kurz)
    if not m:
        return {}
    f = 10 if m.group(4) == "cm" else 1
    b, t, h = (round(zahl(x) * f) for x in m.groups()[:3])
    return {"hoehe": h, "breite": b, "tiefe": t}


def merkmale(lang):
    """Aufzählung aus der Beschreibung: Folgezeilen an den Punkt davor hängen, Überschriften/Links weglassen."""
    out = []
    for z in lang.replace("\r", "").split("\n"):
        z = z.strip()
        if not z or re.match(r"(Bedienungsanleitung|Explosionszeichnung|Details|Produktvideo|Maße \(BxTxH\))", z, re.I):
            continue
        if z.endswith(":") and not z.startswith("-"):
            continue  # Überschrift wie „Ausführung:“
        if z.startswith("-"):
            z = z.lstrip("- ").strip()
            out.append("Backkammer " + z if z.startswith("komplett") else z)
        elif out and not out[-1].endswith("."):
            out[-1] = (out[-1] + " " + z).strip()
    return [re.sub(r"\s+", " ", m).rstrip(",;") for m in out if m]


def name_fuer(nr, roh, lang):
    n = nr.upper().replace(" ", "")
    spannung = re.search(r"Elektrischer Anschluss:\s*(\d+)\s*V", lang)
    v = f", {spannung.group(1)} V" if spannung else ""
    if re.match(r"I[BM][MT]|I[MT]R", n):
        k = re.search(r"(\d+)\s*Liter\s*/\s*(\d+)\s*kg", roh + " " + lang)
        teile = [f"Spiral-Teigknetmaschine {nr}", f"{k.group(1)} l / {k.group(2)} kg Teig" if k else ""]
        if n.endswith("2G"):
            teile.append("2 Geschwindigkeiten")
        if re.match(r"I[MT]R", n):
            teile.append("Kopf hochklappbar, Kessel abnehmbar")
        return ", ".join(t for t in teile if t) + v
    if n.startswith(("PRISMA", "ROMA")):
        d = re.search(r"Ø\s*(\d+)\s*-\s*(\d+)\s*mm", lang) or re.search(r"Breite\s*(\d+)\s*-\s*(\d+)\s*mm", lang)
        tg = "Touch & Go " if "TG" in n else ""
        modell = re.sub(r"(?i)^(prisma|roma)\s*", lambda m: m.group(1).capitalize() + " ", nr).replace("TG", "").replace("RP", " RP").strip()
        modell = re.sub(r"\s+", " ", modell)
        art = "eckige Teige" if "RP" in n else "runde Teige"
        return f"Teigausroller {tg}{modell}, {art}" + (f" Ø {int(d.group(1)) // 10}–{int(d.group(2)) // 10} cm" if d else "")
    # Pizzaöfen
    d = re.search(r"Pizzen\s*Ø\s*(\d+)\s*mm", lang)
    durchm = int(d.group(1)) // 10 if d else None
    z = re.search(r"(?:PROFI|VALVASONE|SPECIAL|VIRTUOSO)(\d+)", n)
    if z:  # Modellnummer: 4/6/9 = eine Kammer mit so vielen Pizzen, 44/66/99 = zwei Kammern
        kammern, je = len(z.group(1)), int(z.group(1)[0])
    else:
        g = re.search(r"GASLINE(\d)", n)
        kammern, je = 1, int(g.group(1)) if g else 0
    pizzen = (f"{kammern} × {je}" if kammern > 1 else str(je)) if je else ""
    modell = nr.replace(" TOP", "TOP").replace("TOP", " TOP").replace("GASLine", "GASLine ").replace("VALVASONE", "Valvasone").replace("VALVASONE ", "Valvasone")
    modell = re.sub(r"(EG|FG)$", "", modell).strip()
    teile = [("Gas-Pizzaofen " if n.startswith("GAS") else "Pizzaofen ") + modell]
    if n.endswith("TOP"):
        teile[0] += " Vollschamott"
    teile.append(f"{kammern} {'Kammern' if kammern > 1 else 'Kammer'}")
    if pizzen:
        teile.append(f"{pizzen} Pizzen" + (f" Ø {durchm} cm" if durchm else ""))
    if re.search(r"\d+B\b|\d+B ", nr.upper()) or "BREIT" in roh.upper():
        teile.append("breit")
    if n.endswith("EG"):
        teile.append("Erdgas")
    if n.endswith("FG"):
        teile.append("Flüssiggas")
    return ", ".join(teile)


def einordnen(nr):
    n = nr.upper()
    if n.startswith(("IB", "IM", "IT")):
        return "Kochen", "Mixer & Rührmaschinen"
    if n.startswith(("PRISMA", "ROMA")):
        return "Vorbereitung", "Maschinen"
    return "Kochen", "Pizzaöfen"


def main():
    ws = openpyxl.load_workbook(QUELLE, data_only=True).active
    produkte, slugs = [], set()
    for r in ws.iter_rows(min_row=2, values_only=True):
        nr, roh, kurz, lang, video, preis, _mwst, kg, kat_roh = r[:9]
        if not nr or not isinstance(preis, (int, float)):
            continue
        nr, kurz, lang = str(nr).strip(), kurz or "", lang or ""
        name = name_fuer(nr, roh or "", lang)
        mk = merkmale(lang)
        prosa = ""  # Werbetext des Lieferanten (Gasöfen) bewusst nicht übernommen: sachliche Merkmale reichen
        kat, unter = einordnen(nr)
        s = slug(name)
        if s in slugs:
            s = f"{s}-{slug(nr)}"
        slugs.add(s)
        produkte.append({
            "sku": PRAEFIX + re.sub(r"[^A-Za-z0-9]+", "-", nr).strip("-").upper(), "gtin": None, "name": name,
            "kategorie": kat, "unterkategorie": unter,
            "text": (prosa + " " if prosa else "") + f"{name.split(',')[0]} von Prismafood aus Italien, für Pizzeria, Restaurant und Bäckerei."
                    + ("" if prosa else " " + "; ".join(mk[:3]) + "."),
            "merkmale": mk[:16], "masse_mm": masse(kurz, lang), "gewicht_kg": float(kg) if kg else None,
            "bilder": bilder_fuer(nr), "preis_netto": float(preis), "bestand": None, "lieferzeit_tage": LIEFERZEIT,
            "spedition": bool(kg and kg > 30), "hersteller": HERSTELLER, "staffel_netto": None, "sicherheit": None, "energie": None,
            "varianten": [], "slug": s, "ausverkauft": False, "hersteller_nr": nr, "quelle": "prisma",
            "video": video or None,
        })
    ZIEL.write_text(json.dumps({"_hinweis": "Erzeugt von werkzeuge/import_prisma.py aus der Prisma-Food-Produktliste. Preise netto = Listenpreis.",
                                "produkte": produkte}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(len(produkte), "Produkte,", sum(not p["bilder"] for p in produkte), "ohne Bild")
    print(Counter((p["kategorie"], p["unterkategorie"]) for p in produkte).most_common())


if __name__ == "__main__":
    main()
