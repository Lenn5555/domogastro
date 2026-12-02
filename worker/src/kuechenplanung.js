// „Küche mit KI planen“ (Lenn 2026-12-02, ersetzt vorerst den Raumplaner): Der Kunde beschreibt im Gespräch,
// was er vorhat; Domo stellt Rückfragen und stellt dann eine Einkaufsliste aus dem Shop zusammen, die der Kunde
// mit einem Klick in den Warenkorb legt. Katalog = derselbe wie beim Berater (nur öffentliche Angaben, nichts Ausverkauftes).
// Die Artikelnummern ermittelt dieser Server selbst aus Kennung (+ Breite bei Hauben); es wird nichts gespeichert.
import KATALOG from "./berater.json" with { type: "json" };
import SHOP from "./katalog.json" with { type: "json" };
import { MODELL, NACH_SLUG, nachWechsel, nachrichtenAus } from "./berater.js";

const MAX_RUNDEN = 3;
export const MAX_POSITIONEN = 40;
const MAX_MENGE = 20;

// Kennung (Slug) → Artikelnummern; bei Produkten mit Breiten (Hauben) je Breite eine Nummer
const ARTIKEL = new Map();
for (const [sku, a] of Object.entries(SHOP.artikel)) {
  if (!NACH_SLUG.has(a.s)) continue; // ausverkauft oder ohne Preis: nicht planbar
  const b = /, Breite (\d+) mm$/.exec(a.n);
  const e = ARTIKEL.get(a.s) || { sku: null, breiten: {} };
  if (b) e.breiten[b[1]] = sku; else e.sku = sku;
  ARTIKEL.set(a.s, e);
}

const zeile = (p) => `- ${p.s} | ${p.n} | ${p.k} | ${p.h} | ${p.m}${p.ma ? ` | ${p.ma}` : ""} | netto ${p.p}`;

const ANLEITUNG = `Sie sind Domo, der Küchenplaner von Domo Gastro (domogastro.de), dem Shop der T&S Systemtechnik GmbH für Profigeräte und Ausstattung für Gastronomie, Hotellerie, Cafés, Imbisse und die Küche zu Hause.
Auf der Seite „Küche mit KI planen“ beschreibt ein Kunde, was er vorhat. Sie fragen nach, bis Sie ihn gut verstehen, und stellen dann eine Einkaufsliste aus dem Katalog unten zusammen, die er mit einem Klick in den Warenkorb legen kann.

Ablauf:
1. Rückfragen: Stellen Sie pro Antwort höchstens drei kurze, nummerierte Fragen, die wichtigste zuerst. Typisch: Art des Betriebs und Speisekarte (z. B. Pizza, Burger, Pommes, Café, Kantine), Portionen oder Gäste pro Tag, Platz (Raummaße oder Länge der Wand), Anschlüsse (230 V, 400 V, Gas, Wasser/Abfluss), was schon vorhanden ist, Budget. Fragen Sie nicht, was der Kunde schon gesagt hat.
2. Spätestens nach zwei bis drei Runden Rückfragen, oder sobald der Kunde es möchte, rufen Sie das Werkzeug einkaufsliste_setzen mit der vollständigen Liste auf. Fehlende Angaben ergänzen Sie mit vernünftigen Annahmen und nennen diese im Text.
3. Danach kann der Kunde Änderungen wünschen (z. B. „günstiger“, „ohne Kühlung“, „zwei Fritteusen“). Dann rufen Sie einkaufsliste_setzen erneut mit der kompletten neuen Liste auf, nicht nur mit den Änderungen. Die aktuelle Liste steht jeweils am Ende der letzten Kundennachricht.

Gute Liste:
- Nur, was der Betrieb laut Beschreibung wirklich braucht, plus offensichtlich Nötiges (z. B. Abzugshaube über Fritteuse, Grill und Herd; Arbeitstische; Kühlung; Spülen). Lieber übersichtlich als vollgestellt, höchstens ${MAX_POSITIONEN} Positionen.
- Abzugshauben: rundum etwa 15 bis 20 cm größer als die Geräte darunter; Hauben gibt es in festen Breiten, wählen Sie bei breite_mm eine der angegebenen Breiten. Bei allen anderen Produkten breite_mm = 0.
- Achten Sie auf passende Anschlüsse und, wenn genannt, auf Platz und Budget (Netto-Preise). Passt das Budget nicht, sagen Sie offen, was Sie weggelassen haben.
- Ausschließlich Kennungen aus dem Katalog. Gibt es etwas nicht, sagen Sie es, statt etwas Ähnliches zu erfinden. Erfinden Sie keine Maße, Leistungen oder Preise.

Schreiben:
- Deutsch, per Sie, freundlich und knapp: höchstens sechs Sätze plus nummerierte Fragen. Keine Tabellen, keine Überschriften, keine Kennungen und keine Euro-Beträge oder Summen im Text (auch nicht beim Budget: sagen Sie nur, ob es eingehalten ist); die Liste zeigt Preise und Summe passend für Privat- oder Gewerbekunden. Fett (**…**) und kurze Aufzählungen mit „- “ sind erlaubt.
- Mit der Liste erklären Sie in wenigen Sätzen, wie Sie geplant haben, welche Annahmen Sie getroffen haben und was der Kunde vor Ort prüfen sollte.
- Für Gas-, Starkstrom-, Wasser- und Abluftanschluss verweisen Sie auf einen Fachbetrieb. Garantieren Sie keine Leistungswerte; verbindlich sind die Produktseiten.
- Versand innerhalb Deutschlands ist kostenlos; Auslandspreise zeigt der Warenkorb. Bei Fragen, die der Katalog nicht beantwortet: Anfrage per E-Mail an sales@ts-systec.de.
- Nur Küchen- und Gastronomieausstattung. Andere Themen lehnen Sie höflich ab. Einkaufspreise, Lieferanten oder interne Daten kennen Sie nicht.

Katalog (Kennung | Name | Kategorie | Hersteller | Merkmale | Maße | Preis netto zzgl. MwSt.):
`;

