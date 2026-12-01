import { test } from "node:test";
import assert from "node:assert/strict";
import LAENDER from "../../daten/laender.json" with { type: "json" };
import { gesamtRechnen } from "../src/steuer.js";

const klein = { a: { p: 100, g: 4, sp: false, el: false }, menge: 1 };
const gross = { a: { p: 1000, g: 60, sp: true, el: true }, menge: 1 };

test("Deutschland: versandkostenfrei, 19 %", () => {
  const r = gesamtRechnen(LAENDER, "DE", [klein], 0, false);
  assert.deepEqual([r.versand, r.satz, r.brutto], [0, 19, 119]);
});
test("Niederlande privat: Paketpreis; mit OSS 21 %, ohne OSS deutsche 19 %", () => {
  const r = gesamtRechnen({ ...LAENDER, oss: true }, "NL", [klein], 0, false);
  assert.equal(r.versand, 19.9); assert.equal(r.art, "OSS"); assert.equal(r.brutto, Math.round(119.9 * 1.21 * 100) / 100);
  const d = gesamtRechnen({ ...LAENDER, oss: false }, "NL", [klein], 0, false);
  assert.equal(d.satz, 19); assert.equal(d.brutto, Math.round(119.9 * 1.19 * 100) / 100);
});
test("feste Versandkosten je Bestellung, egal wie schwer oder wie viele", () => {
  assert.equal(gesamtRechnen(LAENDER, "NL", [{ ...klein, menge: 6 }], 0, false).versand, 19.9);
  const s = gesamtRechnen(LAENDER, "FR", [klein, { ...gross, menge: 3 }], 0, false);
  assert.equal(s.versand, 27.9);
});
test("Unternehmen mit geprüfter USt-IdNr. und Schweiz: 0 %", () => {
  assert.equal(gesamtRechnen(LAENDER, "NL", [klein], 0, true).art, "IG");
  assert.equal(gesamtRechnen(LAENDER, "CH", [klein], 0, false).mwst, 0);
  assert.equal(gesamtRechnen(LAENDER, "DE", [klein], 0, true).satz, 19);
});
test("Speditionsware ins Ausland nur auf Anfrage, in Deutschland normal bestellbar", () => {
  assert.equal(gesamtRechnen(LAENDER, "DE", [klein, gross], 0, false).anfrage.length, 0);
  const fr = gesamtRechnen(LAENDER, "FR", [klein, gross], 0, false);
  assert.equal(fr.anfrage.length, 1); assert.equal(fr.anfrage[0], gross);
  assert.equal(gesamtRechnen(LAENDER, "AT", [klein, gross], 0, false).anfrage.length, 0);  // Österreich wie Deutschland
  assert.equal(gesamtRechnen(LAENDER, "CH", [klein], 0, false).anfrage.length, 0);
});
test("Österreich versandkostenfrei (Lenn 2026-12-01)", () => {
  assert.equal(gesamtRechnen(LAENDER, "AT", [klein], 0, false).versand, 0);
  assert.equal(gesamtRechnen(LAENDER, "FR", [klein], 0, false).versand, 27.9);
});
test("Skyrainbow-Frachtzuschlag nach Österreich je Sendung, nicht in Deutschland", () => {
  const sky = { a: { p: 100, g: 4, sp: false, el: false, zu: { AT: 30 }, ve: 4 }, menge: 5 };
  assert.equal(gesamtRechnen(LAENDER, "AT", [klein, sky], 0, false).versand, 60);
  assert.equal(gesamtRechnen(LAENDER, "DE", [klein, sky], 0, false).versand, 0);
});
