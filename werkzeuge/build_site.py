#!/usr/bin/env python3
"""Baut Domo Gastro als statische Website in den Ordner site/ (GitHub Pages, ohne Datenbank).

Quelle: daten/produkte.json (aus werkzeuge/import_metro.py), daten/site.json, daten/rechtstexte/*.html
Preise in produkte.json sind NETTO. Der Schalter Privat/Gewerbe (seite/shop.js) zeigt brutto oder netto.
Konto, Bestellung, Bewertungen laufen über den Worker (worker/), Adresse in daten/site.json "api".

Aufruf: python3 werkzeuge/build_site.py  ->  site/
"""
import csv
import html
import io
import json
import os
import re
import shutil
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site"
CFG = json.loads((ROOT / "daten/site.json").read_text(encoding="utf-8"))
PRODUKTE = json.loads((ROOT / "daten/produkte.json").read_text(encoding="utf-8"))["produkte"]
# Casselin-Sortiment (Lenn 2026-11-30, aus werkzeuge/import_casselin.py). „ausverkauft“: sichtbar, aber nicht bestellbar.
PRODUKTE += json.loads((ROOT / "daten/casselin.json").read_text(encoding="utf-8"))["produkte"]
# Prisma Food: Pizzaöfen, Teigkneter, Teigausroller (Lenn 2026-12-02, aus werkzeuge/import_prisma.py; ersetzt Casselin-Gegenstücke)
PRODUKTE += json.loads((ROOT / "daten/prisma.json").read_text(encoding="utf-8"))["produkte"]
# Serviceroboter (Lenn 2026-11-30, von ts-systemtechnik.de übernommen)
PRODUKTE += json.loads((ROOT / "daten/roboter.json").read_text(encoding="utf-8"))["produkte"]
# Mischbatterien, die im Metro-Export fehlten (Lenn 2026-12-01, von ts-systemtechnik.de übernommen)
PRODUKTE += json.loads((ROOT / "daten/ts-armaturen.json").read_text(encoding="utf-8"))["produkte"]
# CanCan (Türkei): Saftpressen, Schneidgeräte, Spülbrausen (Lenn 2026-12-03). Werden je Auftrag von Hand gefertigt („auf_auftrag“)
PRODUKTE += json.loads((ROOT / "daten/cancan.json").read_text(encoding="utf-8"))["produkte"]
# Skyrainbow-Artikel mit Lagerbestand (Lenn 2026-12-01, aus werkzeuge/import_skyrainbow.py)
PRODUKTE += json.loads((ROOT / "daten/skyrainbow.json").read_text(encoding="utf-8"))["produkte"]
# Einzelne Lagerartikel, die im Metro-Export fehlten (Lenn 2026-12-11)
PRODUKTE += json.loads((ROOT / "daten/einzelartikel.json").read_text(encoding="utf-8"))["produkte"]
# Ergänzungen zu einzelnen Artikeln (Preis, Texte, Bilder …), gehen vor den Importdaten (Lenn 2026-12-01)
_ERG = {k: v for k, v in json.loads((ROOT / "daten/ergaenzungen.json").read_text(encoding="utf-8")).items() if not k.startswith("_")}
for _p in PRODUKTE:
    _p.update(_ERG.get(_p["sku"], {}))
# Preisanpassungen nach Google-Preisvergleich (Lenn 2026-12-03, daten/preis-anpassung.csv): gehen vor allen Importpreisen
_PREIS = {}
for _z in (ROOT / "daten/preis-anpassung.csv").read_text(encoding="utf-8").splitlines():
    _z = _z.split("#")[0].strip()
    if _z:
        _k, _v = _z.split(";")
        _PREIS[_k.strip()] = float(_v.replace(",", "."))
for _p in PRODUKTE:
    if _p["sku"] in _PREIS and not _p.get("varianten"):
        _p["preis_netto"] = _PREIS[_p["sku"]]
    for _v in _p.get("varianten") or []:  # Haubenbreiten usw. (Lenn 2026-12-21: 5 % unter METRO auch für Varianten)
        if _v.get("sku") in _PREIS:
            _v["preis_netto"] = _PREIS[_v["sku"]]
# Tellerwärmer und Tellerstapler (T&S-Artikel) kommen von Mobile Containing (Lenn 2026-12-03); Casselin-Tellerwärmer bleiben Casselin
for _p in PRODUKTE:
    if _p.get("hersteller") not in ("Casselin", "Prismafood") and re.search(r"Tellerw[äa]rmer|Tellerstapler", _p["name"], re.I):
        _p["hersteller"] = "Mobile Containing"
# Artikel, die ganz aus dem Shop sollen (Lenn 2026-12-01, daten/entfernt.txt; Daten bleiben, Zeile löschen holt sie zurück)
_WEG = {z.split("#")[0].strip() for z in (ROOT / "daten/entfernt.txt").read_text(encoding="utf-8").splitlines()} - {""}
PRODUKTE = [_p for _p in PRODUKTE if _p["sku"] not in _WEG]
# Tote Bildlinks weglassen, Produkte ganz ohne Bild ausblenden (Lenn 2026-12-02, daten/tote-bilder.txt aus Workflow „Bilder prüfen“)
_TOT = {z.split("#")[0].strip() for z in (ROOT / "daten/tote-bilder.txt").read_text(encoding="utf-8").splitlines()} - {""}
# Bereinigte Fassungen fremder Bilder (Lenn 2026-12-04: schwarzer Strich links im Deckenhauben-Bild entfernt)
BILD_ERSATZ = {"https://ts-systemtechnik.de/wp-content/uploads/2023/06/Deckenhaube-Kastenform.png":
               "https://domogastro.de/bilder/ersatz/deckenhaube-kastenform.webp"}
for _p in PRODUKTE:
    _p["bilder"] = [BILD_ERSATZ.get(b, b) for b in _p.get("bilder") or [] if b not in _TOT]
    for _v in _p.get("varianten") or []:
        if _v.get("bilder"):
            _v["bilder"] = [BILD_ERSATZ.get(b, b) for b in _v["bilder"] if b not in _TOT]
PRODUKTE = [_p for _p in PRODUKTE if _p["bilder"]]
# Artikel, die der Lieferant gerade nicht liefern kann: sichtbar, aber nicht bestellbar (Lenn 2026-12-01, daten/ausverkauft.txt)
_AUS = {z.split("#")[0].strip() for z in (ROOT / "daten/ausverkauft.txt").read_text(encoding="utf-8").splitlines()} - {""}
for _p in PRODUKTE:
    if _p["sku"] in _AUS:
        _p["ausverkauft"] = True
# Skyrainbow-Lagerbestand (Lenn 2026-12-15): täglich gegen 16 Uhr aus der Lieferantenliste (werkzeuge/skyrainbow_lager.py,
# Workflow lager.yml). Bestand wird auf der Produktseite angezeigt; 0 oder nicht mehr gelistet = ausverkauft (nicht bestellbar,
# nicht im Shopping-Feed). Kommt wieder Ware, wird der Artikel beim nächsten Abgleich automatisch wieder bestellbar.
_SKY = ROOT / "daten/skyrainbow-lager.json"
SKY_LAGER = json.loads(_SKY.read_text(encoding="utf-8"))["bestand"] if _SKY.exists() else {}
for _p in PRODUKTE:
    if _p.get("quelle") == "skyrainbow" and _p["sku"] in SKY_LAGER:
        _p["bestand"] = SKY_LAGER[_p["sku"]]
        _p["lager_zeigen"] = True
        if _p["bestand"] <= 0:
            _p["ausverkauft"] = True

# Kategorien nachschärfen (Lenn 2026-11-30: „ob die Produkte in allen Kategorien Sinn machen“). Gilt für alle Quellen,
# übersteht also neue Importe. Reihenfolge zählt: erste passende Regel gewinnt. (nur_in = nur wenn bisher in dieser Kategorie)
KORREKTUR = [
    # Armaturen zuerst: „…Mischbatterie mit Zweihebelmischer“ darf nicht in die Mixer-Regel fallen (Lenn 2026-12-01)
    (r"Mischbatterie|Spülbrause|Geschirrbrause|Ofenbrause", "Spülen & Wasser", "Armaturen & Füller", None),
    (r"Luftreiniger|Luftqualität|CO₂-Monitor", "Lüftung", "Luftreiniger & Messgeräte", None),
    (r"\bKorb\b.*Fri(t)?teuse|Gitterrost|Backblech", "Kochen", "Zubehör", "Kochen"),
    # Lenn 2026-12-02: Teig kneten und ausrollen ist Vorbereitung, nicht Kochen (Pizzeria findet alles an einer Stelle)
    (r"Teigknet|Teigausroll", "Vorbereitung", "Teigmaschinen", None),
    (r"mixer|rührer|mischer(?!.*batterie)|blender", "Kochen", "Mixer", None),
    (r"Teigausrollmaschine|Vakuumiergerät", "Vorbereitung", "Maschinen", None),
    (r"Fettabscheider", "Spülen & Wasser", "Fettabscheider", None),
    (r"Waschbecken", "Spülen & Wasser", "Handwaschbecken", None),
    (r"Reiniger|Klarspüler|Entkalker", "Spülen & Wasser", "Reinigungsmittel", None),
    (r"Müllsack|Abfall Behälter", "Hygiene & Waschraum", "Abfall", None),
    (r"Wandschrank|Hängeschrank", "Möbel & Transport", "Regale & Untergestelle", None),
    (r"Wasserkocher|Kaffeemühle|Glühwein", "Bar & Getränke", "Kaffee & Heißgetränke", None),
    (r"Gläser-Kühlmaschine|Eis-?Crusher|Eiswürfel|Zitruspresse", "Bar & Getränke", "Bar & Eis", None),
    (r"Cerealien|Getreidespender", "Warmhalten & Ausgabe", "Ausgabe & Buffet", None),
    (r"Tellerwärmer|Stapelplattform", "Warmhalten & Ausgabe", "Tellerstapler & Tellerwärmer", None),
    (r"Pommeswärmer", "Warmhalten & Ausgabe", "Warmhalteplatten & Bain Marie", None),
    (r"Kebab", "Kochen", "Snackgeräte", None),
    (r"Hochtemperatur-?behälter", "Vorbereitung", "Gastronorm-Behälter", "Kochen"),
    (r"Pumpspender|Pump-Spender|Pumpenspender|Pumpen-Spender|Saucenpumpe|Soßenerhitzer|Tetra-Pack Wärmer|Heiße Theke|Nudelspender", "Warmhalten & Ausgabe", "Ausgabe & Buffet", "Kochen"),
    (r"Fri(t)?teuse", "Kochen", "Fritteusen", "Kochen"),
    (r"Gasherd|Induktions(herd|platte|kochfeld)|Kochfeld", "Kochen", "Herde & Kochfelder", "Kochen"),
    (r"Heißluftofen|Snack-Ofen", "Kochen", "Heißluft- & Snacköfen", "Kochen"),
    (r"Pastakocher", "Kochen", "Pastakocher", "Kochen"),
    (r"Suppentopf", "Warmhalten & Ausgabe", "Warmhalteplatten & Bain Marie", "Kochen"),  # zum Warmhalten, wie Suppenwärmer
    (r"Kühltheke|Beistelltisch|Gekühlter Unterbau", "Kühlen", "Kühltische & Saladetten", "Kühlen"),
    (r"Eutecti|Eutekti", "Warmhalten & Ausgabe", "Kühlbuffet (Eutektik)", "Warmhalten & Ausgabe"),
    (r"Display|Buffetanzeige|Büffetanzeige|Auflauf|Ramekin|Ramequin|Glockenbuffet", "Warmhalten & Ausgabe", "Buffet-Displays", "Warmhalten & Ausgabe"),
    (r"Vitrine", "Warmhalten & Ausgabe", "Warmhaltevitrinen", "Warmhalten & Ausgabe"),
    (r"Wärmeschrank|Warmhalteschrank|Wärmeschublade|Beheiz\w* (Wand)?regal", "Warmhalten & Ausgabe", "Wärmeschränke & Wärmeregale", ("Warmhalten & Ausgabe", "Kochen")),
]
UMBENANNT = {("Warmhalten & Ausgabe", "Tellerstapler"): "Tellerstapler & Tellerwärmer", ("Bar & Getränke", "Mixer & Bar"): "Bar & Eis",
             ("Kochen", "Mixer & Rührmaschinen"): "Mixer", ("Kochen", "Kessel, Pastakocher & Kippbratpfannen"): "Pastakocher"}
# Einzelne Artikel nach Sinn statt Schlagwort (Lenn 2026-12-02, daten/einordnung.json)
EINORDNUNG = json.loads((ROOT / "daten/einordnung.json").read_text(encoding="utf-8"))
_KOCHLINIE = re.compile(r"Lini?e (600|700)|Ligne 600", re.I)


def _korrigieren(p):
    if p.get("varianten"):
        return
    m = _KOCHLINIE.search(p["name"])
    linie = (m.group(1) or "600") if m else (p["unterkategorie"][-3:] if p["unterkategorie"].startswith("Kochlinie") else None)
    if linie:  # Module einer Kochlinie passen nur untereinander zusammen (gleiche Tiefe/Höhe) → alle in „Kochlinie 600/700“
        p["kategorie"], p["unterkategorie"] = "Kochen", f"Kochlinie {linie}"
        if f"Linie {linie}" not in p["name"]:  # Casselin-Liste kappt Namen bei 80 Zeichen („… HP 80 - Li“)
            n = re.sub(r"\s*-\s*(L[a-z]*(\s+\d*)?)?$", "", p["name"])
            n = re.sub(r"Elektrobackofe$", "Elektrobackofen", n)
            hp = re.search(r"HP(\d+)$", p["sku"])
            if hp and "HP" not in n:
                n += f" HP {hp.group(1)}"
            p["name"] = f"{n} - Linie {linie}"
        # Casselin-Übersetzung „freistehend“ meint hier Tischgerät ohne Unterbau (Höhe ca. 33–45 cm) → irreführend
        p["name"] = re.sub(r"^Gasherd, freistehend,", "Gasherd zum Aufstellen,", p["name"])
        p["name"] = re.sub(r"^Freistehender Elektroherd", "Elektroherd zum Aufstellen", p["name"])
        return
    for muster, kat, unter, nur_in in KORREKTUR:
        if (nur_in is None or p["kategorie"] in ((nur_in,) if isinstance(nur_in, str) else nur_in)) and re.search(muster, p["name"], re.I):
            p["kategorie"], p["unterkategorie"] = kat, unter
            break
    p["unterkategorie"] = UMBENANNT.get((p["kategorie"], p["unterkategorie"]), p["unterkategorie"])
    if p["sku"] in EINORDNUNG["verschieben"]:
        p["kategorie"], p["unterkategorie"] = EINORDNUNG["verschieben"][p["sku"]]


for _p in PRODUKTE:
    _korrigieren(_p)


# Lenn 2026-12-01: Lieferzeit „9–10 Werktage“ → „3–10 Werktage“; Hersteller: Oxford → T&S, alles in „Terrasse & Raum“ ist Lacor
LIEFERZEIT_NEU = {(9, 10): [3, 10]}
for _p in PRODUKTE:
    for _x in [_p] + list(_p.get("varianten") or []):
        if tuple(_x.get("lieferzeit_tage") or ()) in LIEFERZEIT_NEU:
            _x["lieferzeit_tage"] = LIEFERZEIT_NEU[tuple(_x["lieferzeit_tage"])]
    # Lenn 2026-12-01: als Hersteller nur „T&S“ (Firmenname im Impressum bleibt T&S Systemtechnik GmbH)
    if (_p.get("hersteller") or "").startswith(("Oxford", "T&S Systemtechnik")):
        _p["hersteller"] = "T&S"
    if (_p.get("hersteller") or "").startswith("AIR8"):  # Lenn 2026-12-01: nur „AIR8“
        _p["hersteller"] = "AIR8"
    if _p["kategorie"] == "Terrasse & Raum":
        _p["hersteller"] = "Lacor"


def _nur_mit_preis(produkte):
    """Artikel ohne Preis kommen nicht in den Shop (Lenn 2026-11-19). Varianten ohne Preis fallen weg,
    Produkte ohne bepreiste Variante ganz. Die Daten bleiben in produkte.json, sobald ein Preis da ist, erscheinen sie wieder."""
    aus = []
    for p in produkte:
        if p.get("varianten"):
            v = [x for x in p["varianten"] if x.get("preis_netto")]
            if v:
                aus.append({**p, "varianten": v})
        elif p.get("preis_netto"):
            aus.append(p)
    return aus


PRODUKTE = _nur_mit_preis(PRODUKTE)
LAENDER = json.loads((ROOT / "daten/laender.json").read_text(encoding="utf-8"))
NEWSLETTER = json.loads((ROOT / "daten/newsletter.json").read_text(encoding="utf-8"))  # Newsletter mit Double-Opt-in (Lenn 2026-11-24)
STAND = datetime.now(timezone.utc).strftime("%Y%m%d%H%M")  # Bauzeit: Produktliste neu laden statt 10 Min. Browser-Cache
AKTION = {k: v for k, v in json.loads((ROOT / "daten/aktion.json").read_text(encoding="utf-8")).items() if k != "hinweis"}  # Preisaktion (Black Week)

