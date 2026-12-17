// Versandkosten und Umsatzsteuer je Lieferland (Lenn 2026-11-19). Reine Rechnung ohne Abhängigkeiten:
// Der Server nutzt diese Datei direkt, build_site.py baut daraus seite/rechnen.js für den Browser. So rechnen beide gleich.
// cfg = daten/laender.json; pos = [{ a: { p: netto je Stück, g: geschätzte kg, sp: Spedition, el: Elektrogerät }, menge }]
export function r2(x) { return Math.round(x * 100) / 100; }

export function landVon(cfg, c) {
  for (var i = 0; i < cfg.laender.length; i++) if (cfg.laender[i].c === c) return cfg.laender[i];
  return null;
}

// Versand: Deutschland kostenlos. Ausland: ein fester Preis je Bestellung und Zone, unabhängig von Gewicht und Menge (Lenn 2026-11-20)
// (Lenn 2026-11-19: keine Speditionspauschale; höhere tatsächliche Kosten fordern wir vor dem Versand gesondert an).
// Zuschlag: einzelne Artikel (Skyrainbow) kosten in manche Länder mehr Fracht, a.zu = { Land: Betrag je Sendung }, a.ve = Stück je Sendung
export function versandRechnen(cfg, land, pos) {
  if (!land) return { versand: 0, pakete: 0, zuschlag: 0 };
  var zuschlag = r2((pos || []).reduce(function (s, p) {
    var z = p.a.zu && p.a.zu[land.c];
    return z ? s + z * Math.ceil(p.menge / (p.a.ve || 1)) : s;
  }, 0));
  if (!land.zone) return { versand: zuschlag, pakete: 0, zuschlag: zuschlag };
  var z = cfg.zonen[land.zone];
  return { versand: r2(z.paket + zuschlag), pakete: 1, zuschlag: zuschlag };
}

// Steuerart: DE (19 %), OSS (Satz des Lieferlands an Privat), IG (steuerfreie innergemeinschaftliche Lieferung an Unternehmen
// mit gültiger USt-IdNr.), AUSFUHR (Schweiz/Liechtenstein, steuerfrei; Einfuhrabgaben zahlt der Empfänger)
export function steuerArt(cfg, land, ustidGueltig) {
  if (!land || land.c === "DE") return { art: "DE", satz: 19 };
  if (!land.eu) return { art: "AUSFUHR", satz: 0 };
  if (ustidGueltig) return { art: "IG", satz: 0 };
  return cfg.oss ? { art: "OSS", satz: land.mwst } : { art: "DE", satz: 19 };
}

// Preisaktion (z. B. Black Week, Lenn 2026-11-20): daten/aktion.json { name, prozent, von, bis } (ISO-Zeiten).
// Gilt nur im Zeitraum, für alle Artikel, auf den Netto-Stückpreis (nicht auf Versand). jetzt = Millisekunden.
export function aktionAktiv(aktion, jetzt) {
  if (!aktion || !aktion.prozent) return null;
  var t = jetzt == null ? Date.now() : jetzt;
  return t >= Date.parse(aktion.von) && t <= Date.parse(aktion.bis) ? aktion : null;
}
// ausgenommen: Artikelnummern bzw. Anfänge davon, für die die Aktion nicht gilt (Lenn 2026-11-30: Serviceroboter 4870-)
export function ausgenommen(aktion, sku) {
  return !!(aktion && sku && (aktion.ausgenommen || []).some(function (x) { return String(sku).indexOf(x) === 0; }));
}
export function stueckpreis(aktion, netto, jetzt, sku) {
  var a = aktionAktiv(aktion, jetzt);
  return a && !ausgenommen(a, sku) ? r2(netto * (100 - a.prozent) / 100) : netto;
}

export function gesamtRechnen(cfg, landCode, pos, prozent, ustidGueltig, aktion, jetzt) {
  var land = landVon(cfg, landCode || "DE");
  var warenwert = r2(pos.reduce(function (s, p) { return s + stueckpreis(aktion, p.a.p, jetzt, p.sku) * p.menge; }, 0));
  var v = versandRechnen(cfg, land, pos);
  var st = steuerArt(cfg, land, ustidGueltig);
  // prozent: Zahl (Prozent-Gutschein) oder { betrag } (Betrags-Gutschein, Euro inkl. MwSt; ohne MwSt-Pflicht = Euro netto)
  var rabatt = prozent && typeof prozent === "object"
    ? r2(Math.min(warenwert, prozent.betrag / (1 + st.satz / 100)))
    : r2(warenwert * (prozent || 0) / 100);
  var netto = r2(warenwert - rabatt + v.versand);
  var mwst = r2(netto * st.satz / 100);
  var gesperrt = land && !land.elektro ? pos.filter(function (p) { return p.a.el; }) : [];
  // Speditionsware ins Ausland nur auf Anfrage (Lenn 2026-12-01: Palettenfracht 80–177 € passt nicht in die Pauschale)
  var anfrage = land && land.c !== "DE" && !land.spedition ? pos.filter(function (p) { return p.a.sp; }) : [];
  return { land: land, warenwert: warenwert, rabatt: rabatt, versand: v.versand, pakete: v.pakete,
    art: st.art, satz: st.satz, netto: netto, mwst: mwst, brutto: r2(netto + mwst), gesperrt: gesperrt, anfrage: anfrage, zuschlag: v.zuschlag };
}
