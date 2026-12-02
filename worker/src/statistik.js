// Eigene Besucherstatistik (Lenn 2026-11-26): ohne Cookies, ohne Einwilligung, ohne IP oder Kennung.
// Gespeichert werden nur Tageszähler je Ereignis und Quelle, z. B. „2026-11-26 · einstieg · google · 12“.
// Lenn 2026-11-29: zusätzlich Warenkorbwert. Beim Öffnen der Warenkorbseite („korbseite“) und beim Beginn der Kasse
// speichern wir je Ereignis eine Zeile mit Tag, Netto-Warenwert und Artikeln – ohne Uhrzeit, IP oder Kennung.
import { Fehler } from "./hilfe.js";
import KATALOG from "./katalog.json" with { type: "json" };
import AKTION from "../../daten/aktion.json" with { type: "json" };
import { stueckpreis } from "./steuer.js";
import SEITEN_LISTE from "./seiten.json" with { type: "json" };

// Lenn 2026-12-02: Aufrufe je Seite (nur Seiten, die es im Shop gibt; Tageszähler ohne Kennung)
const SEITEN = new Set(SEITEN_LISTE);
export function seitePruefen(p) {
  const pfad = String(p || "").split(/[?#]/)[0].slice(0, 200);
  const mitStrich = pfad.endsWith("/") ? pfad : pfad + "/";
  return SEITEN.has(pfad) ? pfad : SEITEN.has(mitStrich) ? mitStrich : null;
}
export function bereich(pfad) {
  if (pfad === "/") return "Startseite";
  const teil = pfad.split("/")[1];
  return { produkt: "Produktseiten", marke: "Markenseiten", raumplaner: "Raumplaner", ratgeber: "Ratgeber", stellfuesse: "Stellfüße" }[teil]
    || (KATEGORIE_SLUGS.has(teil) ? "Kategorien" : "Sonstige Seiten");
}
const KATEGORIE_SLUGS = new Set(SEITEN_LISTE.filter((p) => /^\/[^/]+\/$/.test(p)).map((p) => p.split("/")[1])
  .filter((s) => !["raumplaner", "stellfuesse", "newsletter", "karriere", "impressum", "datenschutz", "agb", "widerruf", "versand", "kontakt", "entsorgung", "partnerprogramm"].includes(s)));

export const EREIGNISSE = ["seite", "einstieg", "produkt", "warenkorb", "korbseite", "kasse", "bestellung"];
export const MIT_WERT = ["korbseite", "kasse"];
export const QUELLEN = ["ads", "google", "andere", "direkt"];

// Tag in deutscher Zeit, damit ein Abendbesuch nicht im nächsten Tag landet
export function tag(d = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(d);
}

// Warenkorb aus dem Browser: [[sku, menge], …]. Preise nur aus dem Katalog des Servers; Unbekanntes fällt weg.
export function korbWert(korb, jetzt = Date.now()) {
  if (!Array.isArray(korb)) return null;
  const artikel = [];
  let netto = 0;
  for (const z of korb.slice(0, 50)) {
    const sku = String(Array.isArray(z) ? z[0] : "").slice(0, 40), menge = parseInt(Array.isArray(z) ? z[1] : 0, 10);
    const a = KATALOG.artikel[sku];
    if (!a || !a.p || !(menge >= 1 && menge <= 99)) continue;
    netto += stueckpreis(AKTION, a.p, jetzt, sku) * menge;
    artikel.push([sku, menge]);
  }
  return artikel.length ? { netto: Math.round(netto * 100) / 100, artikel } : null;
}

export async function zaehlen(env, ereignis, quelle = "", korb = null, pfad = "") {
  if (!EREIGNISSE.includes(ereignis)) throw new Fehler("Unbekanntes Ereignis.");
  const q = QUELLEN.includes(quelle) ? quelle : "";
  const heute = tag();
  await env.DB.prepare(`INSERT INTO statistik (tag, ereignis, quelle, n) VALUES (?, ?, ?, 1)
    ON CONFLICT(tag, ereignis, quelle) DO UPDATE SET n = n + 1`).bind(heute, ereignis, q).run();
  const seite = ereignis === "seite" ? seitePruefen(pfad) : null;
  if (seite) await env.DB.prepare(`INSERT INTO seitenaufrufe (tag, pfad, n) VALUES (?, ?, 1)
    ON CONFLICT(tag, pfad) DO UPDATE SET n = n + 1`).bind(heute, seite).run();
  const w = MIT_WERT.includes(ereignis) ? korbWert(korb) : null;
  if (w) await env.DB.prepare("INSERT INTO korbwerte (tag, ereignis, netto, artikel) VALUES (?, ?, ?, ?)").bind(heute, ereignis, w.netto, JSON.stringify(w.artikel)).run();
  return { ok: true };
}

// Für /verwaltung/: Summen für 7 und 30 Tage, Einstiege nach Quelle und die Tage einzeln (neueste zuerst)
export async function verwaltungStatistik(env) {
  const ab30 = tag(new Date(Date.now() - 29 * 864e5)), ab7 = tag(new Date(Date.now() - 6 * 864e5));
  const r = (await env.DB.prepare("SELECT tag, ereignis, quelle, n FROM statistik WHERE tag >= ? ORDER BY tag DESC").bind(ab30).all()).results;
  const leer = () => Object.fromEntries(EREIGNISSE.map((e) => [e, 0]));
  const summe = { 7: leer(), 30: leer() }, quellen = { 7: {}, 30: {} }, tage = {};
  for (const z of r) {
    for (const t of [7, 30]) {
      if (t === 7 && z.tag < ab7) continue;
      summe[t][z.ereignis] = (summe[t][z.ereignis] || 0) + z.n;
      if (z.ereignis === "einstieg") quellen[t][z.quelle || "direkt"] = (quellen[t][z.quelle || "direkt"] || 0) + z.n;
    }
    (tage[z.tag] ||= { tag: z.tag, ...leer() })[z.ereignis] += z.n;
  }
  // Warenkorbwerte: Anzahl, Summe und Schnitt je Ereignis für 7/30 Tage, dazu die einzelnen Körbe (neueste zuerst)
  const kw = (await env.DB.prepare("SELECT id, tag, ereignis, netto, artikel FROM korbwerte WHERE tag >= ? ORDER BY tag DESC, id DESC").bind(ab30).all()).results;
  const werte = { 7: {}, 30: {} };
  for (const t of [7, 30]) for (const e of MIT_WERT) {
    const l = kw.filter((z) => z.ereignis === e && (t === 30 || z.tag >= ab7));
    const s = Math.round(l.reduce((a, z) => a + z.netto, 0) * 100) / 100;
    werte[t][e] = { anzahl: l.length, summe: s, schnitt: l.length ? Math.round(s / l.length * 100) / 100 : 0 };
  }
  const koerbe = kw.slice(0, 300).map((z) => ({ tag: z.tag, ereignis: z.ereignis, netto: z.netto,
    artikel: JSON.parse(z.artikel).map(([sku, menge]) => ({ sku, menge, n: KATALOG.artikel[sku]?.n || sku })) }));
  // Aufrufe je Seite (7/30 Tage) und zusammengefasst nach Bereich
  const sa = (await env.DB.prepare("SELECT tag, pfad, n FROM seitenaufrufe WHERE tag >= ?").bind(ab30).all()).results;
  const jeSeite = {}, jeBereich = {};
  for (const z of sa) {
    const s = (jeSeite[z.pfad] ||= { pfad: z.pfad, bereich: bereich(z.pfad), 7: 0, 30: 0 });
    const b = (jeBereich[s.bereich] ||= { bereich: s.bereich, 7: 0, 30: 0, seiten: new Set() });
    s[30] += z.n; b[30] += z.n; b.seiten.add(z.pfad);
    if (z.tag >= ab7) { s[7] += z.n; b[7] += z.n; }
  }
  const produktName = Object.fromEntries(Object.values(KATALOG.artikel).map((a) => [a.s, a.n.replace(/, Breite \d+ mm$/, "")]));
  const seiten = Object.values(jeSeite).sort((a, b) => b[30] - a[30]).slice(0, 500)
    .map((s) => ({ ...s, name: s.pfad.startsWith("/produkt/") ? produktName[s.pfad.split("/")[2]] || "" : "" }));
  const bereiche = Object.values(jeBereich).sort((a, b) => b[30] - a[30]).map((b) => ({ ...b, seiten: b.seiten.size }));
  return { summe, quellen, tage: Object.values(tage), werte, koerbe, seiten, bereiche, seitenAb: sa.length ? sa.reduce((a, z) => (z.tag < a ? z.tag : a), sa[0].tag) : null };
}

export async function aufraeumen(env) {
  // Zähler älter als zwei Jahre braucht niemand mehr
  const grenze = tag(new Date(Date.now() - 730 * 864e5));
  await env.DB.prepare("DELETE FROM statistik WHERE tag < ?").bind(grenze).run();
  await env.DB.prepare("DELETE FROM korbwerte WHERE tag < ?").bind(grenze).run();
  await env.DB.prepare("DELETE FROM seitenaufrufe WHERE tag < ?").bind(grenze).run();
}