# Auslandsversand (Lenn 2026-11-19): Gewichte gibt es noch nicht, deshalb grob aus den Außenmaßen geschätzt
# (ca. 120 kg je m³ umbauter Raum, Gastro-Geräte aus Edelstahl). Ohne Maße 5 kg. Sehr lange oder schwere Teile gehen per Spedition (sp, nur Info).
_ELEKTRO = re.compile(r"\b\d[\d.,]*\s*(W|kW|Watt)\b|\d\s*V\b|Volt|\bHz\b|Motor|elektr|Stecker|Leuchtmittel|\bLED|Akku|(?<!misch)batterie|Automatisch|Sensor|Thermostat", re.I)
# Gas- oder Starkstromgerät (Hinweis „nur vom Fachbetrieb anschließen“); „Gastro…“ zählt nicht
_GAS_STROM = re.compile(r"\bgas(?!tro)|erdgas|flüssiggas|propan|\b400\s*-?\s*v\b|drehstrom|starkstrom", re.I)


def versandangaben(p, breite=None):
    m = p.get("masse_mm") or {}
    seiten = [x for x in (breite or m.get("breite"), m.get("tiefe"), m.get("hoehe")) if x]
    if p.get("gewicht_kg"):
        kg = p["gewicht_kg"]
    elif len(seiten) == 3:
        kg = max(0.3, round(seiten[0] * seiten[1] * seiten[2] / 1e6 * 0.12, 1))
    else:
        kg = 5.0
    lang = max(seiten) if seiten else 0
    sp = bool(p.get("spedition")) or kg > 31.5 or lang > 1200
    text = " ".join(p.get("merkmale") or []) + " " + p["name"] + " " + (p.get("text") or "")
    r = {"g": kg, "sp": sp, "el": bool(_ELEKTRO.search(text))}
    if any((p.get("versand_zuschlag") or {}).values()):  # Versandzuschlag je Land und Sendung (Skyrainbow nach AT)
        r["zu"] = {k: v for k, v in p["versand_zuschlag"].items() if v}
        r["ve"] = p.get("stueck_je_sendung") or 1
    return r


def laender_tabelle():
    """Versandpreise je Land für die Seite „Versand und Zahlung“ (netto und für Privatkunden mit MwSt. des Lieferlandes)."""
    def geld(x):
        return f"{x:,.2f} €".replace(",", "X").replace(".", ",").replace("X", ".")
    zeilen = []
    for l in LAENDER["laender"]:
        if not l["zone"]:
            continue
        z = LAENDER["zonen"][l["zone"]]
        f = 1 + l["mwst"] / 100 if LAENDER["oss"] else 1.19
        f = 1 if not l["eu"] else f
        if not z["paket"]:
            zeilen.append(f"<tr><td>{e(l['n'])}</td><td>kostenlos</td><td>kostenlos</td></tr>")
            continue
        zeilen.append(f"<tr><td>{e(l['n'])}</td><td>{geld(z['paket'])}</td><td>{geld(round(z['paket'] * f, 2))}</td></tr>")
    return ("<div style='overflow-x:auto'><table class='tabelle'><thead><tr><th>Lieferland</th><th>je Bestellung, netto</th><th>Privat inkl. MwSt.</th></tr></thead><tbody>"
            + "".join(zeilen) + "</tbody></table></div>")



VERGLEICH = []


# Nicht in Google-Shopping-Anzeigen (Lenn 2026-12-04, daten/nicht-bewerben.txt), bleiben im Shop
NICHT_BEWERBEN = {z.split("#")[0].strip() for z in (ROOT / "daten/nicht-bewerben.txt").read_text(encoding="utf-8").splitlines()} - {""}

# Fokus-Artikel für die Shopping-Kampagne (Lenn 2026-12-04, daten/fokus.txt; ganze Nummern oder Nummern-Anfänge)
FOKUS = [z.split("#")[0].strip() for z in (ROOT / "daten/fokus.txt").read_text(encoding="utf-8").splitlines() if z.split("#")[0].strip()]
WEIHNACHTEN = {z.split("#")[0].strip() for z in (ROOT / "daten/weihnachten.txt").read_text(encoding="utf-8").splitlines() if z.split("#")[0].strip()}


def shopping_feed():
    """Produktdaten für Google Merchant Center (Google Shopping), Lenn 2026-11-20: site/google-shopping.xml.
    Preise brutto inkl. 19 % (Deutschland), während einer Preisaktion zusätzlich sale_price mit Zeitraum.
    Varianten (Haubenbreiten) als eigene Artikel mit item_group_id; der Link wählt die Variante vor (?v=SKU)."""
    from datetime import datetime, timedelta, timezone
    from xml.sax.saxutils import escape as x
    mwst = CFG["mwst"]
    bis = AKTION.get("bis")
    aktion = AKTION.get("prozent") and bis and datetime.fromisoformat(bis.replace("Z", "+00:00")) > datetime.now(timezone.utc)

    def r2(v):
        return float(f"{v + 1e-9:.2f}")

    def brutto(n):
        return f"{r2(n * (1 + mwst)):.2f} EUR"

    def textfeld(t):
        return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t or "")).strip()[:4900]

    def marke(h):
        return "T&S Systemtechnik" if h.startswith("T&S") else h

    def eintrag(p, sku, name, netto, bestand, lz, bilder, gtin, gruppe=None):
        if not netto or not bilder:
            return ""
        link = f"{SITE_URL}/produkt/{p['slug']}/" + (f"?v={sku}" if gruppe else "")
        if bestand:
            verf = "<g:availability>in_stock</g:availability>"
        else:
            tage = max(lz) if isinstance(lz, list) and lz else 14
            ab = (date.today() + timedelta(days=int(tage))).isoformat()
            verf = f"<g:availability>backorder</g:availability><g:availability_date>{ab}T12:00:00+01:00</g:availability_date>"
        t = [f"<g:id>{x(sku)}</g:id>", f"<title>{x(name[:150])}</title>",
             f"<description>{x(textfeld(p.get('text')) or name)}</description>",
             f"<link>{x(link)}</link>", f"<g:image_link>{x(bilder[0])}</g:image_link>",
             *[f"<g:additional_image_link>{x(b)}</g:additional_image_link>" for b in bilder[1:10]],
             verf, f"<g:price>{brutto(netto)}</g:price>", "<g:condition>new</g:condition>",
             f"<g:brand>{x(marke(p['hersteller']))}</g:brand>",
             f"<g:product_type>{x(p['kategorie'] + ' > ' + p['unterkategorie'])}</g:product_type>"]
        if aktion and sku in AKTION.get("ohne_streichpreis", []):
            # Preis während der Aktion erhöht: rabattierten Preis als normalen Preis melden, kein sale_price (kein Streichpreis)
            t = [z.replace(f"<g:price>{brutto(netto)}</g:price>", f"<g:price>{brutto(r2(netto * (100 - AKTION['prozent']) / 100))}</g:price>") for z in t]
        elif aktion and not ohne_aktion(sku):
            neu = r2(netto * (100 - AKTION["prozent"]) / 100)
            t += [f"<g:sale_price>{brutto(neu)}</g:sale_price>",
                  f"<g:sale_price_effective_date>{AKTION['von']}/{AKTION['bis']}</g:sale_price_effective_date>"]
        if gtin and str(gtin) not in ("None", ""):
            t.append(f"<g:gtin>{x(str(gtin))}</g:gtin>")
        else:
            t.append("<g:identifier_exists>no</g:identifier_exists>")
        if gruppe:
            t.append(f"<g:item_group_id>{x(gruppe)}</g:item_group_id>")
        if p.get("spedition"):
            t.append("<g:shipping_label>spedition</g:shipping_label>")
        if sku in NICHT_BEWERBEN or p["sku"] in NICHT_BEWERBEN:
            t.append("<g:excluded_destination>Shopping_ads</g:excluded_destination>")
        if any(sku.startswith(f) or p["sku"].startswith(f) for f in FOKUS):
            t.append("<g:custom_label_0>fokus</g:custom_label_0>")
        if sku in WEIHNACHTEN or p["sku"] in WEIHNACHTEN:
            t.append("<g:custom_label_1>weihnachten</g:custom_label_1>")
        if not p.get("ausverkauft") and netto >= CFG.get("vergleich_ab_netto", 0):
            lzt = lz if isinstance(lz, list) and lz and lz[0] else [5, 10]
            VERGLEICH.append({
                "sku": sku, "title": name[:255], "brand": marke(p["hersteller"]), "url": link,
                "price": f"{brutto_wirksam(netto, sku):.2f}", "eans": "" if not gtin or str(gtin) == "None" else str(gtin),
                "hans": p.get("hersteller_nr") or "", "categoryPath": p["kategorie"] + " > " + p["unterkategorie"],
                "description": textfeld(p.get("text"))[:1000], "imageUrls": ";".join(bilder[:10]),
                "delivery": f"Lieferung in {lzt[0]}-{lzt[1]} Werktagen" if lzt[1] and lzt[1] != lzt[0] else f"Lieferung in {lzt[0]} Werktagen",
                "fulfillmentType": "Spedition" if p.get("spedition") else "Paketdienst",
                "deliveryCosts_spedition" if p.get("spedition") else "deliveryCosts_gls": "0.00",
                "paymentCosts_paypal": "0.00", "paymentCosts_cash_in_advance": "0.00", "conditionType": "NEW"})
        return "<item>" + "".join(t) + "</item>"

    items = []
    for p in PRODUKTE:
        if p["varianten"]:
            for v in p["varianten"]:
                items.append(eintrag(p, v["sku"], f'{p["name"]}, Breite {v["breite_mm"]} mm', v.get("preis_netto"), v.get("bestand"),
                                     v.get("lieferzeit_tage"), v.get("bilder") or p["bilder"], None, gruppe=p["sku"]))
        elif not p.get("ausverkauft"):
            items.append(eintrag(p, p["sku"], p["name"], p.get("preis_netto"), p.get("bestand"), p.get("lieferzeit_tage"), p["bilder"], p.get("gtin")))
    gesehen, eindeutig = set(), []  # manche Artikelnummern stehen in zwei Produkten: nur einmal melden
    for i in items:
        k = re.search(r"<g:id>(.*?)</g:id>", i)
        if k and k.group(1) not in gesehen:
            gesehen.add(k.group(1)); eindeutig.append(i)
    items = eindeutig
    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>'
           f'<title>{x(CFG["name"])}</title><link>{SITE_URL}/</link><description>{x(CFG["claim"])}</description>\n'
           + "\n".join(items) + "\n</channel></rss>\n")
    (OUT / "google-shopping.xml").write_text(xml, encoding="utf-8")
    # Preisvergleichsportale (Lenn 2026-12-03): idealo-CSV-Format (UTF-8, Komma, Punkt als Dezimalzeichen), wird bei jedem Bauen neu erzeugt
    spalten = ["sku", "title", "brand", "url", "price", "eans", "hans", "categoryPath", "description", "imageUrls", "delivery",
               "fulfillmentType", "deliveryCosts_gls", "deliveryCosts_spedition", "paymentCosts_paypal", "paymentCosts_cash_in_advance", "conditionType"]
    puf = io.StringIO()
    w = csv.DictWriter(puf, fieldnames=spalten, lineterminator="\n")
    w.writeheader()
    gesehen = set()
    for z in VERGLEICH:
        if z["sku"] not in gesehen:
            gesehen.add(z["sku"]); w.writerow(z)
    (OUT / "preisvergleich.csv").write_text(puf.getvalue(), encoding="utf-8")
    print(f"preisvergleich.csv: {len(gesehen)} Artikel")
    return len(items)

def rechnen_js():
    """seite/rechnen.js für den Browser aus worker/src/steuer.js (gleiche Rechnung wie auf dem Server)."""
    q = (ROOT / "worker/src/steuer.js").read_text(encoding="utf-8").replace("export function", "function")
    namen = re.findall(r"^function (\w+)", q, re.M)
    (ROOT / "seite/rechnen.js").write_text(f"/* erzeugt von build_site.py aus worker/src/steuer.js, nicht von Hand ändern */\nwindow.DGR = (function () {{\n{q}\nreturn {{ {', '.join(namen)} }};\n}})();\n", encoding="utf-8")
RECHT = ROOT / "daten/rechtstexte"
BASIS = os.environ.get("SITE_BASIS", "").rstrip("/")
# Raumplaner vorerst offline (Lenn 2026-12-02): kein Menüpunkt, keine Seite. True = wieder an, Code bleibt vollständig.
RAUMPLANER = False
KP_TITEL = "Küche mit KI planen"  # Lenn 2026-12-02: Gespräch mit Domo → Einkaufsliste → Warenkorb
API = (os.environ.get("SITE_API") or CFG.get("api", "")).rstrip("/")
CNAME = (ROOT / "CNAME").read_text(encoding="utf-8").strip() if (ROOT / "CNAME").exists() else ""
SITE_URL = f"https://{CNAME}" if CNAME else "https://lenn5555.github.io/domogastro"
# Vorschau: für Suchmaschinen gesperrt, mit Hinweisleiste oben (SITE_VORSCHAU=ja)
VORSCHAU = os.environ.get("SITE_VORSCHAU", "") == "ja"
e = html.escape
SEITEN = []

KAT_TEXT = {
    "Lüftung": "Wand-, Kasten- und Deckenhauben nach Maß, Filter und Luftreiniger",
    "Kochen": "Kochlinien, Herde, Pizzaöfen, Grillplatten, Fritteusen und Snackgeräte",
    "Kühlen": "Kühlschränke, Saladetten, Kühlvitrinen und Tiefkühlschränke",
    "Vorbereitung": "Aufschnittmaschinen, Teigmaschinen, Vakuumierer und Gastronorm-Behälter",
    "Warmhalten & Ausgabe": "Tellerstapler, Wärmebrücken, Bain Marie und Buffet",
    "Spülen & Wasser": "Geschirr- und Gläserspüler, Handwaschbecken und Armaturen",
    "Hygiene & Waschraum": "Händetrockner, Spender, Abfall und Waschraum",
    "Möbel & Transport": "Regale, Untergestelle, Wagen und Theken",
    "Bar & Getränke": "Mixer, Eiswürfelbereiter, Zitruspressen und Bar",
    "Serviceroboter": "Servier-, Liefer- und Transportroboter für Restaurant, Hotel und Pflege",
    "Terrasse & Raum": "Heizstrahler für Terrasse und Gastraum",
    "Küchenhelfer": "Kleingeräte und Werkzeuge für die Profiküche",
}
KAT_REIHE = list(KAT_TEXT)


def slug(s):
    s = s.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss").replace("&", "und")
    return "-".join("".join(c if c.isalnum() else " " for c in s).split())


def u(pfad):
    return f"{BASIS}{pfad}"


def uv(pfad):
    """Wie u(), aber mit Inhalts-Prüfsumme, damit Browser nach Änderungen nicht die alte Datei aus dem Cache nehmen."""
    import hashlib
    datei = ROOT / "seite" / pfad.lstrip("/")
    return f"{u(pfad)}?v={hashlib.sha1(datei.read_bytes()).hexdigest()[:8]}" if datei.exists() else u(pfad)


def preise(p):
    if p["varianten"]:
        return [v["preis_netto"] for v in p["varianten"] if v.get("preis_netto")]
    return [p["preis_netto"]] if p.get("preis_netto") else []


def ab_preis(p):
    w = preise(p)
    return min(w) if w else None


AUFTRAG_HINWEIS = ('<p class="klein auftrag-hinweis"><b>Wird für Sie gefertigt:</b> Dieses Gerät wird erst nach Ihrer Bestellung beim Hersteller '
                   'von Hand gebaut. Fertigung und Versand dauern zusammen 2–4 Wochen.</p>')


def lieferzeit(lz, bestand=None):
    if not lz or not lz[0]:
        return "Lieferzeit auf Anfrage"
    a, b = lz
    if a >= 10 and a % 5 == 0 and b and b % 5 == 0:  # lange Lieferzeiten in Wochen (z. B. CanCan, Fertigung auf Auftrag)
        t = f"Lieferzeit {a // 5}–{b // 5} Wochen" if b != a else f"Lieferzeit {a // 5} Wochen"
    else:
        t = f"Lieferzeit {a}–{b} Werktage" if b and b != a else f"Lieferzeit {a} Werktage"
    return t if bestand != 0 else t + " (derzeit nicht vorrätig, ggf. länger)"


def masse(m):
    teile = [f"{n} {m[k]} mm" for k, n in (("breite", "B"), ("tiefe", "T"), ("hoehe", "H")) if m.get(k)]
    return " × ".join(teile)


def aktion_laeuft():
    bis, von = AKTION.get("bis"), AKTION.get("von")
    jetzt = datetime.now(timezone.utc)
    return bool(AKTION.get("prozent") and bis and datetime.fromisoformat(bis.replace("Z", "+00:00")) > jetzt
                and (not von or datetime.fromisoformat(von.replace("Z", "+00:00")) <= jetzt))


def brutto_wirksam(netto, sku):
    """Bruttopreis, den Privatkunden beim Bauen sehen (inkl. laufender Preisaktion), gerundet wie im Browser."""
    n = netto
    if aktion_laeuft() and not ohne_aktion(sku):
        n = float(f"{netto * (100 - AKTION['prozent']) / 100 + 1e-9:.2f}")
    return float(f"{n * (1 + CFG['mwst']) + 1e-9:.2f}")


def eur_de(v):
    return f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".") + " €"


def ohne_aktion(sku):
    """Artikel ist von der Preisaktion ausgenommen (daten/aktion.json „ausgenommen“: Artikelnummern-Anfänge)."""
    return any(str(sku).startswith(x) for x in AKTION.get("ausgenommen", []))


