-- Datenbank des Shop-Servers (Cloudflare D1, SQLite)
CREATE TABLE IF NOT EXISTS kunden (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  firma TEXT NOT NULL DEFAULT '', ustid TEXT NOT NULL DEFAULT '',
  strasse TEXT NOT NULL DEFAULT '', plz TEXT NOT NULL DEFAULT '', ort TEXT NOT NULL DEFAULT '', telefon TEXT NOT NULL DEFAULT '',
  pw_hash TEXT NOT NULL, pw_salz TEXT NOT NULL,
  erstellt TEXT NOT NULL
);
-- Anmeldungen und Links zum Zurücksetzen: nur der SHA-256 des Schlüssels wird gespeichert
CREATE TABLE IF NOT EXISTS sitzungen (hash TEXT PRIMARY KEY, kunde_id INTEGER NOT NULL, bis INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS zuruecksetzen (hash TEXT PRIMARY KEY, kunde_id INTEGER NOT NULL, bis INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bestellungen (
  nr TEXT PRIMARY KEY,
  kunde_id INTEGER,
  email TEXT NOT NULL,
  modus TEXT NOT NULL,
  kunde TEXT NOT NULL,        -- JSON: Adresse und Kontaktdaten
  positionen TEXT NOT NULL,   -- JSON: sku, name, menge, netto je Stück
  netto REAL NOT NULL, mwst REAL NOT NULL, brutto REAL NOT NULL,
  zahlart TEXT NOT NULL,
  status TEXT NOT NULL,       -- eingegangen, bezahlt, in_bearbeitung, versendet, zugestellt, storniert, zahlung_offen
  sendung TEXT NOT NULL DEFAULT '',
  paypal_id TEXT NOT NULL DEFAULT '', transaktion TEXT NOT NULL DEFAULT '',
  datum TEXT NOT NULL, aktualisiert TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bestellungen_kunde ON bestellungen(kunde_id);
CREATE TABLE IF NOT EXISTS bewertungen (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  produkt TEXT NOT NULL, kunde_id INTEGER, name TEXT NOT NULL,
  sterne INTEGER NOT NULL, titel TEXT NOT NULL, text TEXT NOT NULL,
  verifiziert INTEGER NOT NULL DEFAULT 1, freigegeben INTEGER NOT NULL DEFAULT 0,
  datum TEXT NOT NULL,
  UNIQUE(produkt, kunde_id)
);
CREATE INDEX IF NOT EXISTS bewertungen_produkt ON bewertungen(produkt, freigegeben);
-- Einmalige Bitte um Bewertung per Mail (nur mit Kundenkonto und Zustimmung beim Bestellen)
CREATE TABLE IF NOT EXISTS bewertungsanfragen (nr TEXT PRIMARY KEY, faellig TEXT NOT NULL, gesendet TEXT NOT NULL DEFAULT '');
-- Gutscheine, einmal einlösbar: DG5- = Dank für Bewertung (bis 24.11.2026, nicht mehr vergeben), DGN- = Newsletter
CREATE TABLE IF NOT EXISTS gutscheine (
  code TEXT PRIMARY KEY, kunde_id INTEGER, bewertung_id INTEGER, prozent INTEGER NOT NULL,
  erstellt TEXT NOT NULL, eingeloest_nr TEXT NOT NULL DEFAULT '', eingeloest_am TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS gutscheine_bewertung ON gutscheine(bewertung_id);
-- Betrags-Gutscheine aus der Verwaltung (Lenn 2026-12-17, z. B. Entschuldigung für Lieferverzögerung): fester Euro-Betrag
-- inkl. MwSt als Preisnachlass, ab Mindestbestellwert (Warenwert inkl. MwSt), einmal einlösbar, Code DGE-…; Storno gibt frei
CREATE TABLE IF NOT EXISTS betragsgutscheine (
  code TEXT PRIMARY KEY, betrag REAL NOT NULL, mindestwert REAL NOT NULL DEFAULT 0, notiz TEXT NOT NULL DEFAULT '',
  erstellt TEXT NOT NULL, eingeloest_nr TEXT NOT NULL DEFAULT '', eingeloest_am TEXT NOT NULL DEFAULT ''
);
-- Mehrfach-Codes für alle (z. B. DANKE5 vom Paket-Flyer, Lenn 2026-11-30): eine Zeile je Bestellung, einmal je Kunde (E-Mail-Kern)
CREATE TABLE IF NOT EXISTS code_einloesungen (nr TEXT PRIMARY KEY, code TEXT NOT NULL, kern TEXT NOT NULL, kunde_id INTEGER, datum TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS code_einloesungen_kern ON code_einloesungen(code, kern);
CREATE INDEX IF NOT EXISTS code_einloesungen_kunde ON code_einloesungen(code, kunde_id);
-- Bewertungen erscheinen seit 2026-11-18 sofort (keine Freigabe mehr); ältere wartende einmalig freischalten
UPDATE bewertungen SET freigegeben = 1 WHERE freigegeben = 0;
-- Widerrufe (Widerrufsbutton, Lenn 2026-11-19): eingegangen → zurueck (Ware da) → erstattet
CREATE TABLE IF NOT EXISTS widerrufe (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nr TEXT NOT NULL,
  positionen TEXT NOT NULL,   -- JSON: sku, name, menge
  grund TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  vorschlag REAL NOT NULL,    -- anteiliger Bruttobetrag der widerrufenen Artikel
  betrag REAL NOT NULL DEFAULT 0,
  datum TEXT NOT NULL, aktualisiert TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS widerrufe_nr ON widerrufe(nr);
-- Newsletter mit Double-Opt-in (Lenn 2026-11-24): offen → bestaetigt → abgemeldet. Nachweis: Wortlaut, Zeitpunkt und IP von Anmeldung und Bestätigung.
-- code: der einmalige Willkommens-Gutschein (DGN-…), bleibt auch nach Abmeldung stehen (nur ein Code je Adresse).
CREATE TABLE IF NOT EXISTS newsletter (
  email TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  quelle TEXT NOT NULL DEFAULT '',
  einwilligung TEXT NOT NULL,
  angemeldet TEXT NOT NULL, anmelde_ip TEXT NOT NULL DEFAULT '',
  bestaetigen_hash TEXT NOT NULL DEFAULT '', bestaetigen_bis INTEGER NOT NULL DEFAULT 0,
  bestaetigt TEXT NOT NULL DEFAULT '', bestaetigt_ip TEXT NOT NULL DEFAULT '',
  abmelde_schluessel TEXT NOT NULL,
  abgemeldet TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL DEFAULT '',
  mail_gesendet TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS newsletter_bestaetigen ON newsletter(bestaetigen_hash);
CREATE UNIQUE INDEX IF NOT EXISTS newsletter_abmelden ON newsletter(abmelde_schluessel);
-- Statistik ohne personenbezogene Daten: je Ereignis nur Zeitpunkt und Art (anmeldung, bestaetigung, abmeldung)
CREATE TABLE IF NOT EXISTS newsletter_ereignisse (id INTEGER PRIMARY KEY AUTOINCREMENT, datum TEXT NOT NULL, art TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS newsletter_ereignisse_datum ON newsletter_ereignisse(datum);
-- Monatlicher Newsletter (Lenn 2026-11-24): Ausgabe + Warteschlange, gedrosselt verschickt (Cron alle 10 Minuten)
CREATE TABLE IF NOT EXISTS newsletter_ausgaben (
  id INTEGER PRIMARY KEY AUTOINCREMENT, betreff TEXT NOT NULL, text TEXT NOT NULL,
  status TEXT NOT NULL,          -- laeuft, fertig, abgebrochen
  empfaenger INTEGER NOT NULL DEFAULT 0, gestartet TEXT NOT NULL, fertig TEXT NOT NULL DEFAULT ''
);
-- Newsletter mit Design (Lenn 2026-12-01): gestaltetes HTML je Ausgabe (optional; {{ABMELDEN}} wird je Empfänger ersetzt)
CREATE TABLE IF NOT EXISTS newsletter_ausgabe_html (ausgabe_id INTEGER PRIMARY KEY, html TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS newsletter_versand (
  ausgabe_id INTEGER NOT NULL, email TEXT NOT NULL, gesendet TEXT NOT NULL DEFAULT '', ergebnis TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (ausgabe_id, email)
);
CREATE INDEX IF NOT EXISTS newsletter_versand_gesendet ON newsletter_versand(gesendet);
-- Bewertungen ohne Konto (Lenn 2026-11-24, ohne E-Mail-Bestätigung): Adresse je Bewertung (nie öffentlich, eine je Produkt) und Tageszähler je IP (gehasht, täglich gelöscht)
CREATE TABLE IF NOT EXISTS bewertung_mail (
  bewertung_id INTEGER PRIMARY KEY, produkt TEXT NOT NULL, email TEXT NOT NULL, erstellt TEXT NOT NULL,
  UNIQUE(produkt, email)
);
CREATE TABLE IF NOT EXISTS bewertung_ip (ip TEXT NOT NULL, tag TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS bewertung_ip_tag ON bewertung_ip(ip, tag);
-- Bestandskunden-Werbung nach § 7 Abs. 3 UWG (Lenn 2026-11-24): nur Käufer mit Hinweis an der Kasse (hinweis_stand), nur ähnliche Produkte (kategorien), gesperrt = Zeitpunkt des Widerspruchs (dauerhaft)
CREATE TABLE IF NOT EXISTS bestandskunden (
  email TEXT PRIMARY KEY, schluessel TEXT NOT NULL, seit TEXT NOT NULL, hinweis_stand TEXT NOT NULL,
  letzte_bestellung TEXT NOT NULL, kategorien TEXT NOT NULL DEFAULT '[]', gesperrt TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS bestandskunden_schluessel ON bestandskunden(schluessel);
CREATE TABLE IF NOT EXISTS newsletter_ausgabe_gruppe (ausgabe_id INTEGER PRIMARY KEY, gruppe TEXT NOT NULL, kategorien TEXT NOT NULL DEFAULT '[]');

-- Eigene Besucherstatistik ohne Cookies (Lenn 2026-11-26): nur Tageszähler, keine IP, keine Kennung
CREATE TABLE IF NOT EXISTS statistik (tag TEXT NOT NULL, ereignis TEXT NOT NULL, quelle TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tag, ereignis, quelle));
-- Warenkorbwert (Lenn 2026-11-29): je Öffnen der Warenkorbseite bzw. Kassenbeginn eine Zeile, nur Tag, Netto-Wert, Artikel; keine Uhrzeit, IP oder Kennung
CREATE TABLE IF NOT EXISTS korbwerte (id INTEGER PRIMARY KEY AUTOINCREMENT, tag TEXT NOT NULL, ereignis TEXT NOT NULL, netto REAL NOT NULL, artikel TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS korbwerte_tag ON korbwerte (tag);

-- Partnerprogramm (Lenn 2026-11-27): 7,5 % auf den vermittelten Warenwert netto. Siehe src/partner.js
-- partner.auszahlung: JSON { art: ueberweisung|paypal, inhaber, iban, paypal, steuer: privat|klein|ust, steuernr }
CREATE TABLE IF NOT EXISTS partner (
  kunde_id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,            -- aktiv, gesperrt, geloescht (Konto gelöscht)
  seit TEXT NOT NULL, bedingungen TEXT NOT NULL, auszahlung TEXT NOT NULL DEFAULT '{}'
);
-- Eine Zeile je vermittelter Bestellung. Eigenkauf: status storniert, betrag 0, grund gesetzt. frei_ab = Versand + 14 Tage
CREATE TABLE IF NOT EXISTS provisionen (
  nr TEXT PRIMARY KEY, partner_id INTEGER NOT NULL, code TEXT NOT NULL,
  basis REAL NOT NULL, satz REAL NOT NULL, betrag REAL NOT NULL,
  status TEXT NOT NULL,            -- vorgemerkt, storniert (verfügbar/gekürzt wird beim Lesen aus Bestellung und Widerrufen berechnet)
  grund TEXT NOT NULL DEFAULT '', datum TEXT NOT NULL, frei_ab TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS provisionen_partner ON provisionen(partner_id);
CREATE TABLE IF NOT EXISTS auszahlungen (
  id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER NOT NULL, betrag REAL NOT NULL,
  ziel TEXT NOT NULL,              -- Auszahlungsdaten zum Zeitpunkt des Antrags (JSON)
  status TEXT NOT NULL,            -- beantragt, ausgezahlt, abgelehnt
  beantragt TEXT NOT NULL, erledigt TEXT NOT NULL DEFAULT '', notiz TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS auszahlungen_partner ON auszahlungen(partner_id);
-- Shop-Guthaben (Lenn 2026-11-27): Partner kann Provision als Gutschein mit 10 % Aufschlag nehmen. Code DGP-…, Euro-Betrag (brutto),
-- auch in Teilen einlösbar (rest), übertragbar. Wird bei Storno einer Bestellung wieder gutgeschrieben.
CREATE TABLE IF NOT EXISTS wertgutscheine (
  code TEXT PRIMARY KEY, partner_id INTEGER, auszahlung_id INTEGER, wert REAL NOT NULL, rest REAL NOT NULL, erstellt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wertgutschein_einloesungen (nr TEXT PRIMARY KEY, code TEXT NOT NULL, betrag REAL NOT NULL, datum TEXT NOT NULL);

-- Aufrufe je Seite (Lenn 2026-12-02): nur Tag, Pfad (eine Seite des Shops) und Anzahl; keine IP, keine Kennung
CREATE TABLE IF NOT EXISTS seitenaufrufe (tag TEXT NOT NULL, pfad TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tag, pfad));

-- Freie Nachrichten an Kunden aus der Verwaltung, z. B. Lieferverzögerung (Lenn 2026-12-11)
CREATE TABLE IF NOT EXISTS nachrichten (id INTEGER PRIMARY KEY AUTOINCREMENT, nr TEXT NOT NULL, datum TEXT NOT NULL, betreff TEXT NOT NULL, text TEXT NOT NULL);
