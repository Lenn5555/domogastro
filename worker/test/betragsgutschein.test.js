import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { d1 } from "./d1.js";
import * as shop from "../src/shop.js";
import KAT from "../src/katalog.json" with { type: "json" };

test("Betrags-Gutschein: 10 € ab 50 €, einmal einlösbar, Storno gibt frei", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-17T10:00:00Z") });
  try {
    const env = { DB: d1(), SITE_URL: "https://domogastro.de", BESTELL_EMAIL: "sales@x.de", ABSENDER: "x", RESEND_API_KEY: "test" };
    globalThis.fetch = async () => ({ ok: true, text: async () => "", json: async () => ({}) });
    const ctx = { waitUntil() {} };
    const teuer = Object.keys(KAT.artikel).find((s) => KAT.artikel[s].p > 100 && !s.startsWith("4870-"));
    const billig = Object.keys(KAT.artikel).find((s) => KAT.artikel[s].p > 5 && KAT.artikel[s].p * 1.19 < 40 && !KAT.artikel[s].sp);
    const g = await shop.verwaltungGutscheinAnlegen(env, { betrag: 10, mindestwert: 50, notiz: "Verzögerung" });
    assert.match(g.code, /^DGE-[0-9A-F]{8}$/);
    assert.deepEqual(await shop.gutscheinPruefen(env, { code: g.code.toLowerCase() }), { code: g.code, betrag: 10, mindestwert: 50, mindest_brutto: true });
    const best = (sku) => shop.bestellen(env, ctx, { agb: true, zahlart: "Vorkasse", modus: "privat", gutschein: g.code,
      kunde: { email: "a@b.de", name: "A B", strasse: "S 1", plz: "12345", ort: "O", land: "DE" }, positionen: [{ sku, menge: 1 }] });
    await assert.rejects(best(billig), /ab 50,00\s€ Bestellwert/);
    const b1 = await best(teuer);
    const z = env.DB.roh.prepare("SELECT kunde, brutto FROM bestellungen WHERE nr = ?").get(b1.nr);
    const k = JSON.parse(z.kunde);
    assert.equal(k.gutschein.betrag, 10);
    assert.equal(k.gutschein.rabatt, 8.4);  // 10 € brutto bei 19 %
    const ohne = Math.round(KAT.artikel[teuer].p * 119) / 100;
    assert.ok(Math.abs(ohne - z.brutto - 10) <= 0.02, `${ohne} - ${z.brutto}`);
    await assert.rejects(best(teuer), /bereits eingelöst/);
    await shop.verwaltungStatus(env, ctx, { nr: b1.nr, status: "storniert", benachrichtigen: false });
    assert.ok((await best(teuer)).nr);
    const liste = (await shop.verwaltungListe(env)).betragsgutscheine;
    assert.equal(liste.length, 1);
    assert.equal(liste[0].notiz, "Verzögerung");
    await assert.rejects(shop.verwaltungGutscheinAnlegen(env, { betrag: 0 }), /zwischen 1 und 500/);
  } finally { mock.timers.reset(); }
});