def preis_html(netto, ab=False, gross=False, sku=""):
    if not netto:
        return '<span class="anfrage">Preis auf Anfrage</span>'
    return (f'<div class="{"preis-gross" if gross else ""}"><span class="pr" data-netto="{netto:.2f}"{" data-ab=1" if ab else ""}{" data-oa=1" if ohne_aktion(sku) else ""}></span>'
            f'<span class="steuer"></span></div>')


def kategorien():
    da = {p["kategorie"] for p in PRODUKTE}
    return [k for k in KAT_REIHE if k in da] + sorted(da - set(KAT_REIHE))


BF_TITEL = "Stellfüße & Einschlagfüße"


def stellfuesse():
    """Eigene Seite für den Spezialshop beinundfuss.de (Menüpunkt und Kachel bei „Nach Bereich einkaufen“)."""
    return f"""<div class="seite g"><div class="in" style="max-width:1100px">
<nav class="pfad" aria-label="Pfad"><a href="{u('/')}">Start</a> › {e(BF_TITEL)}</nav>
<p class="kicker">Unser Spezialshop</p><h1 class="titel">Stellfüße und Einschlagfüße</h1>
<a class="bf-bild" href="https://beinundfuss.de/" target="_blank" rel="noopener"><img src="{u('/bilder/beinundfuss-fuesse.webp')}" alt="Stellfüße, Edelstahl-Stellbeine und Einschlagfüße von Beinundfuß" width="1344" height="390"></a>
<div class="bf-text">
<p>Gerätefüße gibt es bei uns in einem eigenen Shop: <b>beinundfuss.de</b>. Dort finden Sie Stellfüße, Einschlagfüße, Maschinenfüße und Edelstahl-Stellbeine für Gastro-Geräte, Kühlmöbel, Arbeitstische und Maschinen.</p>
<ul class="merkmale"><li>Stellfüße mit Gewinde, höhenverstellbar, aus Edelstahl oder verzinktem Stahl</li><li>Einschlagfüße und Rohrstopfen für Rund- und Vierkantrohre</li><li>Ein Berater findet den passenden Fuß nach Gewinde, Last und Boden</li><li>Feste Nettopreise, direkt bestellen</li></ul>
<p class="klein">Beinundfuß ist wie Domo Gastro ein Shop der T&amp;S Systemtechnik GmbH.</p>
<a class="btn pri" href="https://beinundfuss.de/" target="_blank" rel="noopener">Zu beinundfuss.de</a></div></div></div>"""


# Lenn 2026-11-23: Google zeigte das transparente Logo.svg (dunkel auf Karo) als Bild/Kleinbild. Darum eigenes Icon auf Navy + Logo-Angabe für Google.
LD_START = '<script type="application/ld+json">' + json.dumps([
    {"@context": "https://schema.org", "@type": "WebSite", "name": "Domo Gastro", "url": SITE_URL + "/"},
    {"@context": "https://schema.org", "@type": "Organization", "name": "Domo Gastro", "url": SITE_URL + "/", "logo": SITE_URL + "/icon-512.png", "image": SITE_URL + "/logo-teilen.png"},
], ensure_ascii=False) + '</script>'


def seite(titel, inhalt, pfad, beschreibung="", aktiv="", index=True):
    if index:
        SEITEN.append(pfad)
    nav = "".join(f'<a href="{u("/" + slug(k) + "/")}"{" aria-current=page" if k == aktiv else ""}>{e(k)}</a>' for k in kategorien())
    nav += f'<a href="{u("/stellfuesse/")}"{" aria-current=page" if aktiv == BF_TITEL else ""}>{e(BF_TITEL)}</a>'
    nav += f'<a href="{u("/kueche-planen/")}"{" aria-current=page" if aktiv == KP_TITEL else ""}>{e(KP_TITEL)}</a>'
    if RAUMPLANER:
        nav += f'<a href="{u("/raumplaner/")}"{" aria-current=page" if aktiv == "Raumplaner" else ""}>Raumplaner</a>'
    dg = {"mwst": CFG["mwst"], "modus": CFG["standard_modus"], "api": API, "mail": CFG["anfrage_email"], "basis": BASIS, "versand": LAENDER, "ads": CFG.get("google_ads_id", ""), "adsKauf": CFG.get("google_ads_kauf_label", ""), "aktion": AKTION, "v": STAND}
    return f"""<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(titel)}</title><meta name="description" content="{e((beschreibung or CFG['claim'])[:160])}">
<link rel="canonical" href="{SITE_URL}{pfad}"><meta name="theme-color" content="#0A1628">
<meta property="og:title" content="{e(titel)}"><meta property="og:locale" content="de_DE">
{'' if index and not VORSCHAU else '<meta name="robots" content="noindex">'}
<meta property="og:type" content="website"><meta property="og:site_name" content="Domo Gastro"><meta property="og:url" content="{SITE_URL}{pfad}"><meta property="og:image" content="{SITE_URL}/logo-teilen.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<link rel="stylesheet" href="{uv('/stil.css')}"><link rel="icon" href="{u('/favicon.ico')}" sizes="48x48"><link rel="icon" href="{u('/favicon.svg')}" type="image/svg+xml"><link rel="apple-touch-icon" href="{u('/apple-touch-icon.png')}"><link rel="manifest" href="{u('/site.webmanifest')}">
{LD_START if pfad == "/" else ""}
<script>window.DG={json.dumps(dg)}</script><script src="{uv('/rechnen.js')}" defer></script><script src="{uv('/shop.js')}" defer></script></head>
<body>
{'<div style="background:#F2B84B;color:#0A1628;text-align:center;font:600 14px/1.4 sans-serif;padding:8px 16px">Vorschau – noch kein echter Shop. Bestellungen werden nicht ausgeführt.</div>' if VORSCHAU else ''}
<p class="aktion-band aktion-hinweis" hidden></p>
<div class="top g"><div class="in">
<form class="suche" action="{u('/suche/')}" role="search"><label class="sr" for="q">Suche</label><input id="q" name="q" placeholder="Suche nach Artikel, Artikelnummer oder Kategorie"><button>Suchen</button></form>
<div class="r"><a class="konto-link" href="{u('/konto/')}">Anmelden | Konto anlegen</a>
<div class="seg" role="group" aria-label="Preisanzeige"><button type="button" aria-pressed="true" data-modus="privat">Privat</button><button type="button" aria-pressed="false" data-modus="gewerbe">Gewerbe</button></div>
<a class="korb" href="{u('/warenkorb/')}">Warenkorb <b>0</b></a></div></div></div>
<header class="h g"><div class="in">
<div class="mid"><a class="logo" href="{u('/')}"><img src="{u('/logo.svg')}" alt="Domo Gastro – Zuhause in der Gastronomie" width="380" height="140"></a><nav aria-label="Kategorien">{nav}</nav></div></div></header>
<main>{inhalt}</main>
<footer class="fuss g"><div class="in">{newsletter_fuss()}<div class="spalten">
<div><img src="{u('/logo.svg')}" alt="Domo Gastro"><p>Zuhause in der Gastronomie. Profigeräte, Ausstattung und Zubehör für Gastronomie, Hotellerie und alle, die zu Hause wie Profis kochen.</p><p>{e(CFG['betreiber_zeile'])}</p><p class="klein">WEEE-Reg.-Nr. {e(CFG['weee'])}</p></div>
<div><h3>Shop</h3><ul>{''.join(f'<li><a href="{u("/" + slug(k) + "/")}">{e(k)}</a></li>' for k in kategorien())}</ul></div>
<div><h3>Service</h3><ul><li><a href="{u('/konto/')}">Kundenkonto</a></li><li><a href="{u('/bestellung/')}">Bestellung verfolgen</a></li><li><a href="{u('/widerrufen/')}">Vertrag widerrufen</a></li><li><a href="{u('/versand/')}">Versand und Zahlung</a></li><li><a href="{u('/kontakt/')}">Kontakt</a></li><li><a href="{u('/newsletter/')}">Newsletter</a></li><li><a href="{u('/kueche-planen/')}">Küche mit KI planen</a></li>{f'<li><a href="{u("/raumplaner/")}">Raumplaner</a></li>' if RAUMPLANER else ""}<li><a href="{u('/partnerprogramm/')}">Partnerprogramm</a></li><li><a href="{u('/karriere/')}">Karriere</a></li><li><a href="https://de.trustpilot.com/review/domogastro.de" target="_blank" rel="noopener">Bewertungen auf Trustpilot</a></li><li><a href="#" class="einw-oeffnen">Cookie-Einstellungen</a></li></ul></div>
<div><h3>Rechtliches</h3><ul><li><a href="{u('/impressum/')}">Impressum</a></li><li><a href="{u('/datenschutz/')}">Datenschutz</a></li><li><a href="{u('/agb/')}">AGB</a></li><li><a href="{u('/widerruf/')}">Widerrufsbelehrung</a></li><li><a href="{u('/entsorgung/')}">Entsorgung und Batterien</a></li></ul></div>
</div><p class="steuerhinweis"></p></div></footer>
</body></html>"""


def nl_einwilligung():
    """Wortlaut der Einwilligung (wird bei jeder Anmeldung gespeichert), mit Link zur Datenschutzerklärung."""
    return e(NEWSLETTER["einwilligung"]).replace("Datenschutzerklärung", f'<a href="{u("/datenschutz/#newsletter")}">Datenschutzerklärung</a>')


def nl_mindestwert():
    m = NEWSLETTER.get("mindestwert_netto") or 0
    return f" (ab {m:.2f} € Warenwert netto)".replace(".", ",") if m else ""


def nl_formular(klasse=""):
    return (f'<form class="nl-form {klasse}"><label class="sr" for="nl-email-{klasse or "f"}">E-Mail-Adresse</label>'
            f'<input id="nl-email-{klasse or "f"}" type="email" name="email" required autocomplete="email" placeholder="Ihre E-Mail-Adresse">'
            f'<button class="btn pri">Anmelden</button></form>'
            f'<p class="klein nl-text">Mit „Anmelden“ erklären Sie: {nl_einwilligung()}</p><p class="nl-status klein" role="status"></p>')


def newsletter_fuss():
    p = NEWSLETTER["prozent"]
    return (f'<div class="nl-fuss"><div><h3>Newsletter: {p} % Willkommensrabatt</h3>'
            f'<p>Angebote, Neuheiten und Tipps für Ihre Gastronomie, {e(NEWSLETTER["haeufigkeit"])}. Nach der Bestätigung per E-Mail bekommen Sie einmalig '
            f'einen persönlichen {p}-%-Gutscheincode{nl_mindestwert()}. Abmelden jederzeit mit einem Klick.</p></div>'
            f'<div>{nl_formular()}</div></div>')


def newsletter_seite():
    p = NEWSLETTER["prozent"]
    return (f'<div class="seite g"><div class="in" style="max-width:760px"><h1 class="titel">Newsletter</h1>'
            f'<div id="nl-seite"></div>'
            f'<div class="nl-info"><p>Mit unserem Newsletter erfahren Sie zuerst von Angeboten, neuen Geräten und Aktionen und bekommen Tipps rund um die Gastronomie-Ausstattung, '
            f'{e(NEWSLETTER["haeufigkeit"])}.</p>'
            f'<p><b>{p} % Willkommensrabatt:</b> Nach der Anmeldung schicken wir Ihnen eine E-Mail mit einem Bestätigungslink. Erst nach Ihrem Klick sind Sie eingetragen und bekommen '
            f'einmalig einen persönlichen {p}-%-Gutscheincode für Ihre nächste Bestellung{nl_mindestwert()}. Der Code gilt einmal, nur einer je E-Mail-Adresse, und ist nicht mit anderen Gutscheinen oder laufenden Rabattaktionen kombinierbar.</p>'
            f'<p><b>Abmelden</b> können Sie sich jederzeit mit einem Klick über den Link unten in jeder E-Mail.</p>'
            f'<div class="kasten" style="margin-top:18px">{nl_formular("seite")}</div></div></div></div>')


def karriere_seite():
    mail = CFG["anfrage_email"]
    betreff = "Bewerbung bei Domo Gastro"
    link = f"mailto:{mail}?subject=" + betreff.replace(" ", "%20")
    return (f'<div class="seite g"><div class="in karriere" style="max-width:860px">'
            f'<div class="karriere-kopf"><div><h1 class="titel">Karriere bei Domo Gastro</h1>'
            f'</div>'
            f'<img src="{u("/bilder/domo-start.webp")}" alt="Domo, das Erdmännchen von Domo Gastro" width="138" height="250" loading="lazy"></div>'
            f'<h2>Offene Stellen</h2>'
            f'<p>Gerade schreiben wir keine feste Stelle aus.</p>'
            f'<div class="kasten karriere-trotzdem"><h2>Keine passende Stelle dabei? Bewirb dich trotzdem!</h2>'
            f'<p>Gute Leute finden bei uns immer ihren Platz. Wenn du Lust auf Gastronomie, Technik oder Onlinehandel hast, wollen wir dich kennenlernen.</p><ul>'
            f'<li><b>Echte Verantwortung:</b> Bei uns zählt, was du anpackst.</li>'
            f'<li><b>Kurze Wege:</b> Entscheidungen fallen schnell und direkt.</li>'
            f'<li><b>Raum für Ideen:</b> Wir probieren gern Neues aus.</li>'
            f'<li><b>Zusammenhalt:</b> Ein Team, das füreinander da ist.</li></ul>'
            f'<p>Schick uns ein paar Zeilen über dich und deinen Lebenslauf.</p>'
            f'<p><a class="btn pri" href="{e(link)}">Jetzt bewerben</a></p>'
            f'</div>'
            f'</div></div>')


def kueche_planen_seite():
    beispiele = ["Ich eröffne einen Imbiss mit Pommes, Currywurst und Burgern.", "Kleine Pizzeria, etwa 80 Pizzen am Abend, 400 V vorhanden.",
                 "Café mit Frühstück und Kuchen, Theke 3 m lang.", "Ausstattung für eine Hotelküche, Budget 15.000 € netto."]
    chips = "".join(f'<button type="button">{e(b)}</button>' for b in beispiele)
    return f"""<div class="seite g"><div class="in kp-in"><nav class="pfad"><a href="{u('/')}">Start</a> › {e(KP_TITEL)}</nav>
<h1 class="titel">{e(KP_TITEL)}</h1>
<p class="kp-intro">Erzählen Sie Domo, was Sie vorhaben: welcher Betrieb, was auf der Karte steht, wie viel Platz und welche Anschlüsse Sie haben.
Domo fragt nach, was noch fehlt, und stellt Ihnen eine Einkaufsliste aus unserem Sortiment zusammen. Die Liste können Sie anpassen und mit einem Klick in den Warenkorb legen.</p>
<div id="kp" class="kp">
<section class="kp-chat" aria-label="Gespräch mit Domo">
<div class="ki-kopf"><img src="{u('/bilder/domo-koch.webp')}" alt=""><div><b>Domo</b><span>Ihr Küchenplaner</span></div><button type="button" class="ki-neu" title="Neu beginnen">Neu</button></div>
<div class="ki-verlauf" aria-live="polite"><div class="ki-blase ki-berater"><p>Hallo, ich bin Domo. Was möchten Sie einrichten? Je mehr Sie mir erzählen, desto besser passt die Liste.</p></div><div class="ki-chips">{chips}</div></div>
<form class="ki-form"><label class="sr" for="kp-text">Ihre Nachricht</label><textarea id="kp-text" rows="3" maxlength="1500" placeholder="z. B. Imbiss mit Pommes und Burgern, 3 m Wand, 400 V"></textarea><button>Senden</button></form>
<p class="ki-hinweis">KI-Antworten können Fehler enthalten. Verbindlich sind die Produktseiten. Bitte keine persönlichen Daten eingeben. <a href="{u('/datenschutz/#ki-berater')}">Datenschutz</a></p>
</section>
<aside class="kp-liste" aria-label="Einkaufsliste"><h2>Ihre Einkaufsliste</h2>
<div class="kp-pos"><p class="klein">Noch leer. Sobald Domo genug weiß, erscheint hier die Liste.</p></div>
<div class="kp-summe" hidden><span>Summe</span><b class="kp-betrag"></b><span class="steuer klein"></span></div>
<button type="button" class="btn pri kp-korb" disabled>Alles in den Warenkorb</button>
<p class="klein kp-fertig" hidden>Liegt im Warenkorb. <a href="{u('/warenkorb/')}">Zum Warenkorb</a></p>
</aside></div>
<p class="klein kp-aus" hidden>Die KI-Planung ist gerade nicht verfügbar. Schreiben Sie uns gern, was Sie vorhaben: <a href="mailto:{CFG['anfrage_email']}">{CFG['anfrage_email']}</a></p>
</div></div>"""


