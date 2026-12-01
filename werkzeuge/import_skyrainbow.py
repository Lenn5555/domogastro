"""Skyrainbow-Sortiment → daten/skyrainbow.json (Lenn 2026-12-01).

Quelle: Händler-Export von skyrainbowgermany.com (Produkte + Lagerbestand), liegt in intern/skyrainbow/ (gitignored).
Übernommen werden nur Artikel mit Lagerbestand > 0, die noch nicht im Shop sind. Verkaufspreis = Katalogpreis (netto).
Einkaufskonditionen stehen bewusst NICHT hier. Artikel, die gesperrt bleiben sollen (z. B. weil die Fracht die Marge
auffrisst), stehen in daten/skyrainbow-gesperrt.txt und werden gar nicht übernommen.

Aufruf: python3 werkzeuge/import_skyrainbow.py
"""
import csv, html, json, re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QUELLE = ROOT / "intern/skyrainbow"
ZIEL = ROOT / "daten/skyrainbow.json"
GESPERRT = ROOT / "daten/skyrainbow-gesperrt.txt"
PREISE = ROOT / "daten/skyrainbow-preise.txt"  # eigene Verkaufspreise statt Katalogpreis
PRAEFIX = "7880-"
LIEFERZEIT = [5, 10]  # angenommen, bis Lenn die echte Lieferzeit nennt


def lesen(name):
    with open(QUELLE / name, encoding="latin-1", newline="") as f:
        return list(csv.DictReader(f, delimiter=";"))


def marke(s):
    """Lenn 2026-12-01: Skyrainbow-Artikel laufen im Shop als T&S-Produkte → Markenname im Text ersetzen."""
    return re.sub(r"sky\s?-?rainbow", "T&S", s, flags=re.I) if isinstance(s, str) else s


def zahl(s):
    s = (s or "").strip().replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def slug(s):
    s = s.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:80]


def text_aus(h):
    h = html.unescape(h or "").replace("\xa0", " ")
    h = re.sub(r"<br\s*/?>", "\n", h, flags=re.I)
    h = re.sub(r"</(p|h\d|li|ul|div)>", "\n", h, flags=re.I)
    h = re.sub(r"<li[^>]*>", "• ", h, flags=re.I)
    h = re.sub(r"<[^>]+>", "", h)
    zeilen = [re.sub(r"\s+", " ", z).strip() for z in h.split("\n")]
    return [z for z in zeilen if z.strip("• ")]


def einordnen(gruppe, name):
    n = name.lower()
    if gruppe == "Kühlung":
        if "aggregat" in n: return "Kühlen", "Kühlaggregate"
        if "vitrine" in n: return "Kühlen", "Kühlvitrinen & Kühltheken"
        if "tiefkühlschrank" in n: return "Kühlen", "Tiefkühlschränke"
        if "getränkekühlschrank" in n: return "Kühlen", "Bar- & Weinkühlschränke"
        if "kühlschrank" in n: return "Kühlen", "Kühlschränke"
        return "Kühlen", "Kühltische & Saladetten"
    if gruppe == "Snack-Line":
        if "kassentisch" in n: return "Möbel & Transport", "Theken"
        if "bain-marie" in n or "thbm" in n: return "Warmhalten & Ausgabe", "Warmhalteplatten & Bain Marie"
        return "Kühlen", "Kühlvitrinen & Kühltheken"
    if gruppe in ("Zubehör", "Ersatzteile"):
        if "arbeitstisch" in n: return "Möbel & Transport", "Arbeitstische"
        return "Kühlen", "Kühlzubehör & Ersatzteile"
    if gruppe == "Kochen" or "bankettwagen" in n:
        return "Warmhalten & Ausgabe", "Ausgabe & Buffet"
    # Edelstahlmöbel
    if "handwasch" in n: return "Spülen & Wasser", "Handwaschbecken"
    if re.search(r"spültisch|spülcenter|spülbecken", n): return "Spülen & Wasser", "Spültische & Spülbecken"
    if "mülleimer" in n: return "Hygiene & Waschraum", "Abfall"
    if "wagen" in n: return "Möbel & Transport", "Wagen"
    if re.search(r"wandbord|regal|aufsatzboard|hängeschrank", n): return "Möbel & Transport", "Regale & Untergestelle"
    if "arbeitsschrank" in n: return "Möbel & Transport", "Arbeitsschränke"
    return "Möbel & Transport", "Arbeitstische"


def merkmale_aus(p):
    m = [z.lstrip("• ").strip() for z in text_aus(p["Kurzbeschreibung"])]
    extra = [("Spannung", p["Spannung"]), ("Leistung", p["Leistung"]), ("Nettoinhalt", p["Nettoinhalt"] and p["Nettoinhalt"] + " l"),
             ("Temperaturbereich", p["Temperaturbereich_von"] and f'{p["Temperaturbereich_von"]} bis {p["Temperaturbereich_bis"]}'),
             ("Kältemittel", p["Kältemittel"] and p["Kältemittel"] + (f' ({p["Kältemittel_Menge"]})' if p["Kältemittel_Menge"] else "")),
             ("Klimaklasse", p["Klimaklasse"].replace("Klimaklasse ", "")), ("Kühlsystem", p["Kühlsystem"]), ("Abtauung", p["Abtauung"]),
             ("Energieverbrauch", p["Energieverbrauch_pro_Jahr"] and p["Energieverbrauch_pro_Jahr"] + " kWh/Jahr"),
             ("Edelstahl", p["Art_des_Edelstahl"]), ("Arbeitsplatte", p["Art_der_Arbeitsplatte"]), ("Aufkantung", p["Aufkantung"]),
             ("Türanschlag", p["Türanschlag"] and p["Türanschlag"] + (" (wechselbar)" if p["Türanschlag_wechselbar"] == "ja" else "")),
             ("Abschließbar", p["Abschließbar"])]
    for k, v in extra:
        if v and not any(k.lower() in x.lower() for x in m):
            m.append(f"{k}: {v}")
    return m


