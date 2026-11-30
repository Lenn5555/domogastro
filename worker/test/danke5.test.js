import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { d1 } from "./d1.js";
import * as shop from "../src/shop.js";
import KAT from "../src/katalog.json" with { type: "json" };

test("DANKE5: 5 % einmal je Kunde, Storno gibt frei, abgelaufen nach 2027", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-05T10:00:00Z") });
  try {
    const env = { DB: d1(), SITE_URL: "https://domogastro.de", BESTELL_EMAIL: "sales@x.de", ABSENDER: "x", RESEND_API_KEY: "test" };
    globalThis.fetch = async () => ({ ok: true, text: async () => "", json: async () => ({}) });
    const ctx = { waitUntil() {} };
    const sku = Object.keys(KAT.artikel).find((s) => KAT.artikel[s].p > 100 && !s.startsWith("4870-"));
    const best = (mail, kunde) => shop.bestellen(env, ctx, { agb: true, zahlart: "Vorkasse", modus: "privat", gutschein: "danke5",
      kunde: { email: mail, name: "A B", strasse: "S 1", plz: "12345", ort: "O", land: "DE" }, positionen: [{ sku, menge: 1 }] }, kunde);
    assert.deepEqual(await shop.gutscheinPruefen(env, { code: "Danke5" }), { code: "DANKE5", prozent: 5 });
    const b1 = await best("Max.Muster@gmail.com");
    const k1 = JSON.parse(env.DB.roh.prepare("SELECT kunde FROM bestellungen WHERE nr = ?").get(b1.nr).kunde);
    assert.equal(k1.gutschein.code, "DANKE5");
    assert.equal(k1.gutschein.rabatt, Math.round(KAT.artikel[sku].p * 5) / 100);
    await assert.rejects(best("maxmuster+shop@googlemail.com"), /bereits eingelöst/);  // gleicher Adresskern
    const b2 = await best("anders@x.de");
    assert.ok(b2.nr);
    // Storno gibt die Einlösung frei
    await shop.verwaltungStatus(env, ctx, { nr: b1.nr, status: "storniert", benachrichtigen: false });
    assert.ok((await best("max.muster@gmail.com")).nr);
    const st = (await shop.verwaltungListe(env)).mehrfach_codes.DANKE5;
    assert.equal(st.alle.anzahl, 2);  // b2 + neue Bestellung, die stornierte zählt nicht
    mock.timers.setTime(Date.parse("2028-01-01T00:00:00Z"));
    await assert.rejects(shop.gutscheinPruefen(env, { code: "DANKE5" }), /abgelaufen/);
  } finally { mock.timers.reset(); }
});