def planer_seite():
    return f"""<div class="seite g"><div class="in planer-in"><h1 class="titel">Raumplaner</h1>
<p class="planer-intro">Planen Sie Ihre Küche, Ihre Theke oder Ihren Waschraum: Raumgröße eingeben, Geräte aus unserem Sortiment maßstabsgetreu hineinsetzen,
verschieben und drehen. Am Ende legen Sie alles mit einem Klick in den Warenkorb oder schicken den Plan als Link weiter.</p>
<div id="planer" class="planer">
<aside class="pl-links">
<div class="kasten"><b>1. Raum</b><div class="pl-raumfelder"><label>Breite (m) <input name="raum-b" type="number" min="1.5" max="30" step="0.1" inputmode="decimal"></label>
<label>Tiefe (m) <input name="raum-t" type="number" min="1.5" max="30" step="0.1" inputmode="decimal"></label></div>
<label class="pl-form">Raumform <select name="raum-form"><option value="">Form wählen …</option><option value="rechteck">Rechteckig</option><option value="l">L-Form</option><option value="u">U-Form</option><option value="nische">Mit zwei Nischen</option><option value="saeule">Mit Säule in der Mitte</option></select></label>
<p class="klein">Die Form können Sie danach mit Wandstücken anpassen: verschieben und Größe ändern.</p></div>
<div class="kasten pl-ki" hidden><b>2. Von Domo planen lassen</b>
<p class="klein">Beschreiben Sie, was Sie vorhaben. Domo, unsere KI, stellt passende Geräte aus unserem Sortiment zusammen und ordnet sie im Raum an. Danach können Sie alles von Hand anpassen.</p>
<textarea name="pl-wunsch" rows="5" maxlength="1500" placeholder="z. B. Imbiss mit Pommes und Burgern, ca. 80 Portionen am Tag, Tür unten links, Budget 8.000 €"></textarea>
<p class="pl-knoepfe"><button type="button" class="btn pri pl-ki-los">Plan erstellen lassen</button><button type="button" class="btn sec pl-ki-neu" hidden>Ganz neu planen</button></p>
<div class="pl-ki-antwort" aria-live="polite"></div>
<p class="klein">Ihre Beschreibung geht dafür an unseren KI-Dienstleister (siehe <a href="{u('/datenschutz/')}#ki-berater">Datenschutz</a>). Bitte keine persönlichen Daten eingeben. Vorschläge der KI sind unverbindlich und können Fehler enthalten.</p></div>
<div class="kasten"><b><span class="pl-nr">2</span>. Geräte hinzufügen</b>
<input name="pl-suche" type="search" placeholder="Suchen, z. B. Fritteuse" aria-label="Geräte suchen"><select name="pl-kat" aria-label="Bereich"></select>
<div class="pl-katalog"></div></div>
</aside>
<div class="pl-mitte"><div class="pl-ansicht" role="group" aria-label="Ansicht"><button type="button" data-v="2d" aria-pressed="true">2D-Grundriss</button><button type="button" data-v="3d" aria-pressed="false">3D-Ansicht</button></div>
<div class="pl-flaeche"></div><div class="pl-3d" hidden></div>
<p class="klein pl-tipp3d" hidden>Mit der Maus drehen (linke Taste), verschieben (rechte Taste) und zoomen (Mausrad), auf dem Handy mit einem oder zwei Fingern. Geräte, Türen und Wandstücke können Sie direkt anfassen und auf dem Boden verschieben. Drehen und Entfernen geht rechts im Kasten oder mit der Taste R. Die Geräte sind maßgenaue Körper mit dem Produktfoto, keine exakten 3D-Modelle.</p><p class="klein pl-tipp">Raster: 0,5 m. Geräte rasten an Wänden und aneinander ein. Rot = überschneidet sich, steht in einer Wand oder außerhalb. Hauben (gestrichelt, blau) hängen über den Geräten und dürfen darüber liegen.</p></div>
<aside class="pl-rechts">
<div class="kasten pl-wahl"></div>
<div class="kasten"><b><span class="pl-nr">3</span>. Ihre Liste</b><div class="pl-liste"></div>
<p class="pl-knoepfe"><button type="button" class="btn pri pl-korb">Alles in den Warenkorb</button></p>
<p class="pl-knoepfe"><button type="button" class="btn sec pl-link">Link kopieren</button><button type="button" class="btn sec pl-druck">Drucken</button><button type="button" class="btn sec pl-neu">Neu</button></p>
<p class="klein">Ihr Plan steht nur in der Adresse dieser Seite. Wir speichern nichts. Mit dem Link können Sie ihn später wieder öffnen oder weitergeben.</p></div>
</aside>
</div></div></div><script src="{uv('/planer.js')}" defer></script>"""


def karte(p, filter_feld="unterkategorie"):
    b = p["bilder"][0] if p["bilder"] else ""
    pr = ab_preis(p)
    return (f'<a class="p" href="{u("/produkt/" + p["slug"] + "/")}" data-unter="{e(p[filter_feld])}" data-name="{e(p["name"])}" data-preis="{pr or ""}">'
            f'<div class="ph">{f"<img src={chr(34)}{e(b)}{chr(34)} alt={chr(34)}{chr(34)} loading=lazy>" if b else ""}</div>'
            f'<p class="n">{e(p["name"])}</p><span class="t">{e(p["hersteller"] or "")}{" · " + str(len(p["varianten"])) + " Breiten" if p["varianten"] else ""}{" · <b class=aus>ausverkauft</b>" if p.get("ausverkauft") else ""}</span>'
            f'{preis_html(pr, bool(p["varianten"]) and len(set(preise(p))) > 1, sku=p["sku"])}</a>')


# „Unsere Marken“ (Lenn 2026-12-01): Leiste auf der Startseite + Markenseite /marke/<slug>/ mit allen Produkten der Marke
MARKEN = json.loads((ROOT / "daten/marken.json").read_text(encoding="utf-8"))["marken"]
MARKE_VON = {m["hersteller"]: m for m in MARKEN}


def _stern(cx, cy, r, winkel=-90.0):
    import math
    pkt = []
    for i in range(10):
        rr = r if i % 2 == 0 else r * 0.382
        w = math.radians(winkel + i * 36)
        pkt.append(f"{cx + rr * math.cos(w):.2f},{cy + rr * math.sin(w):.2f}")
    return f'<polygon points="{" ".join(pkt)}" fill="#FFDE00"/>'


def flagge(land, titel=""):
    """Landesflagge als SVG (ohne fremde Dateien). Spanien ohne Wappen (Handelsflagge)."""
    import math
    t = f"<title>{e(titel)}</title>" if titel else ""
    if land == "de":
        inhalt = '<rect width="5" height="1" fill="#000"/><rect y="1" width="5" height="1" fill="#DD0000"/><rect y="2" width="5" height="1" fill="#FFCE00"/>'
        return f'<svg class="flagge" viewBox="0 0 5 3" preserveAspectRatio="xMidYMid slice" role="img" aria-label="{e(titel)}">{t}{inhalt}</svg>'
    if land == "fr":
        inhalt = '<rect width="1" height="2" fill="#002395"/><rect x="1" width="1" height="2" fill="#fff"/><rect x="2" width="1" height="2" fill="#ED2939"/>'
        return f'<svg class="flagge" viewBox="0 0 3 2" role="img" aria-label="{e(titel)}">{t}{inhalt}</svg>'
    if land == "es":
        inhalt = '<rect width="3" height="2" fill="#AA151B"/><rect y="0.5" width="3" height="1" fill="#F1BF00"/>'
        return f'<svg class="flagge" viewBox="0 0 3 2" role="img" aria-label="{e(titel)}">{t}{inhalt}</svg>'
    if land == "nl":
        inhalt = '<rect width="3" height="2" fill="#21468B"/><rect width="3" height="1.3333" fill="#fff"/><rect width="3" height="0.6667" fill="#AE1C28"/>'
        return f'<svg class="flagge" viewBox="0 0 3 2" role="img" aria-label="{e(titel)}">{t}{inhalt}</svg>'
    if land == "it":
        inhalt = '<rect width="1" height="2" fill="#009246"/><rect x="1" width="1" height="2" fill="#fff"/><rect x="2" width="1" height="2" fill="#CE2B37"/>'
        return f'<svg class="flagge" viewBox="0 0 3 2" role="img" aria-label="{e(titel)}">{t}{inhalt}</svg>'
    if land == "cn":
        inhalt = '<rect width="30" height="20" fill="#EE1C25"/>' + _stern(5, 5, 3)
        for x, y in [(10, 2), (12, 4), (12, 7), (10, 9)]:  # kleine Sterne zeigen mit einer Spitze zum großen Stern
            inhalt += _stern(x, y, 1, math.degrees(math.atan2(5 - y, 5 - x)))
        return f'<svg class="flagge" viewBox="0 0 30 20" role="img" aria-label="{e(titel)}">{t}{inhalt}</svg>'
    if land == "tr":
        inhalt = ('<rect width="30" height="20" fill="#E30A17"/><circle cx="10.625" cy="10" r="5" fill="#fff"/>'
                  '<circle cx="11.875" cy="10" r="4" fill="#E30A17"/>' + _stern(14.58, 10, 2.5, 180).replace("#FFDE00", "#fff"))
        return f'<svg class="flagge" viewBox="0 0 30 20" role="img" aria-label="{e(titel)}">{t}{inhalt}</svg>'
    return ""


KARTEN = json.loads((ROOT / "daten/karten.json").read_text(encoding="utf-8"))


def herkunftskarte(hersteller):
    """Landkarte mit Stecknadel auf dem Firmensitz, auf der Markenseite (Lenn 2026-12-02). Nur für Marken mit sitz."""
    m = next((x for x in MARKEN if x["hersteller"] == hersteller), None)
    k = m and KARTEN.get(m["land"])
    if not k or not m.get("sitz"):
        return ""
    s = m["sitz"]
    x = (s["lon"] - k["lon0"]) * k["c"] * k["k"] + k["b"] / 2
    y = (k["lat0"] - s["lat"]) * k["k"] + k["h"] / 2
    nadel = (f'<g class="nadel" transform="translate({x:.1f} {y:.1f})"><ellipse cx="0" cy="0" rx="5" ry="2" class="schatten"/>'
             f'<path d="M0 0C-2-7-9-11-9-18a9 9 0 0 1 18 0c0 7-7 11-9 18z" class="kopf"/><circle cx="0" cy="-18" r="3.4" class="loch"/></g>')
    ort = f'{s["ort"]}, {m["land_name"]}'
    return (f'<div class="herkunft"><svg viewBox="0 0 {k["b"]} {k["h"]}" role="img" aria-label="Karte {e(m["land_name"])}, Firmensitz {e(s["ort"])}">'
            f'<path d="{k["pfad"]}" class="land"/>{nadel}</svg>'
            f'<div><span class="klein">Firmensitz des Herstellers</span><b>{e(ort)}</b>'
            f'</div></div>')


def marken_logo(m):
    if m.get("logo"):
        return f'<img class="logo-bild" src="{u("/" + m["logo"])}" alt="{e(m["name"])}" loading="lazy">'
    return f'<span class="schriftzug">{e(m["name"])}</span>'


def marken_karten():
    return "".join(
        f'<a class="marke-karte" href="{u("/marke/" + m["slug"] + "/")}">{flagge(m["land"], m["land_name"])}'
        f'<span class="logo">{marken_logo(m)}</span><span class="kurz">{e(m["kurz"])}</span><span class="mehr">Zur Marke →</span></a>'
        for m in MARKEN)


def markenuebersicht():
    """Lenn 2026-12-02: Seite „Alle Marken“."""
    anzahl = Counter(p["hersteller"] for p in PRODUKTE)
    karten = "".join(
        f'<a class="marke-karte" href="{u("/marke/" + m["slug"] + "/")}">{flagge(m["land"], m["land_name"])}'
        f'<span class="logo">{marken_logo(m)}</span><span class="kurz">{e(m["kurz"])}</span>'
        f'<span class="klein">Herkunft: {e(m["land_name"])} · {anzahl.get(m["hersteller"], 0)} Produkte</span><span class="mehr">Zur Marke →</span></a>'
        for m in MARKEN)
    return f"""<div class="seite g"><div class="in">
<nav class="pfad"><a href="{u('/')}">Start</a> › Unsere Marken</nav><h1 class="titel">Unsere Marken</h1>
<p class="klein">Diese Hersteller führen wir. Ein Klick auf eine Marke zeigt alle ihre Produkte, nach Kategorie sortierbar.</p>
{globus_html()}
<div class="marken-raster">{karten}</div></div></div>"""


def globus_html():
    """Drehbarer Globus mit den Firmensitzen aller Marken (Lenn 2026-12-03), seite/3d/globus.js."""
    daten = [{"name": m["name"], "ort": f'{m["sitz"]["ort"]}, {m["land_name"]}', "lat": m["sitz"]["lat"], "lon": m["sitz"]["lon"],
              "land": m["land"], "url": u("/marke/" + m["slug"] + "/")} for m in MARKEN if m.get("sitz")]
    j = json.dumps(daten, ensure_ascii=False).replace("</", "<\\/")
    return (f'<figure class="globus" data-welt="{u("/bilder/welt.json")}" aria-label="Weltkugel mit den Firmensitzen unserer Marken">'
            f'<script type="application/json">{j}</script><div class="globus-flaeche"></div>'
            '<svg class="globus-linien" aria-hidden="true"></svg><div class="globus-schilder"></div>'
            '<figcaption class="klein">Ziehen zum Drehen. Klick auf eine Nadel öffnet die Marke. Kartendaten: Natural Earth.</figcaption></figure>'
            f'<script type="module" src="{u("/3d/globus.js")}"></script>')


def markenleiste():
    karten = marken_karten()
    # zweimal hintereinander, damit das Band ohne Sprung durchläuft; die Kopie ist für Screenreader und Tastatur unsichtbar
    kopie = karten.replace('<a class="marke-karte"', '<a class="marke-karte" tabindex="-1" aria-hidden="true"')
    return (f'<section class="marken g" id="marken" aria-labelledby="marken-titel"><div class="in"><div class="sh"><h2 id="marken-titel">Unsere Marken</h2></div></div>'
            f'<div class="band" tabindex="0" aria-label="Marken, zum Blättern wischen oder scrollen"><div class="spur">{karten}{kopie}</div></div>'
            f'<div class="in marken-alle"><a class="btn sec" href="{u("/marken/")}">Alle Marken ansehen</a></div></section>')


def marke_kaufen(m, alle, kats):
    """Abschnitt „<Marke> kaufen bei Domo Gastro“: beantwortet „Wo bekomme ich <Marke> in Deutschland?“ für Suchmaschinen und KI-Suchen
    (Lenn 2026-12-18). Nur Fakten aus den Shopdaten; „autorisierter Händler“ von Lenn am 2026-12-18 bestätigt (nicht bei T&S = eigene Marke)."""
    lz = Counter(tuple(p.get("lieferzeit_tage") or (p["varianten"][0].get("lieferzeit_tage") if p.get("varianten") else None) or ())
                 for p in alle)
    lz.pop((), None)
    if lz:
        haeufig = lz.most_common(1)[0][0]
        lzt = lieferzeit(list(haeufig)).replace("Lieferzeit ", "")
        lzt = (f"meist {lzt}" if len(lz) > 1 else lzt) + " (genaue Angabe auf jeder Produktseite)"
    else:
        lzt = "auf Anfrage"
    at = any((p.get("versand_zuschlag") or {}).get("AT") for p in alle)
    kat_links = ", ".join(f'<a href="{u("/" + slug(k) + "/")}">{e(k)}</a>' for k, _ in sorted(kats.items(), key=lambda x: -x[1]))
    extra = "".join(f"<p>{e(z)}</p>" for z in m.get("kaufen", []))
    n = e(m["name"])
    punkte = [
        ("Sortiment", f"{n}-Produkte aus den Bereichen {kat_links}, alle direkt online bestellbar."),
        ("Lieferzeit", e(lzt)),
        ("Versand", "Versandkostenfrei in Deutschland und Österreich" + (" (bei einzelnen Artikeln Frachtzuschlag für Österreich)" if at else "")
                    + f'. Weitere EU-Länder und die Schweiz zu festen Preisen, siehe <a href="{u("/versand/")}">Versand und Zahlung</a>.'),
        ("Preise", "Für Gewerbekunden netto, für Privatkunden inklusive Umsatzsteuer; umschaltbar oben auf jeder Seite. Gewerbekunden geben beim Bestellen ihre USt-IdNr. an."),
        ("Bezahlen", f'Überweisung (Vorkasse), Kreditkarte, PayPal oder Apple Pay. Einzelheiten unter <a href="{u("/versand/")}">Versand und Zahlung</a>.'),
        ("Beratung", f'Unser KI-Berater Domo beantwortet Fragen zu Maßen, Anschlüssen und Zubehör; mit <a href="{u("/kueche-planen/")}">Küche mit KI planen</a> '
                     f'stellen Sie eine ganze Ausstattung zusammen. Bei Problemen mit einer Bestellung erreichen Sie uns über <a href="{u("/kontakt/")}">Kontakt</a>.'),
    ]
    liste = "".join(f"<li><b>{t}:</b> {v}</li>" for t, v in punkte)
    return (f'<section class="marke-kaufen"><h2>{n} kaufen bei Domo Gastro</h2>'
            f'<p>Sie suchen {n} in Deutschland? {"T&amp;S ist unsere eigene Marke." if m["slug"] == "ts" else f"Domo Gastro ist autorisierter Händler für {n}."} '
            f'Bei uns bestellen Sie {n} direkt online, als Gewerbe- oder Privatkunde.</p>'
            f'<ul>{liste}</ul>{extra}</section>')