def energie_aus(p):
    klasse = p["Energie_Effizienzklasse_2019_2016"] or p["Energie_Effizienzklasse_2019_2018"] or p["Energie_Effizienzklasse_2015_1094"]
    if not klasse:
        return None
    return {"klasse": klasse, "label": p["EUEnergyLabel"] or None, "datenblatt": p["Produktdatenblatt"] or None,
            "eprel": p["EPRELId"] or None}


def main():
    lager = {r["Artikelnummer"]: int(zahl(r["Lagerbestand"]) or 0) for r in lesen("skyrainbow_stocks.csv")}
    gesperrt = {z.split("#")[0].strip() for z in GESPERRT.read_text(encoding="utf-8").splitlines()} - {""} if GESPERRT.exists() else set()
    eigene = {}
    if PREISE.exists():
        for z in PREISE.read_text(encoding="utf-8").splitlines():
            if z.strip() and not z.startswith("#"):
                a, b = z.rsplit(";", 1)
                eigene[a.strip()] = zahl(b)
    vorhanden = set()
    for f in ("produkte", "casselin", "roboter", "ts-armaturen"):
        for p in json.loads((ROOT / f"daten/{f}.json").read_text(encoding="utf-8"))["produkte"]:
            for s in [p["sku"]] + [v["sku"] for v in p.get("varianten") or []]:
                vorhanden.add(s.split("-", 1)[1] if re.match(r"\d{4}-", s) else s)
    produkte, schon, ohne, slugs = [], [], [], set()
    for p in lesen("skyrainbow_products.csv"):
        roh = p["Artikelnummer"].strip()
        if lager.get(roh, 0) <= 0:
            continue
        if roh in vorhanden:
            schon.append(roh); continue
        if roh in gesperrt:
            continue
        preis = eigene.get(roh) or zahl(p["Katalogpreis"])
        if not preis:
            ohne.append(roh); continue
        name = marke(re.sub(r"\s+", " ", p["Artikelname"]).strip())
        kat, unter = einordnen(p["Warengruppe"], name)
        zeilen = text_aus(p["Beschreibung"])
        # Werbesatz des Lieferanten („direkt vom Hersteller“) passt nicht zu uns als Händler → weg
        text = marke("\n".join(z for z in zeilen if "direkt vom Hersteller" not in z)[:4000]) or name
        s = slug(name)
        if s in slugs:
            s = slug(f"{name} {roh}")
        slugs.add(s)
        bilder = [b for b in (p["Bilder"] or "").split("|") if b.strip()]
        l, b, h = (zahl(p[k]) for k in ("Laenge", "Breite", "Hoehe"))
        sicher = " ".join(z.lstrip("• ") for z in text_aus(p["Sicherheitshinweise"]) if z.lower() != "sicherheitshinweise") or None
        produkte.append({
            "sku": PRAEFIX + re.sub(r"\s+", "-", roh), "gtin": p["EAN"] or None, "name": name, "kategorie": kat, "unterkategorie": unter,
            "text": text, "merkmale": [marke(m) for m in merkmale_aus(p)],
            "masse_mm": {"breite": round(l * 10) if l else None, "tiefe": round(b * 10) if b else None, "hoehe": round(h * 10) if h else None},
            "gewicht_kg": zahl(p["Gewicht"]), "bilder": bilder, "preis_netto": preis, "bestand": lager[roh],
            "lieferzeit_tage": LIEFERZEIT, "spedition": p["Versandklasse"] != "Paket", "hersteller": "T&S",
            "staffel_netto": None, "sicherheit": marke(sicher), "energie": energie_aus(p), "varianten": [], "slug": s,
            "ausverkauft": False, "hersteller_nr": roh, "quelle": "skyrainbow",
            # Lenn 2026-12-01: Österreich kostenlos, aber bei Skyrainbow die Mehrfracht AT gegenüber DE als Zuschlag je Sendung
            "versand_zuschlag": {"AT": max(0.0, (zahl(p["Fracht_AT"]) or 0) - (zahl(p["Fracht_DE"]) or 0))},
            "zubehoer": [PRAEFIX + re.sub(r"\s+", "-", x.strip()) for x in (p["xSelling_Zubehör"] or "").split("|") if x.strip()],
            "stueck_je_sendung": int(zahl(p["maxStueckproVersandeinheit"]) or 1) or 1,
        })
    ZIEL.write_text(json.dumps({"_hinweis": "Skyrainbow-Artikel mit Lagerbestand (Export vom 2026-12-01), Verkaufspreis = Katalogpreis netto. "
                                "Erzeugt von werkzeuge/import_skyrainbow.py – nicht von Hand ändern.", "produkte": produkte},
                               ensure_ascii=False, indent=1), encoding="utf-8")
    print(len(produkte), "übernommen;", len(schon), "schon im Shop:", schon, "; ohne Preis:", ohne, "; gesperrt:", len(gesperrt))
    print(Counter((p["kategorie"], p["unterkategorie"]) for p in produkte).most_common())


if __name__ == "__main__":
    main()