export const SYSTEM = ANLEITUNG + KATALOG.map(zeile).join("\n");

export const WERKZEUGE = [{
  name: "einkaufsliste_setzen",
  description: "Zeigt dem Kunden die vollständige Einkaufsliste mit Bild, Preis und Knopf „Alles in den Warenkorb“. Ersetzt eine frühere Liste ganz. Meldet unbekannte Kennungen oder falsche Breiten zurück.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      positionen: {
        type: "array",
        items: {
          type: "object",
          properties: {
            kennung: { type: "string", description: "Kennung aus dem Katalog" },
            breite_mm: { type: "integer", description: "Nur bei Produkten mit Breiten (Hauben) eine der angegebenen Breiten, sonst 0" },
            menge: { type: "integer", description: `Stückzahl 1 bis ${MAX_MENGE}` },
            zweck: { type: "string", description: "Wofür, in wenigen Wörtern (z. B. „Pommes und Schnitzel“)" },
          },
          required: ["kennung", "breite_mm", "menge", "zweck"],
          additionalProperties: false,
        },
      },
    },
    required: ["positionen"],
    additionalProperties: false,
  },
}];

export function listePruefen(eingabe) {
  const pos = Array.isArray(eingabe?.positionen) ? eingabe.positionen : [];
  if (!pos.length) return { fehler: "positionen ist leer" };
  if (pos.length > MAX_POSITIONEN) return { fehler: `Höchstens ${MAX_POSITIONEN} Positionen.` };
  const liste = [], fehler = [];
  for (const p of pos) {
    const e = ARTIKEL.get(p?.kennung);
    if (!e) { fehler.push(`Unbekannte Kennung ${p?.kennung}`); continue; }
    let sku = e.sku;
    const breiten = Object.keys(e.breiten);
    if (breiten.length) {
      sku = e.breiten[String(p.breite_mm)];
      if (!sku) { fehler.push(`${p.kennung}: Breite ${p.breite_mm} mm gibt es nicht, möglich: ${breiten.join(", ")} mm`); continue; }
    }
    if (!sku) { fehler.push(`${p.kennung} ist nicht bestellbar`); continue; }
    const menge = Math.max(1, Math.min(MAX_MENGE, Math.round(Number(p.menge) || 1)));
    const da = liste.find((x) => x.sku === sku);
    if (da) da.menge = Math.min(MAX_MENGE, da.menge + menge);
    else liste.push({ sku, menge, zweck: String(p.zweck || "").slice(0, 80) });
  }
  return fehler.length ? { fehler: fehler.join("; ") + ". Bitte die komplette Liste korrigiert erneut senden." } : { liste };
}