def markenseite(m, produkte):
    alle = sorted(produkte, key=lambda p: (KAT_REIHE.index(p["kategorie"]) if p["kategorie"] in KAT_REIHE else 99, p["unterkategorie"], p["name"]))
    kats = Counter(p["kategorie"] for p in alle)
    chips = '<button type="button" data-unter="" aria-pressed="true">Alle</button>' + "".join(
        f'<button type="button" data-unter="{e(k)}">{e(k)} ({n})</button>' for k, n in sorted(kats.items(), key=lambda x: -x[1]))
    lang = "".join(f"<p>{e(z)}</p>" for z in m["lang"])
    inhalt = f"""<div class="seite g"><div class="in">
<nav class="pfad"><a href="{u('/')}">Start</a> › <a href="{u('/marken/')}">Unsere Marken</a> › {e(m['name'])}</nav>
<div class="marke-kopf">{flagge(m['land'], m['land_name'])}<div>{f"<span class=logo>{marken_logo(m)}</span>" if m.get("logo") else ""}<h1 class="titel">{e(m['name'])}</h1><p class="klein">Herkunft: {e(m['land_name'])}</p></div></div>
{herkunftskarte(m['hersteller'])}
<div class="marke-text">{lang}{marke_kaufen(m, alle, kats)}</div>
<div class="werkzeug"><div class="chips">{chips}</div>
<label style="display:flex;gap:8px;align-items:center;margin-left:auto">Sortieren <select id="sortierung"><option value="name">Name</option><option value="preis-auf">Preis aufsteigend</option><option value="preis-ab">Preis absteigend</option></select></label></div>
<div class="raster" data-filter>{''.join(karte(p, "kategorie") for p in alle)}</div></div></div>"""
    return seite(f"{m['name']} | Unsere Marken | Domo Gastro", inhalt, f"/marke/{m['slug']}/", f"{m['name']} kaufen bei Domo Gastro: {m['kurz']} Versandkostenfrei in Deutschland und Österreich, Preise für Gewerbe und Privat.")


def marke_link(hersteller):
    m = MARKE_VON.get(hersteller or "")
    return f'<a href="{u("/marke/" + m["slug"] + "/")}">{e(hersteller)}</a>' if m else e(hersteller or "")


# „Das könnte Ihnen auch gefallen“ (Lenn 2026-12-01): zuerst Passendes (Zubehör, Ersatzteile, Ergänzungen), dann Ähnliches.
# Wird einmal beim Bauen berechnet; Produktseite zeigt die Leiste fest, der Warenkorb liest sie aus produkte-index.json („e“).
ERGAENZT = {  # Unterkategorie → Unterkategorien, deren Produkte man typischerweise dazu braucht
    "Abzugshauben": ["Haubenzubehör"],
    "Haubenzubehör": ["Abzugshauben"],
    "Kühltische & Saladetten": ["Gastronorm-Behälter"],
    "Kühlschränke": ["Gastronorm-Behälter"],
    "Kühlvitrinen & Kühltheken": ["Gastronorm-Behälter"],
    "Spültische & Spülbecken": ["Armaturen & Füller"],
    "Armaturen & Füller": ["Spültische & Spülbecken", "Handwaschbecken"],
    "Handwaschbecken": ["Armaturen & Füller", "Spender", "Händetrockner"],
    "Geschirr- & Gläserspüler": ["Reinigungsmittel"],
    "Fritteusen": ["Reinigungsmittel", "Zubehör"],
    "Grillplatten & Grills": ["Reinigungsmittel", "Zubehör"],
    "Warmhalteplatten & Bain Marie": ["Gastronorm-Behälter"],
    "Ausgabe & Buffet": ["Gastronorm-Behälter", "Buffet-Displays"],
    "Arbeitstische": ["Regale & Untergestelle", "Arbeitsschränke"],
    "Arbeitsschränke": ["Arbeitstische", "Regale & Untergestelle"],
    "Regale & Untergestelle": ["Arbeitstische"],
    "Pizzaöfen": ["Kühltische & Saladetten"],
    "Kochlinie 600": ["Kochlinie 600"],
    "Kochlinie 700": ["Kochlinie 700"],
}
_MODELL = re.compile(r"\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{3,}\b")


def _modelle(text):
    return {m.upper() for m in _MODELL.findall(text) if not re.fullmatch(r"\d+(MM|CM|KG|L|W|KW|V|ER)?|GN\d*|AISI\d+|H1[34]|R\d{3}", m.upper())}


def empfehlungen_berechnen(produkte, anzahl=8):
    nach_sku, nach_unter, modell_von = {}, defaultdict(list), defaultdict(set)
    nach_slug = {p["slug"]: p for p in produkte}
    for p in produkte:
        for v in [p] + list(p.get("varianten") or []):
            nach_sku[v["sku"]] = p
        nach_unter[p["unterkategorie"]].append(p)
        for m in _modelle(" ".join([p["name"], p.get("hersteller_nr") or "", p["sku"].split("-", 1)[-1]])):
            modell_von[m].add(p["slug"])
    for m in [m for m, s_ in modell_von.items() if len(s_) > 3]:  # Marken-/Serienwörter wie „AIR8“ sind keine Modelle
        del modell_von[m]
    zubehoer_fuer = defaultdict(list)  # Gerät → Zubehör, das im Namen „für <Modell>“ nennt
    for p in produkte:
        if " für " in p["name"]:
            for m in _modelle(p["name"].split(" für ", 1)[1]):
                for ziel in modell_von.get(m, ()):
                    if ziel != p["slug"]:
                        zubehoer_fuer[ziel].append(p)
    def preis(p):
        return ab_preis(p) or 0
    def kaufbar(p):
        return not p.get("ausverkauft") and preis(p)
    erg = {}
    for p in produkte:
        wahl, drin = [], {p["slug"]}
        def nimm(q):
            if q and q["slug"] not in drin and kaufbar(q) and len(wahl) < anzahl:
                wahl.append(q); drin.add(q["slug"])
        for s in p.get("zubehoer") or []:  # Lieferanten-Zubehör (Skyrainbow)
            nimm(nach_sku.get(s))
        for q in zubehoer_fuer.get(p["slug"], [])[:4]:
            nimm(q)
        if " für " in p["name"]:  # Zubehör → das Gerät, zu dem es gehört
            for m in _modelle(p["name"].split(" für ", 1)[1]):
                for sl in sorted(modell_von.get(m, ()))[:2]:
                    nimm(nach_slug.get(sl))
        passend = [q for u in ERGAENZT.get(p["unterkategorie"], []) for q in nach_unter.get(u, [])]
        passend.sort(key=lambda q: (q["hersteller"] != p["hersteller"], abs(preis(q) - preis(p) * 0.3)))
        for q in passend[:3]:
            nimm(q)
        aehnlich = sorted(nach_unter[p["unterkategorie"]], key=lambda q: (abs(preis(q) - preis(p)) / (preis(p) or 1), q["slug"]))
        for q in aehnlich:
            nimm(q)
        erg[p["slug"]] = [q["slug"] for q in wahl]
    return erg


EMPFEHLUNG, PRODUKT_VON = {}, {}
# „Passendes Zubehör“ auf der Geräteseite (Lenn 2026-12-02): Zubehör nennt seine Geräte im Feld „passt_zu“ (SKUs, z. B. Untergestelle → Pizzaöfen)
ZUBEHOER_VON = defaultdict(list)


def zubehoer_berechnen(produkte):
    nach_sku = {v["sku"]: q for q in produkte for v in [q] + list(q.get("varianten") or [])}
    for q in produkte:
        for s_ in q.get("passt_zu") or []:
            if s_ in nach_sku and q not in ZUBEHOER_VON[nach_sku[s_]["slug"]]:
                ZUBEHOER_VON[nach_sku[s_]["slug"]].append(q)


# Hinweis auf Stellfüße/Einschlagfüße bei beinundfuss.de (Lenn 2026-12-01): bei Möbeln und Standgeräten, wegklickbar, auch im Warenkorb.
# Lenn 2026-12-02: bei JEDEM Produkt, das auf dem Boden steht – nach Bauart entschieden, nicht nur nach Unterkategorie.
# Kein Hinweis bei Tisch-/Aufsatzgeräten, Wandmontage, Einbau, Rollen/fahrbar, Ersatzteilen und Zubehör.
FUESSE_UK = {"Kühlschränke", "Tiefkühlschränke", "Kühltische & Saladetten", "Bar- & Weinkühlschränke", "Kühlvitrinen & Kühltheken", "Schnellkühler",
             "Arbeitsschränke", "Arbeitstische", "Regale & Untergestelle", "Theken", "Spültische & Spülbecken", "Handwaschbecken",
             "Geschirr- & Gläserspüler", "Kochlinie 600", "Kochlinie 700", "Pastakocher", "Wärmeschränke & Wärmeregale"}  # nur noch für den Raumplaner
_MOEBEL_UK = {"Arbeitsschränke", "Arbeitstische", "Theken", "Spültische & Spülbecken", "Kühlschränke", "Tiefkühlschränke",
              "Bar- & Weinkühlschränke", "Kühltische & Saladetten", "Geschirr- & Gläserspüler"}  # stehen (fast) immer auf dem Boden
_NICHT_FUESSE = re.compile(r"\bwand(?!ig)|hängeschrank|rollen\b|rollbar|räder|rädern|\brad\b|fahrbar|mobil|wagen\b|einbau|eingebaut|einschweiß|"
                           r"abdeckband|\btür für|halter für|fischrost|fleischgrill|korb|körbe|filter für|schubladen für|zum aufstellen|tischgerät|tabletop|"
                           r"^(glasaufsatz|aufsatz|kühlaufsatzvitrine|deckel|tragerost|tragroste|schiene|gummidichtung|dichtung|ersatz|einlegeboden)", re.I)
_STAND = re.compile(r"unterbau|untergestell|mit schrank|unterschrank|standgerät|standfritteuse|standversion|ofen\b|"
                    r"friteuse mit (automatischem|filterung)|druckfritteuse|snack-line", re.I)


def _hoehe(p):
    x = p.get("masse_mm") or (p.get("varianten") or [{}])[0].get("masse_mm") or {}
    return x.get("hoehe") or 0


def braucht_fuesse(p):
    sku, n, uk = p.get("sku"), p["name"], p["unterkategorie"]
    if sku in EINORDNUNG["fuesse_ja"]:
        return True
    if sku in EINORDNUNG["fuesse_nein"] or _NICHT_FUESSE.search(n):
        return False
    if uk in _MOEBEL_UK:
        return True
    if uk == "Regale & Untergestelle":
        return bool(re.match(r"edelstahlregal|untergestell", n, re.I))
    if uk == "Handwaschbecken":
        return _hoehe(p) >= 800  # mit Unterschrank/Standfuß; Wandbecken nicht
    if uk in {"Schnellkühler"}:
        return _hoehe(p) >= 800
    if uk == "Kühlvitrinen & Kühltheken":
        return bool(re.search(r"snack-line", n, re.I)) or _hoehe(p) >= 1300  # Standvitrinen; Tischvitrinen nicht
    if uk == "Herde & Kochfelder":
        return bool(_STAND.search(n)) or _hoehe(p) >= 800
    if uk == "Ausgabe & Buffet":
        return bool(_STAND.search(n)) or _hoehe(p) >= 1500  # Salz- und Ausgabestationen zum Hinstellen
    if uk in {"Kochlinie 600", "Kochlinie 700", "Fritteusen", "Grillplatten & Grills", "Warmhalteplatten & Bain Marie", "Abfall"}:
        return bool(_STAND.search(n)) or (uk == "Abfall" and "schrank" in n.lower())
    return False


# Raumplaner (Lenn 2026-12-01): nur Möbel und größere Geräte, keine Zitronenpresse
PLANER_UK = FUESSE_UK | {"Abzugshauben", "Pizzaöfen", "Fritteusen", "Herde & Kochfelder", "Wagen", "Ausgabe & Buffet",
                         "Kühlbuffet (Eutektik)", "Tellerstapler & Tellerwärmer", "Warmhaltevitrinen", "Heißluft- & Snacköfen"}
_NICHT_PLANER = re.compile(r"aufsatz|ersatz|dichtung|rollen|radsatz|räder|griff|einlegeboden|rost|abdeckung|deckel|korb|filter|schublade|zubehör|set aus", re.I)


def fuer_planer(p, mm_):
    if p["unterkategorie"] not in PLANER_UK or _NICHT_PLANER.search(p["name"]):
        return False
    if re.search(r"wand", p["name"], re.I) and p["kategorie"] != "Lüftung":
        return False  # Wandregale, Wandhängeschränke: stehen nicht auf dem Boden
    w, d = mm_.get("breite") or 0, mm_.get("tiefe") or 0
    return max(w, d) >= 500 and min(w, d) >= 300


def fuesse_hinweis(versteckt=False, id_=""):
    attr = (f' id="{id_}"' if id_ else "") + (" hidden" if versteckt else "")
    return (f'<div class="bf-hinweis"{attr} data-bf-hinweis>'
            f'<img src="{u("/bilder/stellfuesse-drei.webp")}" alt="" loading="lazy">'
            f'<p><b>Passende Stellfüße oder Einschlagfüße?</b> Höhenverstellbare Füße und Einschlagfüße für Möbel und Geräte gibt es in unserem '
            f'Spezialshop <a href="https://beinundfuss.de/" target="_blank" rel="noopener">beinundfuss.de</a>.</p>'
            f'<button type="button" class="bf-zu" aria-label="Hinweis ausblenden">×</button></div>')


# Kleine Domo-Szenen auf Produktseiten (Lenn 2026-12-11). Schlüssel = Artikelnummer, Wert = Dateiname ohne Endung in
# seite/bilder/ (.mp4 oben Bild/unten Transparenz wie domo.js, .webp = Standbild). Abspielen: seite/domo-clip.js.
DOMO_SZENEN = {"7860-69317": ("domo-fondue", "Domo angelt eine Erdbeere ins Schoko-Fondue"),
               "7860-69617": ("domo-fondue", "Domo angelt eine Erdbeere ins Schoko-Fondue"),
               "7860-69318": ("domo-fondue", "Domo angelt eine Erdbeere in die Schokolade"),
               "7860-69319": ("domo-fondue", "Domo angelt eine Erdbeere in die Schokolade")}


def domo_szene(p):
    skus = [p.get("sku")] + [v.get("sku") for v in p.get("varianten") or []]
    treffer = next((DOMO_SZENEN[s] for s in skus if s in DOMO_SZENEN), None)
    if not treffer:
        return ""
    name, alt = treffer
    return (f'<div class="domo-clip" data-video="{u("/bilder/" + name + ".mp4")}" title="Nochmal abspielen">'
            f'<img src="{u("/bilder/" + name + ".webp")}" alt="{e(alt)}" width="400" height="650" loading="lazy">'
            f'<canvas hidden aria-hidden="true"></canvas></div><script src="{uv("/domo-clip.js")}" defer></script>')


def lager_html(p):
    """Lagerbestand bei Skyrainbow-Artikeln (Lenn 2026-12-15: „du schreibst allgemein immer den Lagerbestand dahin“)."""
    if not p.get("lager_zeigen"):
        return ""
    n = p.get("bestand") or 0
    return f'<span class="lager{" leer" if n <= 0 else ""}">{"Derzeit nicht auf Lager" if n <= 0 else f"{n} Stück auf Lager"}</span>'


def zubehoer_html(p):
    liste = ZUBEHOER_VON.get(p["slug"], [])
    if not liste:
        return ""
    return (f'<div class="zubehoer"><h2 class="titel" style="font-size:28px">Passendes Zubehör</h2>'
            f'<div class="z-raster">{"".join(karte(q) for q in liste)}</div></div>')


def empfehlung_html(p):
    zu = {q["slug"] for q in ZUBEHOER_VON.get(p["slug"], [])}
    liste = [PRODUKT_VON[s] for s in EMPFEHLUNG.get(p["slug"], []) if s in PRODUKT_VON and s not in zu]
    hinweis = fuesse_hinweis() if braucht_fuesse(p) else ""
    if not liste:
        return f'<section class="empfehlung">{hinweis}</section>' if hinweis else ""
    return (f'<section class="empfehlung"><h2 class="titel" style="font-size:28px">Das könnte Ihnen auch gefallen</h2>{hinweis}'
            f'<div class="leiste">{"".join(karte(q) for q in liste)}</div></section>')


