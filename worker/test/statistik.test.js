import { test } from "node:test";
import assert from "node:assert/strict";
import { d1 } from "./d1.js";
import * as st from "../src/statistik.js";

test("Statistik: nur Tageszähler je Ereignis und Quelle, Trichter für 7/30 Tage", async () => {
  const env = { DB: d1() };
  await st.zaehlen(env, "einstieg", "google");
  await st.zaehlen(env, "einstieg", "ads");
  await st.zaehlen(env, "einstieg", "erfunden");          // unbekannte Quelle zählt als direkt
  for (let i = 0; i < 5; i++) await st.zaehlen(env, "seite");
  await st.zaehlen(env, "warenkorb");
  await st.zaehlen(env, "bestellung");
  await assert.rejects(st.zaehlen(env, "hack"), /Unbekannt/);
  const spalten = env.DB.roh.prepare("SELECT * FROM statistik LIMIT 1").get();
  assert.deepEqual(Object.keys(spalten).sort(), ["ereignis", "n", "quelle", "tag"]);   // keine IP, keine Kennung
  const v = await st.verwaltungStatistik(env);
  assert.equal(v.summe[7].einstieg, 3); assert.equal(v.summe[30].seite, 5); assert.equal(v.summe[7].bestellung, 1);
  assert.deepEqual(v.quellen[7], { google: 1, ads: 1, direkt: 1 });
  assert.equal(v.tage.length, 1); assert.equal(v.tage[0].warenkorb, 1);
});

test("Statistik: Warenkorbwert nur bei Warenkorbseite und Kasse, Preise vom Server", async () => {
  const env = { DB: d1() };
  const kat = (await import("../src/katalog.json", { with: { type: "json" } })).default;
  const [s1, s2] = Object.keys(kat.artikel).filter((s) => kat.artikel[s].p).slice(0, 2);
  await st.zaehlen(env, "warenkorb", "", [[s1, 1]]);                       // Klick „in den Warenkorb“: kein Wert
  await st.zaehlen(env, "korbseite", "", [[s1, 2], [s2, 1], ["erfunden", 3], [s2, 500]]);
  await st.zaehlen(env, "kasse", "", [[s1, 1]]);
  await st.zaehlen(env, "kasse", "", "kaputt");
  const zeilen = env.DB.roh.prepare("SELECT * FROM korbwerte").all();
  assert.equal(zeilen.length, 2);
  assert.deepEqual(Object.keys(zeilen[0]).sort(), ["artikel", "ereignis", "id", "netto", "tag"]);   // keine IP, keine Uhrzeit
  const w = st.korbWert([[s1, 2], [s2, 1]]);
  assert.deepEqual(JSON.parse(zeilen[0].artikel), [[s1, 2], [s2, 1]]);
  assert.equal(zeilen[0].netto, w.netto);
  const v = await st.verwaltungStatistik(env);
  assert.equal(v.werte[7].korbseite.anzahl, 1);
  assert.equal(v.werte[30].kasse.anzahl, 1);
  assert.equal(v.summe[7].kasse, 2);
  assert.equal(v.koerbe.length, 2);
  assert.equal(v.koerbe.find((k) => k.ereignis === "korbseite").artikel[0].n, kat.artikel[s1].n);
});

import { stueckpreis } from "../src/steuer.js";
test("Preisaktion: ausgenommene Artikelnummern behalten den vollen Preis", () => {
  const a = { prozent: 15, von: "2026-01-01T00:00:00Z", bis: "2026-12-31T00:00:00Z", ausgenommen: ["4870-"] };
  const t = Date.parse("2026-06-01T00:00:00Z");
  assert.equal(stueckpreis(a, 100, t, "4870-T9"), 100);
  assert.equal(stueckpreis(a, 100, t, "7890-CG90S"), 85);
  assert.equal(stueckpreis(a, 100, t), 85);
});
