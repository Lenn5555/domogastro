import { test } from "node:test";
import assert from "node:assert/strict";
import { planen, listePruefen, aktuelleListeText, SYSTEM } from "../src/kuechenplanung.js";
import SHOP from "../src/katalog.json" with { type: "json" };
import { NACH_SLUG } from "../src/berater.js";

// ein Produkt ohne Breiten und eine Haube mit Breiten aus dem echten Katalog
const eintraege = Object.entries(SHOP.artikel).filter(([, a]) => NACH_SLUG.has(a.s));
const [einfachSku, einfach] = eintraege.find(([, a]) => !/, Breite \d+ mm$/.test(a.n) && !eintraege.some(([, b]) => b.s === a.s && /, Breite/.test(b.n)));
const [haubeSku, haube] = eintraege.find(([, a]) => /, Breite \d+ mm$/.test(a.n));
const haubeBreite = Number(/, Breite (\d+) mm$/.exec(haube.n)[1]);

function client(antworten) {
  const anfragen = [];
  return { anfragen, beta: { messages: { create: async (x) => { anfragen.push(structuredClone(x)); return antworten.shift(); } } } };
}

test("Systemtext enthält Katalog ohne Einkaufspreise", () => {
  assert.ok(SYSTEM.includes(einfach.s));
  assert.doesNotMatch(SYSTEM.split("Katalog (")[1], /einkauf|EK-Preis|marge/i);
});

test("listePruefen: Kennung + Breite → Artikelnummer, Mengen zusammengefasst und begrenzt", () => {
  const r = listePruefen({ positionen: [
    { kennung: einfach.s, breite_mm: 0, menge: 2, zweck: "a" },
    { kennung: einfach.s, breite_mm: 0, menge: 50, zweck: "a" },
    { kennung: haube.s, breite_mm: haubeBreite, menge: 1, zweck: "Haube" },
  ] });
  assert.deepEqual(r.liste.map((x) => [x.sku, x.menge]), [[einfachSku, 20], [haubeSku, 1]]);
});

test("listePruefen: falsche Breite und unbekannte Kennung sind Fehler", () => {
  assert.match(listePruefen({ positionen: [{ kennung: haube.s, breite_mm: 1, menge: 1, zweck: "" }] }).fehler, /möglich/);
  assert.match(listePruefen({ positionen: [{ kennung: "erfunden", breite_mm: 0, menge: 1, zweck: "" }] }).fehler, /Unbekannte/);
});

test("aktuelle Liste wird an die letzte Kundennachricht gehängt", async () => {
  const c = client([{ stop_reason: "end_turn", content: [{ type: "text", text: "1. Wie viele Gäste?" }] }]);
  const r = await planen(c, [{ rolle: "kunde", text: "Imbiss" }], [{ sku: einfachSku, menge: 3 }]);
  assert.deepEqual(r, { antwort: "1. Wie viele Gäste?", liste: null });
  assert.match(c.anfragen[0].messages[0].content, new RegExp(`3 × .*Kennung ${einfach.s}`));
  assert.equal(aktuelleListeText([{ sku: "gibt-es-nicht", menge: 1 }]), "");
});

test("planen: Fehler im Werkzeug → Korrekturrunde, dann Liste mit Text", async () => {
  const c = client([
    { stop_reason: "tool_use", content: [{ type: "text", text: "So habe ich geplant." }, { type: "tool_use", id: "t1", name: "einkaufsliste_setzen", input: { positionen: [{ kennung: "erfunden", breite_mm: 0, menge: 1, zweck: "" }] } }] },
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t2", name: "einkaufsliste_setzen", input: { positionen: [{ kennung: einfach.s, breite_mm: 0, menge: 1, zweck: "x" }] } }] },
  ]);
  const r = await planen(c, [{ rolle: "kunde", text: "los" }], []);
  assert.equal(c.anfragen[1].messages.at(-1).content[0].is_error, true);
  assert.equal(r.antwort, "So habe ich geplant.");
  assert.deepEqual(r.liste, [{ sku: einfachSku, menge: 1, zweck: "x" }]);
});