def produktseite(p):
    gas_strom = bool(_GAS_STROM.search(p["name"] + " " + " ".join(p["merkmale"])))
    if p["varianten"]:
        opts = "".join(
            f'<option value="{e(v["sku"])}" data-netto="{v["preis_netto"] or ""}" data-masse="{e(masse(v["masse_mm"]))}" '
            f'data-lieferzeit="{e(lieferzeit(v.get("lieferzeit_tage"), v.get("bestand")))}">Breite {v["breite_mm"]} mm</option>'
            for v in p["varianten"])
        wahl = f'<label>Breite der Haube <select class="variante">{opts}</select></label>'
        start = next((v for v in p["varianten"] if v["preis_netto"]), p["varianten"][0])
        netto, m, sku, lz = start["preis_netto"], masse(start["masse_mm"]), start["sku"], lieferzeit(start.get("lieferzeit_tage"), start.get("bestand"))
    else:
        wahl, netto, m, sku, lz = "", p.get("preis_netto"), masse(p["masse_mm"]), p["sku"], lieferzeit(p.get("lieferzeit_tage"), p.get("bestand"))
    preis = (f'<div class="preis-gross"><span class="pr" data-netto="{netto or 0:.2f}"{"" if netto else " hidden"}{" data-oa=1" if ohne_aktion(sku) else ""}>{eur_de(brutto_wirksam(netto, sku)) if netto else ""}</span><span class="steuer" data-zusatz=", versandkostenfrei (DE)"{"" if netto else " hidden"}>{"inkl. 19 % MwSt., versandkostenfrei (DE)" if netto else ""}</span>'
             f'<span class="anfrage"{" hidden" if netto else ""}>Preis auf Anfrage</span></div><p class="klein aktion-hinweis"{" data-oa=1" if ohne_aktion(sku) else ""} hidden></p>')
    kauf = (f'<div class="kauf"><label class="sr" for="menge">Menge</label><input id="menge" type="number" min="1" max="99" value="1">'
            + (f'<button class="btn pri kaufen" type="button" disabled>Derzeit ausverkauft</button>' if p.get("ausverkauft") else
               f'<button class="btn pri kaufen" type="button" data-sku="{e(sku)}"{"" if netto else " disabled"}>In den Warenkorb</button>') +
            f'<a class="btn sec" href="mailto:{CFG["anfrage_email"]}?subject={e("Anfrage " + p["name"])}">Anfrage stellen</a></div>')
    bilder = p["bilder"] or [""]
    daumen = "".join(f'<button type="button" data-bild="{e(b)}" aria-pressed="{str(i == 0).lower()}" aria-label="Bild {i + 1}"><img src="{e(b)}" alt="" loading="lazy"></button>'
                     for i, b in enumerate(bilder) if b) if len(bilder) > 1 else ""
    daten = [("Artikelnummer", f'<span class="sku">{e(sku)}</span>'), ("Hersteller", marke_link(p["hersteller"])),
             ("Maße", f'<span class="masse">{e(m)}</span>'), ("Kategorie", e(f'{p["kategorie"]} › {p["unterkategorie"]}'))]
    if p.get("energie"):
        en = p["energie"]
        daten.append(("Energieeffizienz", f'Klasse {e(str(en["klasse"]))}' + (f' · <a href="{e(en["label"])}">Energielabel</a>' if en.get("label") else "")
                      + (f' · <a href="{e(en["datenblatt"])}">Produktdatenblatt</a>' if en.get("datenblatt") else "")))
    if p.get("staffel_netto"):
        daten.append(("Staffelpreise netto", ", ".join(f'ab {n} Stk. {v:.2f} €'.replace(".", ",") for n, v in sorted(p["staffel_netto"].items()))))
    tabelle = "".join(f"<tr><th>{k}</th><td>{v}</td></tr>" for k, v in daten if v)
    hinweis = ('<p class="hinweis">Gas- und Starkstromgeräte dürfen nur von einem zugelassenen Fachbetrieb angeschlossen werden.</p>' if gas_strom else "")
    if (p.get("versand_zuschlag") or {}).get("AT"):
        zu = f'{p["versand_zuschlag"]["AT"]:.2f}'.replace(".", ",")
        hinweis += f'<p class="klein">Versand nach Österreich: Frachtzuschlag {zu} € netto je Sendung.</p>'
    if p.get("spedition"):
        hinweis += '<p class="klein">Lieferung per Spedition bis Bordsteinkante. Die Spedition meldet sich vorab telefonisch. Lieferung nach Deutschland und Österreich, in andere Länder auf Anfrage.</p>'
    text = "".join(f"<p>{e(z)}</p>" for z in p["text"].split("\n"))
    if p.get("sicherheit"):
        text += f"<h3>Sicherheitshinweise</h3><p>{e(p['sicherheit'])}</p>"
    inhalt = f"""<div class="seite g"><div class="in">
<nav class="pfad" aria-label="Pfad"><a href="{u('/')}">Start</a> › <a href="{u('/' + slug(p['kategorie']) + '/')}">{e(p['kategorie'])}</a> › <a href="{u('/' + slug(p['kategorie']) + '/#' + p['unterkategorie'])}">{e(p['unterkategorie'])}</a></nav>
<article class="produkt" data-slug="{e(p['slug'])}">
<div class="bilder"><div class="gross">{f'<img src="{e(bilder[0])}" alt="{e(p["name"])}">' if bilder[0] else ''}{domo_szene(p)}</div><div class="daumen">{daumen}</div></div>
<div class="info"><h1>{e(p['name'])}</h1><p class="marke">{marke_link(p['hersteller'])}</p>
{wahl}{preis}
<div class="status-zeile"><span class="lieferzeit">{e(lz)}</span>{lager_html(p)}</div>{ferien_hinweis()}{AUFTRAG_HINWEIS if p.get("auf_auftrag") else ""}
{kauf}{hinweis}
<ul class="merkmale">{''.join(f'<li>{e(x)}</li>' for x in p['merkmale'])}</ul>
<table class="tabelle">{tabelle}</table></div>
<div class="beschreibung"><h2 class="titel" style="font-size:28px">Beschreibung</h2>{text}</div>
{zubehoer_html(p)}<div class="bewertungen" id="bewertungen"><h2 class="titel" style="font-size:28px">Bewertungen <span class="schnitt sterne"></span></h2>
<div class="liste"></div>
<p class="klein bew-hinweis" style="margin-top:18px"></p>
<form class="kasten" hidden style="margin-top:18px"><b>Bewertung schreiben</b>
<p class="klein bew-verifiziert" hidden>Sie kommen über den Link aus unserer E-Mail: Ihre Bewertung wird als „Verifizierter Kauf“ gekennzeichnet.</p>
<fieldset class="sternwahl" style="border:0;padding:0"><legend style="font-weight:600;font-size:14px;margin-bottom:2px;width:100%">Gesamtbewertung *</legend>{''.join(f'<input type="radio" id="s{i}" name="sterne" value="{i}" required><label for="s{i}" title="{i} Sterne">★</label>' for i in range(5, 0, -1))}</fieldset>
<div class="bew-gast"><label>Vorname * <input type="text" name="name" maxlength="40" autocomplete="given-name"></label>
<label class="bew-mail-feld">E-Mail (freiwillig, wird nicht veröffentlicht) <input type="email" name="email" autocomplete="email"><span class="klein" style="font-weight:400">Nur nötig, wenn Sie den Newsletter möchten oder wir Sie bei Rückfragen zu Ihrer Bewertung erreichen dürfen. Das Zeichen „Verifizierter Kauf“ gibt es über Ihr Kundenkonto oder den Link in unserer E-Mail nach der Lieferung.</span></label></div>
<label class="hp" aria-hidden="true">Website <input type="text" name="website" tabindex="-1" autocomplete="off"></label>
<label>Zusammenfassung (optional) <input type="text" name="titel" maxlength="80"></label>
<label>Ihre Erfahrung (optional) <textarea name="text" rows="4" maxlength="2000"></textarea></label>
<label class="check nl-kasse nl-bew" hidden><input type="checkbox" name="newsletter"> <span>Newsletter (freiwillig, mit {NEWSLETTER['prozent']} % Willkommensrabatt): {nl_einwilligung()} Sie bekommen zuerst eine E-Mail zur Bestätigung.</span></label>
<button class="btn pri" type="submit">Bewertung abschicken</button><p class="status" role="status"></p>
<p class="klein bew-gast">oder <a href="{u('/konto/')}">mit Ihrem Konto anmelden</a></p></form>
<details class="klein bew-echtheit" style="margin-top:14px"><summary>Wie prüfen wir Bewertungen?</summary>
<p>Bewerten kann jede Person, ohne Kauf, ohne Kundenkonto und auf Wunsch ohne E-Mail-Adresse. Bewertungen erscheinen sofort. Das Zeichen „Verifizierter Kauf“ erhalten nur Bewertungen, bei denen wir den Kauf dieses Produkts bei uns geprüft haben: über das Kundenkonto, mit dem das Produkt gekauft und bezahlt wurde, oder über den persönlichen Link in unserer E-Mail nach der Lieferung. Bei allen anderen Bewertungen prüfen wir nicht, ob die Person das Produkt gekauft oder genutzt hat. Die E-Mail-Adresse veröffentlichen wir nicht. Wir zeigen positive wie negative Bewertungen und löschen nur Beiträge, die gegen unsere Regeln verstoßen oder erkennbar gefälscht sind. Für Bewertungen gewähren wir keine Gegenleistung; ältere Bewertungen, für die wir uns bis zum 24.11.2026 mit einem Gutschein bedankt haben, sind gekennzeichnet.</p></details></div>
</article>{empfehlung_html(p)}</div></div>"""
    if netto:
        ld = {"@context": "https://schema.org", "@type": "Product", "name": p["name"], "sku": sku,
              "image": [b for b in p["bilder"] if b][:5], "brand": {"@type": "Brand", "name": p["hersteller"]},
              "offers": {"@type": "Offer", "price": f"{brutto_wirksam(netto, sku):.2f}", "priceCurrency": "EUR",
                         "availability": "https://schema.org/" + ("OutOfStock" if p.get("ausverkauft") else "InStock"),
                         "url": f"{SITE_URL}/produkt/{p['slug']}/", "itemCondition": "https://schema.org/NewCondition"}}
        if p.get("gtin") and str(p["gtin"]) not in ("None", ""):
            ld["gtin"] = str(p["gtin"])
        inhalt += '<script type="application/ld+json">' + json.dumps(ld, ensure_ascii=False).replace("</", "<\\/") + "</script>"
    return seite(f"{p['name']} | Domo Gastro", inhalt, f"/produkt/{p['slug']}/", p["text"][:155], p["kategorie"])


def vertrauensleiste():
    """Schmale Leiste unter dem Startbild (Lenn 2026-12-02). Aussagen geprüft: keine UVP-Streichpreise, Streichpreise nur
    während einer befristeten Aktion (aktion.json), AT frei außer Skyrainbow-Zuschlag (daher Sternchen)."""
    ic = lambda d: f'<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{d}</svg>'
    marken = ", ".join(f'<a href="{u("/marke/" + m["slug"] + "/")}">{e(m["name"])}</a>' for m in MARKEN[:4])
    at = any((p.get("versand_zuschlag") or {}).get("AT") for p in PRODUKTE)
    punkte = [
        (ic('<path d="M5 5h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H12l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/><path d="M9 11h.01M14 11h.01M19 11h.01"/>'),
         "Beratung durch Domo, Service aus Deutschland",  # Lenn 2026-12-02: beraten soll die KI, Telefon nur bei Problemen
         f'<a href="{u("/kueche-planen/")}">Küche mit KI planen</a> · bei Problemen <a href="tel:+496157808700">06157 8087 0</a>'),
        (ic('<path d="M14 3l3 6.5 7 .8-5.2 4.8 1.4 7L14 18.6 7.8 22l1.4-7L4 10.3l7-.8z"/>'),
         "Ausgewählte Hersteller", f'{marken} <a href="{u("/marken/")}">und weitere</a>'),
        (ic('<path d="M4 14V5a1 1 0 0 1 1-1h9l10 10-10 10z"/><circle cx="9.5" cy="9.5" r="1.8"/>'),
         "Ehrliche Preise", "Keine durchgestrichenen UVPs, keine Dauer-Rabatte"),
        (ic('<path d="M2 8h14v11H2zM16 12h5l4 4v3h-9z"/><circle cx="7" cy="21" r="2.3"/><circle cx="20" cy="21" r="2.3"/>'),
         "Versandkostenfrei" + ("*" if at else ""), "in Deutschland und Österreich"),
        # Trustpilot (Lenn 2026-12-17): nur Link, kein Skript; keine Sterne/Note anzeigen, solange es keine echten Bewertungen gibt
        ('<svg class="tp" viewBox="0 0 28 28" aria-hidden="true"><rect width="28" height="28" rx="4" fill="#00B67A"/><path d="M14 5.5l2.4 5.6 6.1.5-4.6 4 1.4 5.9L14 18.4l-5.3 3.1 1.4-5.9-4.6-4 6.1-.5z" fill="#fff"/></svg>',
         "Ihre Meinung zählt",
         '<a href="https://de.trustpilot.com/review/domogastro.de" target="_blank" rel="noopener">Bewerten Sie uns auf Trustpilot</a>'),
    ]
    html = "".join(f'<li>{i}<div><b>{t}</b><span>{z}</span></div></li>' for i, t, z in punkte)
    fuss = ('<p class="vl-fuss">* Österreich: Bei einzelnen Artikeln kommt ein Frachtzuschlag hinzu, er steht dann auf der Produktseite.</p>' if at else "")
    return f'<section class="vertrauen g" aria-label="Darauf können Sie sich verlassen"><div class="in"><ul>{html}</ul>{fuss}</div></section>'


def startseite(nach_kat):
    st = "*" if any((p.get("versand_zuschlag") or {}).get("AT") for p in PRODUKTE) else ""  # Lenn 2026-12-06: Österreich auf der Startseite nennen
    ausgewaehlt, gesehen = [], set()
    for k in kategorien():
        for p in sorted((p for uk in nach_kat[k].values() for p in uk), key=lambda p: -(ab_preis(p) or 0)):
            if p["bilder"] and ab_preis(p) and p["unterkategorie"] not in gesehen:
                ausgewaehlt.append(p); gesehen.add(p["unterkategorie"]); break
    kacheln = "".join(
        f'<a class="c" href="{u("/" + slug(k) + "/")}"><div class="ph"><img src="{e(bild)}" alt="" loading="lazy"></div><b>{e(k)}</b><span>{e(KAT_TEXT.get(k, ""))}</span></a>'
        for k in kategorien()
        for n, bild in [(sum(len(v) for v in nach_kat[k].values()), next((p["bilder"][0] for v in nach_kat[k].values() for p in v if p["bilder"]), ""))])
    kacheln += (f'<a class="c" href="{u("/stellfuesse/")}"><div class="ph"><img src="{u("/bilder/stellfuesse-drei.webp")}" alt="" loading="lazy"></div>'
                f'<b>{e(BF_TITEL)}</b><span>Unser Spezialshop beinundfuss.de</span></a>')
    inhalt = f"""<div class="hero g"><div class="in">
<div class="copy"><div class="hand">Gute Gastronomie beginnt mit den richtigen Partnern!</div>
<h1>Alles für Profis mit <em>Geschmack.</em></h1>
<p class="lead">Profigeräte für Restaurant, Hotel, Café, Imbiss und die Küche zu Hause. Versandkostenfrei in Deutschland und Österreich{st}, mit Preisen für Privat und Gewerbe.</p>
<div class="ctas"><a class="btn pri" href="{u('/' + slug(kategorien()[0]) + '/')}">Jetzt entdecken →</a><a class="btn sec" href="#bereiche">Sortiment ansehen</a></div></div>
<div class="domo"><div class="domo-figur" data-ruhe="{u('/bilder/domo-ruhe.mp4')}" data-winken="{u('/bilder/domo-winken.mp4')}" data-lauf-start="{u('/bilder/domo-lauf-start.mp4')}" data-lauf="{u('/bilder/domo-lauf.mp4')}" data-lauf-ende="{u('/bilder/domo-lauf-ende.mp4')}"><img src="{u('/bilder/domo-start.webp')}" alt="Domo, das Erdmännchen von Domo Gastro, als Koch" width="552" height="1000" fetchpriority="high"><canvas width="1700" height="1000" aria-hidden="true"></canvas></div></div>
<script src="{uv('/domo.js')}" defer></script>
</div></div>
{vertrauensleiste()}
<div class="leiste g"><div class="in"><span>Für Restaurants</span><span>Für Hotels</span><span>Für Cafés</span><span>Für Imbisse</span><span>Für Catering</span><span>Für Zuhause</span></div></div>
<section class="g" id="auswahl"><div class="in"><div class="sh"><h2>Ausgewählte Produkte</h2></div><div class="raster">{''.join(karte(p) for p in ausgewaehlt[:10])}</div></div></section>
{markenleiste()}
<section class="cats g" id="bereiche"><div class="in"><div class="sh"><h2>Nach Bereich einkaufen</h2></div><div class="cg">{kacheln}</div></div></section>
<div class="ben g"><div class="in">
<div><svg viewBox="0 0 34 34" fill="none" stroke="#22C3E6" stroke-width="2" aria-hidden="true"><rect x="6" y="9" width="22" height="18" rx="2"/><path d="M6 14h22M12 9V6h10v3"/></svg><span>Profi-Qualität für Küche und Gastronomie</span></div>
<div><svg viewBox="0 0 34 34" fill="none" stroke="#22C3E6" stroke-width="2" aria-hidden="true"><path d="M3 10h17v13H3zM20 15h6l5 5v3H20z"/><circle cx="9" cy="25" r="3"/><circle cx="25" cy="25" r="3"/></svg><span>Versandkostenfrei in Deutschland und Österreich{st}</span></div>
<div><svg viewBox="0 0 34 34" fill="none" stroke="#22C3E6" stroke-width="2" aria-hidden="true"><path d="M5 17h24M17 5v24"/><circle cx="17" cy="17" r="12"/></svg><span>Preise für Privat und Gewerbe</span></div>
<div><svg viewBox="0 0 34 34" fill="none" stroke="#22C3E6" stroke-width="2" aria-hidden="true"><path d="M6 26c0-6 5-9 11-9s11 3 11 9"/><circle cx="17" cy="10" r="5"/></svg><span>Beratung vom Fachhändler</span></div>
</div></div>"""
    return seite("Domo Gastro – Zuhause in der Gastronomie", inhalt, "/",
                 "Profigeräte für Gastronomie und Zuhause: Abzugshauben, Pizzaöfen, Fritteusen, Wärmetechnik und mehr. Preise für Privat und Gewerbe, versandkostenfrei in Deutschland, Lieferung auch nach Österreich.")