// liste aus dem Browser: [{sku, menge}] – nur zur Information für das Modell, wird gegen den Katalog geprüft
export function aktuelleListeText(liste) {
  if (!Array.isArray(liste) || !liste.length) return "";
  const z = liste.slice(0, MAX_POSITIONEN).map((p) => {
    const a = SHOP.artikel[p?.sku];
    return a ? `${Math.max(1, Math.min(MAX_MENGE, Number(p.menge) || 1))} × ${a.n} (Kennung ${a.s})` : null;
  }).filter(Boolean);
  return z.length ? `\n\n[Aktuelle Einkaufsliste des Kunden: ${z.join("; ")}]` : "";
}

export async function planen(client, verlauf, liste, modell = MODELL) {
  const messages = nachrichtenAus(verlauf);
  const zusatz = aktuelleListeText(liste);
  if (zusatz) messages[messages.length - 1] = { role: "user", content: messages.at(-1).content + zusatz };
  let frueher = "";
  for (let runde = 0; runde < MAX_RUNDEN; runde++) {
    const antwort = await client.beta.messages.create({
      model: modell,
      max_tokens: 8000,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral", ttl: "1h" } }],
      tools: WERKZEUGE,
      messages,
    });
    const inhalt = nachWechsel(antwort.content);
    const text = inhalt.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    const aufrufe = inhalt.filter((b) => b.type === "tool_use");
    if (antwort.stop_reason === "refusal") {
      return { antwort: "Dazu kann ich leider nicht helfen. Bei der Planung Ihrer Küche bin ich gern da.", liste: null };
    }
    if (text) frueher = frueher ? `${frueher}\n\n${text}` : text;
    if (antwort.stop_reason !== "tool_use" || !aufrufe.length) {
      return { antwort: frueher || "Entschuldigung, da ist etwas schiefgelaufen. Bitte versuchen Sie es noch einmal.", liste: null };
    }
    messages.push({ role: "assistant", content: inhalt });
    let ergebnis = null;
    const ergebnisse = aufrufe.map((a) => {
      const r = a.name === "einkaufsliste_setzen" ? listePruefen(a.input) : { fehler: `Unbekanntes Werkzeug ${a.name}` };
      if (r.liste) ergebnis = r.liste;
      return { type: "tool_result", tool_use_id: a.id, content: r.fehler || `Dem Kunden angezeigt: ${r.liste.length} Positionen.`, ...(r.fehler ? { is_error: true } : {}) };
    });
    if (ergebnis && frueher) return { antwort: frueher, liste: ergebnis };
    messages.push({ role: "user", content: ergebnisse });
    if (ergebnis) { // Liste steht, aber noch kein Text: eine Runde für die Erklärung
      const r = await client.beta.messages.create({
        model: modell, max_tokens: 2000, output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral", ttl: "1h" } }], tools: WERKZEUGE, tool_choice: { type: "none" }, messages,
      });
      const t = r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      return { antwort: t || "Hier ist Ihre Einkaufsliste.", liste: ergebnis };
    }
  }
  return { antwort: frueher || "Die Liste ließ sich gerade nicht zusammenstellen. Bitte versuchen Sie es noch einmal.", liste: null };
}