def kategorieseite(k, uk):
    alle = sorted((p for v in uk.values() for p in v), key=lambda p: (p["unterkategorie"], p["name"]))
    chips = '<button type="button" data-unter="" aria-pressed="true">Alle</button>' + "".join(
        f'<button type="button" data-unter="{e(un)}">{e(un)} ({len(v)})</button>' for un, v in sorted(uk.items()))
    inhalt = f"""<div class="seite g"><div class="in">
<nav class="pfad"><a href="{u('/')}">Start</a> › {e(k)}</nav><h1 class="titel">{e(k)}</h1><p class="klein">{e(KAT_TEXT.get(k, ''))}</p>
{ratgeber_hinweis(k)}
<div class="werkzeug"><div class="chips">{chips}</div>
<label style="display:flex;gap:8px;align-items:center;margin-left:auto">Sortieren <select id="sortierung"><option value="name">Name</option><option value="preis-auf">Preis aufsteigend</option><option value="preis-ab">Preis absteigend</option></select></label></div>
<div class="raster" data-filter>{''.join(karte(p) for p in alle)}</div></div></div>"""
    return seite(f"{k} | Domo Gastro", inhalt, f"/{slug(k)}/", f"{k}: {KAT_TEXT.get(k, '')}. Preise für Privat und Gewerbe.", k)


def warenkorb():
    return f"""<div class="seite g"><div class="in"><h1 class="titel">Warenkorb und Kasse</h1>
{ferien_hinweis("meldung")}<div class="kasse" style="margin-top:24px"><div><div id="korb-liste"><p class="klein">Lädt …</p></div>
<form id="bestellung" hidden style="margin-top:28px">
<p class="klein" id="gast-hinweis">Sie bestellen als Gast. Ein Konto ist nicht nötig. <a href="{u('/konto/')}">Anmelden</a></p>
<p class="meldung nur-gewerbe" hidden>Sie bestellen als <b>Gewerbekunde</b>. Preise netto zzgl. MwSt.; es gilt kein Widerrufsrecht.</p>
<label class="lieferland">Lieferland <select name="land" autocomplete="shipping country"><option value="DE">Deutschland</option></select></label>
<p class="klein" id="land-hinweis" hidden>Versand ins Ausland: fester Versandpreis je Bestellung und Land. <a href="{u('/versand/')}">Alle Versandpreise</a></p>
<div class="meldung" id="gewerbe-tipp" hidden><p><strong>Bestellen Sie als Unternehmen?</strong> Mit einer gültigen USt-IdNr. aus dem Lieferland liefern wir ohne Umsatzsteuer (steuerfreie innergemeinschaftliche Lieferung). Schalten Sie dazu auf Gewerbe und geben Sie Firma und USt-IdNr. ein; wir prüfen die Nummer sofort bei der EU.</p><button class="btn sec" type="button" id="gewerbe-wechsel">Als Unternehmen bestellen</button></div>
<div class="adressen">
<fieldset><legend>Rechnungsadresse</legend>
<label class="nur-gewerbe" hidden>Firma <input type="text" name="firma" autocomplete="billing organization"></label>
<label class="nur-gewerbe" hidden>USt-IdNr. <input type="text" name="ustid" placeholder="z. B. DE123456789" autocomplete="off" spellcheck="false"></label>
<p class="klein nur-gewerbe" id="ustid-status" role="status" hidden></p>
<label>Vor- und Nachname <input type="text" name="name" required autocomplete="billing name"></label>
<label>Straße und Hausnummer <input type="text" name="strasse" required autocomplete="billing street-address"></label>
<div class="zwei"><label>PLZ <input type="text" name="plz" required pattern="[0-9]{{5}}" autocomplete="billing postal-code" inputmode="numeric"></label><label>Ort <input type="text" name="ort" required autocomplete="billing address-level2"></label></div>
<label>E-Mail (Pflicht, für die Bestellbestätigung) <input type="email" name="email" required autocomplete="email"></label>
<p class="klein werbehinweis">Wir nutzen Ihre E-Mail-Adresse auch, um Ihnen Angebote zu ähnlichen Produkten aus unserem Shop zu senden. Sie können dem jederzeit widersprechen, z. B. per Abmeldelink in jeder Mail oder an <a href="mailto:{e(CFG['anfrage_email'])}">{e(CFG['anfrage_email'])}</a>, ohne dass andere als die Übermittlungskosten nach den Basistarifen entstehen.</p>
<label class="check klein"><input type="checkbox" name="keine_werbung"> Ich möchte keine Angebote per E-Mail erhalten.</label>
<label>Telefon (für Spedition und Paketdienst) <input type="tel" name="telefon" autocomplete="tel"></label></fieldset>
<fieldset><legend>Lieferadresse</legend>
<label class="check"><input type="checkbox" name="gleich" checked> Lieferadresse ist gleich Rechnungsadresse</label>
<div id="liefer" class="liefer" hidden>
<label>Firma (optional) <input type="text" name="l_firma" autocomplete="shipping organization"></label>
<label>Vor- und Nachname <input type="text" name="l_name" autocomplete="shipping name"></label>
<label>Straße und Hausnummer <input type="text" name="l_strasse" autocomplete="shipping street-address"></label>
<div class="zwei"><label>PLZ <input type="text" name="l_plz" pattern="[0-9]{{5}}" autocomplete="shipping postal-code" inputmode="numeric"></label><label>Ort <input type="text" name="l_ort" autocomplete="shipping address-level2"></label></div></div>
</fieldset></div>
<label style="display:block;margin-top:14px">Hinweis zur Bestellung (optional) <textarea name="hinweis" rows="2" maxlength="1000"></textarea></label>
<div class="gutschein"><label>Gutscheincode (optional) <input type="text" name="gutschein" autocomplete="off" spellcheck="false" style="text-transform:uppercase"></label><button class="btn sec" type="button" id="gutschein-los">Einlösen</button></div>
<p class="klein" id="gutschein-status" role="status"></p>
<label class="partner-feld">Partnercode (optional, falls Sie jemand empfohlen hat) <input type="text" name="partner" maxlength="12" autocomplete="off" spellcheck="false" style="text-transform:uppercase"></label>
<fieldset><legend>Zahlungsart</legend>
<label class="check zahlart"><input type="radio" name="zahlart" value="Vorkasse" checked> <span><b>Überweisung (Vorkasse)</b><br><span class="klein">Die Bankverbindung kommt per E-Mail, wir versenden nach Zahlungseingang.</span></span></label>
<label class="check zahlart sofort-art" hidden><input type="radio" name="zahlart" value="Kreditkarte"> <span><b>Kreditkarte</b><br><span class="klein">Sofort bezahlen mit Visa, Mastercard und weiteren Karten, sicher abgewickelt über PayPal. Ein PayPal-Konto ist nicht nötig.</span></span></label>
<label class="check zahlart sofort-art" hidden><input type="radio" name="zahlart" value="PayPal"> <span><b>PayPal</b><br><span class="klein">Sofort bezahlen mit Ihrem PayPal-Konto. Wenn PayPal es Ihnen anbietet, auch später: nach 30 Tagen oder in Raten.</span></span></label>
<label class="check zahlart applepay-art" hidden><input type="radio" name="zahlart" value="Apple Pay"> <span><b>Apple Pay</b><br><span class="klein">Sofort bezahlen mit Face ID oder Touch ID auf iPhone, iPad oder Mac, sicher abgewickelt über PayPal.</span></span></label></fieldset>
<label class="check"><input type="checkbox" name="konto_anlegen"> Kundenkonto anlegen (Bestellungen verfolgen)</label>
<label id="pw-feld" hidden>Passwort für Ihr Konto (mind. 10 Zeichen) <input type="password" name="passwort" minlength="10" autocomplete="new-password"></label>
<label class="check nl-kasse nl-bew" hidden><input type="checkbox" name="newsletter"> <span>Newsletter (freiwillig, mit {NEWSLETTER['prozent']} % Willkommensrabatt): {nl_einwilligung()} Sie bekommen zuerst eine E-Mail zur Bestätigung.</span></label>
<label class="check" id="bew-mail"><input type="checkbox" name="bewertungsmail"> Ja, bitten Sie mich nach der Lieferung einmal per E-Mail um eine Bewertung des Shops (auf Trustpilot) und der Artikel (freiwillig, jederzeit widerrufbar).</label>
<label class="check"><input type="checkbox" name="agb" required> Ich habe die <a href="{u('/agb/')}" target="_blank">AGB</a> gelesen und akzeptiere sie. Die <a href="{u('/datenschutz/')}" target="_blank">Datenschutzerklärung</a> habe ich zur Kenntnis genommen.</label>
<p class="klein nur-privat">Als Verbraucher haben Sie ein gesetzliches Widerrufsrecht. Einzelheiten in der <a href="{u('/widerruf/')}" target="_blank">Widerrufsbelehrung</a>.</p>
<label class="check nur-gewerbe" hidden><input type="checkbox" name="gewerbe_bestaetigt"> Ich bestelle als Unternehmer (§ 14 BGB) für mein Gewerbe oder meine selbständige Tätigkeit.</label>
<div id="sofort" class="sofort" hidden><p class="sofort-summe"></p><div id="paypal-knoepfe"></div></div>
<button class="btn pri" type="submit">Zahlungspflichtig bestellen</button>
<p class="status" role="status"></p></form></div>
<aside id="summe" class="summe" hidden></aside></div>
{fuesse_hinweis(True, "korb-fuesse")}<section class="empfehlung" id="korb-empfehlung" hidden><h2 class="titel" style="font-size:28px">Das könnte Ihnen auch gefallen</h2><div class="leiste"></div></section></div></div>"""


def konto():
    return f"""<div class="seite g"><div class="in" id="konto" style="max-width:760px"><h1 class="titel">Kundenkonto</h1>
<div id="konto-meldung" style="margin:16px 0"></div>
<div class="reiter"><button type="button" data-ziel="anmelden" aria-pressed="true">Anmelden</button><button type="button" data-ziel="registrieren" aria-pressed="false">Konto anlegen</button><button type="button" data-ziel="vergessen" aria-pressed="false">Passwort vergessen</button></div>
<form id="anmelden" data-bereich="anmelden" class="kasten"><label>E-Mail <input type="email" name="email" required autocomplete="email"></label>
<label>Passwort <input type="password" name="passwort" required autocomplete="current-password"></label><button class="btn pri">Anmelden</button></form>
<form id="registrieren" data-bereich="registrieren" class="kasten" hidden><label>Vor- und Nachname <input type="text" name="name" required autocomplete="name"></label>
<label>E-Mail <input type="email" name="email" required autocomplete="email"></label>
<label>Passwort (mind. 10 Zeichen) <input type="password" name="passwort" minlength="10" required autocomplete="new-password"></label>
<label>Passwort wiederholen <input type="password" name="passwort2" minlength="10" required autocomplete="new-password"></label>
<label class="check"><input type="checkbox" name="datenschutz" required> Ich habe die <a href="{u('/datenschutz/')}">Datenschutzerklärung</a> zur Kenntnis genommen.</label>
<button class="btn pri">Konto anlegen</button><p class="klein">Bestellen geht auch ohne Konto, als Gast im Warenkorb.</p></form>
<form id="vergessen" data-bereich="vergessen" class="kasten" hidden><label>E-Mail <input type="email" name="email" required autocomplete="email"></label><button class="btn pri">Link zum Zurücksetzen senden</button></form>
<form id="neues-passwort" data-bereich="neu" class="kasten" hidden><label>Neues Passwort (mind. 10 Zeichen) <input type="password" name="passwort" minlength="10" required autocomplete="new-password"></label><button class="btn pri">Passwort speichern</button></form>
<div data-bereich="uebersicht" hidden>
<p>Angemeldet als <b id="konto-name"></b>. <button type="button" id="abmelden" class="ob">Abmelden</button></p>
<h2 class="titel" style="font-size:28px;margin-top:28px">Meine Bestellungen</h2><div id="meine-bestellungen"></div>
<h2 class="titel" style="font-size:28px;margin-top:28px" id="partner">Partnerprogramm</h2><div id="partner-bereich"><p class="klein">Lädt …</p></div>
<h2 class="titel" style="font-size:28px;margin-top:28px">Meine Daten</h2>
<form id="profil" class="kasten"><label>Vor- und Nachname <input type="text" name="name"></label><label>Firma (optional) <input type="text" name="firma"></label>
<label>USt-IdNr. (optional) <input type="text" name="ustid"></label><label>Straße und Hausnummer <input type="text" name="strasse"></label>
<div class="zwei"><label>PLZ <input type="text" name="plz"></label><label>Ort <input type="text" name="ort"></label></div><label>Telefon <input type="tel" name="telefon"></label>
<button class="btn pri">Speichern</button></form>
<p style="margin-top:28px"><button type="button" id="loeschen" class="klein" style="text-decoration:underline">Konto löschen</button></p></div>
</div></div>"""


def bestellung():
    return f"""<div class="seite g"><div class="in" style="max-width:760px"><h1 class="titel">Bestellung verfolgen</h1>
<p class="klein">Ohne Konto: Bestellnummer und E-Mail-Adresse aus der Bestellbestätigung eingeben. Mit Konto sehen Sie alle Bestellungen unter <a href="{u('/konto/')}">Kundenkonto</a>.</p>
<form id="bestell-suche" class="kasten" style="margin:18px 0"><div class="zwei"><label>Bestellnummer <input type="text" name="nr" required placeholder="DG-…"></label><label>E-Mail <input type="email" name="email" required></label></div><button class="btn pri">Status anzeigen</button></form>
<div id="bestell-ergebnis"></div></div></div>"""


def widerrufen():
    return f"""<div class="seite g"><div class="in" style="max-width:760px"><h1 class="titel">Vertrag widerrufen</h1>
<p>Als Verbraucher können Sie Ihren Kauf innerhalb von 14 Tagen ab Erhalt der Ware ohne Angabe von Gründen widerrufen. Hier geht das direkt online: Bestellnummer und E-Mail-Adresse aus der Bestellbestätigung eingeben, Artikel wählen, bestätigen. Sie bekommen sofort eine Eingangsbestätigung per E-Mail. Einzelheiten stehen in der <a href="{u('/widerruf/')}">Widerrufsbelehrung</a>.</p>
<form id="widerruf-suche" class="kasten" style="margin:18px 0"><div class="zwei"><label>Bestellnummer <input type="text" name="nr" required placeholder="DG-…"></label><label>E-Mail <input type="email" name="email" required></label></div><button class="btn pri">Weiter</button></form>
<div id="widerruf-ergebnis"></div></div></div>"""


def suche():
    return """<div class="seite g"><div class="in"><h1 class="titel">Suche</h1><p id="anzahl" class="klein"></p><div class="raster" id="treffer" style="margin-top:20px"></div></div></div>"""


# Ratgeber (Lenn 2026-11-24 freigegeben): Text in daten/ratgeber/<slug>.html, verlinkt aus der Kategorie
RATGEBER = [
    {"slug": "abzugshaube-gastrokueche", "kategorie": "Lüftung",
     "h1": "Welche Abzugshaube passt in deine Gastroküche?",
     "titel": "Abzugshaube für die Gastroküche: Größe, Bauform, Motor | Domo Gastro",
     "beschreibung": "Wandhaube, Kastenhaube oder Deckenhaube? Mit oder ohne Motor? So findest du die passende Gastro-Abzugshaube für deine Küche.",
     "teaser": "Wand-, Kasten- oder Deckenhaube, mit oder ohne Motor: So findest du die passende Haube in vier Schritten."},
]


def llms_txt():
    """/llms.txt (Vorschlag llmstxt.org) für KI-Suchen, Lenn 2026-12-18: kurze Shopbeschreibung + wichtigste Seiten, bei jedem Bauen aktuell."""
    a = lambda pfad: SITE_URL + pfad
    marken = "\n".join(f"- [{m['name']}]({a('/marke/' + m['slug'] + '/')}): {m['kurz']} Herkunft: {m['land_name']}.{'' if m['slug'] == 'ts' else ' Domo Gastro ist autorisierter Händler.'}" for m in MARKEN)
    kats = "\n".join(f"- [{k}]({a('/' + slug(k) + '/')}): {KAT_TEXT.get(k, '')}" for k in kategorien())
    rg = "\n".join(f"- [{r['h1']}]({a('/ratgeber/' + r['slug'] + '/')}): {r['beschreibung']}" for r in RATGEBER)
    return f"""# Domo Gastro

> Onlineshop für Gastronomiebedarf und Profi-Küchentechnik: Kochen, Kühlen, Spülen, Lüftung, Edelstahlmöbel, Pizzaöfen, Küchenhelfer und Serviceroboter. Für Gewerbekunden (Nettopreise) und Privatkunden (Preise inkl. Umsatzsteuer). Versandkostenfrei in Deutschland und Österreich.

Domo Gastro ({SITE_URL}) ist der Onlineshop der T&S Systemtechnik GmbH aus Pfungstadt (Südhessen). Bezahlen per Überweisung (Vorkasse), Kreditkarte, PayPal oder Apple Pay. Lieferung auch in weitere EU-Länder und die Schweiz zu festen Versandpreisen. Lieferzeit und Preis stehen auf jeder Produktseite.

## Kategorien

{kats}

## Marken

{marken}

## Ratgeber

{rg}

## Planung und Beratung

- [Küche mit KI planen]({a('/kueche-planen/')}): Chat mit Rückfragen, am Ende eine Einkaufsliste mit passenden Geräten.
- [Alle Marken]({a('/marken/')}): Hersteller im Sortiment mit Firmensitz.

## Service

- [Versand und Zahlung]({a('/versand/')})
- [Widerrufsbelehrung]({a('/widerruf/')})
- [AGB]({a('/agb/')})
- [Kontakt]({a('/kontakt/')})
- [Impressum]({a('/impressum/')})
"""


def ratgeberseite(r):
    pfad = f"/ratgeber/{r['slug']}/"
    text = (ROOT / "daten/ratgeber" / f"{r['slug']}.html").read_text(encoding="utf-8")
    text = text.replace("<!--MAIL-->", e(CFG["anfrage_email"])).replace('href="/', f'href="{BASIS}/')
    k = r["kategorie"]
    inhalt = (f'<div class="seite g"><div class="in text ratgeber"><nav class="pfad"><a href="{u("/")}">Start</a> › '
              f'<a href="{u("/" + slug(k) + "/")}">{e(k)}</a> › Ratgeber</nav><h1 class="titel">{e(r["h1"])}</h1>{text}</div></div>')
    return seite(r["titel"], inhalt, pfad, r["beschreibung"], k)


def ratgeber_hinweis(k):
    return "".join(f'<a class="ratgeber-hinweis" href="{u("/ratgeber/" + r["slug"] + "/")}"><b>Ratgeber: {e(r["h1"])}</b><span>{e(r["teaser"])}</span></a>'
                   for r in RATGEBER if r["kategorie"] == k)


# Lenn 2026-12-11: Hinweis Weihnachtsferien. Bauen blendet ihn nach dem Enddatum aus, shop.js zusätzlich im Browser (data-bis).
FERIEN_BIS = "2027-01-03"
FERIEN_TEXT = "Vom 24.12. bis 03.01. kann es aufgrund der Weihnachtsferien zu verzögerten Lieferungen kommen."
def ferien_hinweis(klasse="klein"):
    import datetime
    if datetime.date.today().isoformat() > FERIEN_BIS:
        return ""
    return f'<p class="{klasse} ferien-hinweis" data-bis="{FERIEN_BIS}">🎄 {FERIEN_TEXT}</p>'


def textseite(titel, datei, pfad, beschreibung=""):
    inhalt = (RECHT / datei).read_text(encoding="utf-8") if (RECHT / datei).exists() else "<p class='platzhalter'>Text fehlt – so nicht veröffentlichen.</p>"
    inhalt = inhalt.replace('href="/', f'href="{BASIS}/')
    inhalt = inhalt.replace("<!--LAENDER-->", laender_tabelle())
    if datei == "versand.html":
        inhalt = ferien_hinweis("meldung") + inhalt  # Links in Rechtstexten auch unter /domogastro/ (Vorschau)
    return seite(f"{titel} | Domo Gastro", f'<div class="seite g"><div class="in text"><h1 class="titel">{titel}</h1>{inhalt}</div></div>', pfad, beschreibung)


def verwaltung():
    return f"""<div class="seite g"><div class="in" style="max-width:960px"><h1 class="titel">Verwaltung</h1>
<p class="klein">Bestellstatus setzen und Bewertungen verwalten. Zugang nur mit dem Verwaltungsschlüssel.</p>
<div id="verwaltung"></div></div></div><script src="{uv('/verwaltung.js')}" defer></script>"""


def klartext(datei):
    """Rechtstext als reiner Text für die Bestätigungsmail (Textform, § 312f BGB)."""
    h = (RECHT / datei).read_text(encoding="utf-8")
    h = re.sub(r"<(h[1-6])[^>]*>(.*?)</\1>", lambda m: "\n\n" + re.sub(r"<[^>]+>", "", m.group(2)).upper() + "\n", h, flags=re.S)
    h = re.sub(r"<li[^>]*>", "\n  - ", h)
    h = re.sub(r"<br\s*/?>", "\n", h)
    h = re.sub(r"</(p|div|ul|ol|table|tr)>", "\n", h)
    h = re.sub(r"<a [^>]*href=\"(mailto:)?([^\"]+)\"[^>]*>(.*?)</a>", lambda m: m.group(3) if m.group(3) in m.group(2) else f"{m.group(3)} ({m.group(2)})", h, flags=re.S)
    h = html.unescape(re.sub(r"<[^>]+>", "", h))
    h = re.sub(r"[ \t]+", " ", h)
    h = re.sub(r" *\n *", "\n", h)
    return re.sub(r"\n{3,}", "\n\n", h).strip() + "\n"


def schreib(pfad, text):
    d = OUT / pfad.strip("/")
    d.mkdir(parents=True, exist_ok=True)
    (d / "index.html").write_text(text, encoding="utf-8")


def main():
    # Gleiche (abgeschnittene) Adressen bei Varianten von Skyrainbow-Theken: sonst überschreibt eine Seite die andere (2026-12-03)
    _belegt = set()
    for _p in PRODUKTE:
        if _p["slug"] in _belegt:
            _p["slug"] = _p["slug"].rstrip("-") + "-" + slug(_p["sku"].split("-", 1)[-1])
        _belegt.add(_p["slug"])
    if OUT.exists():
        shutil.rmtree(OUT)
    rechnen_js()
    shutil.copytree(ROOT / "seite", OUT)
    if CNAME:
        (OUT / "CNAME").write_text(CNAME + "\n", encoding="utf-8")

    nach_kat = defaultdict(lambda: defaultdict(list))
    for p in PRODUKTE:
        nach_kat[p["kategorie"]][p["unterkategorie"]].append(p)

    (OUT / "index.html").write_text(startseite(nach_kat), encoding="utf-8")
    for k in kategorien():
        schreib(f"/{slug(k)}/", kategorieseite(k, nach_kat[k]))
    schreib("/marken/", seite("Unsere Marken | Domo Gastro", markenuebersicht(), "/marken/",
                               "Alle Marken bei Domo Gastro: " + ", ".join(m["name"] for m in MARKEN) + ". Mit allen Produkten je Marke."))
    for m in MARKEN:
        schreib(f"/marke/{m['slug']}/", markenseite(m, [p for p in PRODUKTE if p["hersteller"] == m["hersteller"]]))
    EMPFEHLUNG.update(empfehlungen_berechnen(PRODUKTE))
    PRODUKT_VON.update({p["slug"]: p for p in PRODUKTE})
    zubehoer_berechnen(PRODUKTE)
    for p in PRODUKTE:
        schreib(f"/produkt/{p['slug']}/", produktseite(p))
    schreib("/stellfuesse/", seite(f"{BF_TITEL} | Domo Gastro", stellfuesse(), "/stellfuesse/",
                                    "Stellfüße, Einschlagfüße und Maschinenfüße: unser Spezialshop beinundfuss.de.", BF_TITEL))
    schreib("/warenkorb/", seite("Warenkorb | Domo Gastro", warenkorb(), "/warenkorb/", index=False))
    schreib("/konto/", seite("Kundenkonto | Domo Gastro", konto(), "/konto/", index=False))
    schreib("/bestellung/", seite("Bestellung verfolgen | Domo Gastro", bestellung(), "/bestellung/", index=False))
    schreib("/widerrufen/", seite("Vertrag widerrufen | Domo Gastro", widerrufen(), "/widerrufen/", index=False))
    schreib("/newsletter/", seite(f"Newsletter mit {NEWSLETTER['prozent']} % Willkommensrabatt | Domo Gastro", newsletter_seite(), "/newsletter/",
                                   f"Angebote, Neuheiten und Tipps für die Gastronomie, {NEWSLETTER['haeufigkeit']}. Nach der Anmeldung einmalig {NEWSLETTER['prozent']} % Rabatt."))
    if RAUMPLANER:
        schreib("/raumplaner/", seite("Raumplaner für Gastroküche und Theke | Domo Gastro", planer_seite(), "/raumplaner/",
                                   "Gastroküche online planen: Raum anlegen, Geräte maßstabsgetreu platzieren, Liste mit Preisen in den Warenkorb.", "Raumplaner"))
    schreib("/kueche-planen/", seite(f"{KP_TITEL}: Gastroküche zusammenstellen | Domo Gastro", kueche_planen_seite(), "/kueche-planen/",
                                     "Beschreiben Sie Ihren Betrieb, Domo fragt nach und stellt eine Einkaufsliste mit Geräten aus unserem Shop zusammen, direkt in den Warenkorb.", KP_TITEL))
    schreib("/karriere/", seite("Karriere | Domo Gastro", karriere_seite(), "/karriere/",
                                 "Jobs bei Domo Gastro in Pfungstadt: Keine passende Stelle dabei? Bewirb dich trotzdem."))
    schreib("/suche/", seite("Suche | Domo Gastro", suche(), "/suche/", index=False))
    schreib("/verwaltung/", seite("Verwaltung | Domo Gastro", verwaltung(), "/verwaltung/", index=False))
    for pfad, titel, datei in [("/impressum/", "Impressum", "impressum.html"), ("/datenschutz/", "Datenschutzerklärung", "datenschutz.html"),
                               ("/agb/", "Allgemeine Geschäftsbedingungen", "agb.html"), ("/widerruf/", "Widerrufsbelehrung", "widerruf.html"),
                               ("/versand/", "Versand und Zahlung", "versand.html"), ("/kontakt/", "Kontakt", "kontakt.html"),
                               ("/entsorgung/", "Entsorgung von Altgeräten, Batterien und Verpackungen", "entsorgung.html"),
                               ("/partnerprogramm/", "Partnerprogramm: Empfehlen und 7,5 % Provision erhalten", "partnerprogramm.html")]:
        schreib(pfad, textseite(titel, datei, pfad))
    for r in RATGEBER:
        schreib(f"/ratgeber/{r['slug']}/", ratgeberseite(r))
    (OUT / "404.html").write_text(seite("Seite nicht gefunden | Domo Gastro",
        f'<div class="seite g"><div class="in"><h1 class="titel">Seite nicht gefunden</h1><p><a href="{u("/")}">Zur Startseite</a> oder oben suchen.</p></div></div>', "/404", index=False), encoding="utf-8")

    # Index für Warenkorb und Suche (öffentlich, nur Verkaufspreise netto)
    artikel, liste = {}, []
    for p in PRODUKTE:
        b = p["bilder"][0] if p["bilder"] else ""
        if p["varianten"]:
            for v in p["varianten"]:
                artikel[v["sku"]] = {"n": f'{p["name"]}, Breite {v["breite_mm"]} mm', "p": v["preis_netto"], "s": p["slug"], "b": b,
                                     "l": lieferzeit(v.get("lieferzeit_tage")).replace("Lieferzeit ", ""), **versandangaben(p, v.get("breite_mm"))}
        else:
            artikel[p["sku"]] = {"n": p["name"], "p": None if p.get("ausverkauft") else p.get("preis_netto"), "s": p["slug"], "b": b,
                                 "l": lieferzeit(p.get("lieferzeit_tage")).replace("Lieferzeit ", ""), **versandangaben(p)}
        liste.append({"s": p["slug"], "n": p["name"], "k": p["kategorie"], "u": p["unterkategorie"], "h": p["hersteller"], "p": ab_preis(p),
                      "ab": len(set(preise(p))) > 1, "b": b, "skus": [v["sku"] for v in p["varianten"]] or [p["sku"]], **({"oa": 1} if ohne_aktion(p["sku"]) else {}), **({"f": 1} if braucht_fuesse(p) else {})})
    # Raumplaner: nur Geräte mit Preis, Breite und Tiefe (eine Zeile je Artikelnummer)
    planer = []
    for p in PRODUKTE:
        b = p["bilder"][0] if p["bilder"] else ""
        for v in (p["varianten"] or [p]):
            mm_ = v.get("masse_mm") or p.get("masse_mm") or {}
            if p.get("ausverkauft") or not (v.get("preis_netto") and mm_.get("breite") and mm_.get("tiefe")):
                continue
            if not fuer_planer(p, mm_):
                continue
            n = f'{p["name"]}, Breite {v["breite_mm"]} mm' if p["varianten"] else p["name"]
            planer.append({"i": v["sku"], "n": n, "s": p["slug"], "k": p["kategorie"], "b": b,
                           "w": round(mm_["breite"]), "d": round(mm_["tiefe"]), "h": round(mm_["hoehe"]) if mm_.get("hoehe") else 0, "p": v["preis_netto"]})
    (OUT / "planer.json").write_text(json.dumps(planer, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    # dieselbe Liste ohne Bild/Slug für die KI-Planung auf dem Server (nur öffentliche Angaben)
    (ROOT / "worker/src/planer.json").write_text(json.dumps([{k: g[k] for k in ("i", "n", "k", "w", "d", "h", "p")} for g in planer],
                                                         ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    _pos = {x["s"]: i for i, x in enumerate(liste)}  # Empfehlungen für den Warenkorb als Positionen in dieser Liste (klein halten)
    for x in liste:
        e_ = [_pos[sl] for sl in EMPFEHLUNG.get(x["s"], []) if sl in _pos]
        if e_:
            x["e"] = e_
    (OUT / "produkte-index.json").write_text(json.dumps({"artikel": artikel, "produkte": liste}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Katalog für den Shop-Server: Preise prüft der Server selbst, nie der Browser
    worker = ROOT / "worker/src"
    kat_von = {x["s"]: x["k"] for x in liste}  # Kategorie je Produkt: Bestandskunden-Werbung nur zu ähnlichen Produkten (§ 7 Abs. 3 UWG)
    # Lenn 2026-12-11: Bestellmail an uns nennt Hersteller + Hersteller-Artikelnummer (ohne unseren Präfix), Skyrainbow-Ware als solche markiert
    herkunft = {}
    for p in PRODUKTE:
        for v in [p] + list(p.get("varianten") or []):
            hn = (v.get("hersteller_nr") or (p.get("hersteller_nr") if not p.get("varianten") else "") or v["sku"].split("-", 1)[-1])
            herkunft[v["sku"]] = {"h": p.get("hersteller") or "", "hn": hn, **({"sr": 1} if p.get("quelle") == "skyrainbow" else {})}
    katalog = {"artikel": {sku: {"n": a["n"], "p": a["p"], "s": a["s"], "g": a["g"], "sp": a["sp"], "el": a["el"], **({"zu": a["zu"], "ve": a["ve"]} if a.get("zu") else {}), "k": kat_von.get(a["s"], ""), **herkunft.get(sku, {})} for sku, a in artikel.items()},
               "produkte": {x["s"]: x["skus"] for x in liste}}
    (worker / "seiten.json").write_text(json.dumps(sorted(set(SEITEN)), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")  # Seitenstatistik
    (worker / "katalog.json").write_text(json.dumps(katalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    # Katalog für den KI-Berater: nur öffentliche Angaben (Name, Kategorie, Hersteller, Merkmale, Maße, Netto-Preis)
    def merkmalText(p):
        m = p.get("merkmale") or []
        m = m if isinstance(m, list) else [f"{k}: {v}" for k, v in m.items()]
        return "; ".join(str(x) for x in m[:3])[:110]  # kürzer, seit das Casselin-Sortiment dazukam (Größe des KI-Katalogs)
    def masse(p):
        m = p.get("masse_mm") or {}
        return " × ".join(f"{k[0].upper()} {v}" for k, v in m.items() if v) + " mm" if m else ""
    berater = []
    for p in PRODUKTE:
        if p.get("ausverkauft"):
            continue
        if p["varianten"]:
            w = [v["preis_netto"] for v in p["varianten"]]
            preis = f'{min(w):.2f} bis {max(w):.2f} € je nach Breite (Breiten: {", ".join(str(v["breite_mm"]) for v in p["varianten"])} mm)'
        else:
            preis = f'{p["preis_netto"]:.2f} €'
        berater.append({"s": p["slug"], "n": p["name"], "k": f'{p["kategorie"]} / {p["unterkategorie"]}', "h": p["hersteller"],
                        "m": merkmalText(p), "ma": "" if p["varianten"] else masse(p), "p": preis})
    (worker / "berater.json").write_text(json.dumps(berater, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    # Rechtstexte als PDF-Anhang der Bestellbestätigung (Base64), nicht mehr im Mailtext
    from pdf_text import pdf
    import base64
    b64 = lambda titel, datei: base64.b64encode(pdf(titel, klartext(datei))).decode()
    (worker / "texte.json").write_text(json.dumps({
        "agb_pdf": b64("Allgemeine Geschäftsbedingungen – Domo Gastro", "agb.html"),
        "widerruf_pdf": b64("Widerrufsbelehrung und Muster-Widerrufsformular – Domo Gastro", "widerruf.html"),
        # Logo für den Mailkopf (weiß auf Navy, 2x), wird als Inline-Bild (cid:logo) mitgeschickt
        "logo_png": base64.b64encode((ROOT / "werkzeuge" / "logo-mail.png").read_bytes()).decode(),
    }), encoding="utf-8")

    heute = date.today().isoformat()
    print(f"google-shopping.xml: {shopping_feed()} Artikel")
    (OUT / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        "".join(f"<url><loc>{SITE_URL}{p}</loc><lastmod>{heute}</lastmod></url>\n" for p in SEITEN) + "</urlset>\n", encoding="utf-8")
    (OUT / "llms.txt").write_text(llms_txt(), encoding="utf-8")
    if VORSCHAU:
        (OUT / "robots.txt").write_text("User-agent: *\nDisallow: /\n", encoding="utf-8")
    else:
        gesperrt = "Disallow: /konto/\nDisallow: /warenkorb/\nDisallow: /bestellung/\nDisallow: /widerrufen/\nDisallow: /verwaltung/\n"
        # Das transparente Logo.svg nicht in der Google-Bildersuche zeigen (wirkt dort dunkel auf Karo), stattdessen logo-teilen.png / icon-512.png
        (OUT / "robots.txt").write_text(f"User-agent: *\n{gesperrt}\nUser-agent: Googlebot-Image\n{gesperrt}Disallow: /logo.svg\n\nSitemap: {SITE_URL}/sitemap.xml\n", encoding="utf-8")
    print(f"site/ gebaut: {len(PRODUKTE)} Produktseiten, {len(kategorien())} Kategorien, {len(artikel)} Artikelnummern, API {'an' if API else 'aus'}")


if __name__ == "__main__":
    main()
