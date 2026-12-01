// Newsletter mit Double-Opt-in (Lenn 2026-11-24): Anmeldung zählt erst nach Klick auf den Bestätigungslink.
// Nachweis (§ 7 Abs. 2 UWG, Art. 7 Abs. 1 DSGVO): Zeitpunkt und IP von Anmeldung und Bestätigung sowie der Wortlaut der Einwilligung.
// Nach der ersten Bestätigung einmalig ein persönlicher Code DGN-… (nur einer je Mailadresse, auch nach Ab- und Wiederanmeldung).
// Einen Dienst für den eigentlichen Newsletter-Versand gibt es noch nicht; die Verwaltung exportiert die bestätigten Adressen als CSV.
import NL from "../../daten/newsletter.json" with { type: "json" };
import AKTION from "../../daten/aktion.json" with { type: "json" };
import { Fehler, text, email, jetzt, zufall, sha256 } from "./hilfe.js";
import { senden } from "./mail.js";
import { aktionAktiv } from "./steuer.js";
import KATALOG from "./katalog.json" with { type: "json" };

export const PRAEFIX = "DGN-";
// § 7 Abs. 3 UWG: ab diesem Stand steht an der Kasse der Hinweis auf Werbung zu ähnlichen Produkten. Nur Bestellungen ab hier zählen.
export const WERBEHINWEIS_STAND = "2026-11-24";
const TAG = 86400000;
const LINK_GUELTIG = 7 * TAG;          // Bestätigungslink
const ERNEUT_FRUEHESTENS = 10 * 60000; // gleiche Adresse: höchstens alle 10 Minuten eine Bestätigungsmail
const ZEICHEN = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const codeZufall = (n = 8) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => ZEICHEN[x % ZEICHEN.length]).join("");
const euroText = (x) => x.toFixed(2).replace(".", ",") + " €";

export const mindestwert = () => Number(NL.mindestwert_netto) || 0;

// Für die Kasse: Code aus dem Newsletter, aber Warenwert zu niedrig?
export function mindestwertFehler(code, warenwert) {
  const m = mindestwert();
  if (!String(code).startsWith(PRAEFIX) || !m || warenwert >= m) return "";
  return `Der Newsletter-Gutschein gilt ab ${euroText(m)} Warenwert (netto). Es fehlen noch ${euroText(Math.round((m - warenwert) * 100) / 100)}.`;
}

function abmeldeLink(env, s) { return `${env.SITE_URL}/newsletter/?abmelden=${s}`; }
async function ereignis(env, art) {
  await env.DB.prepare("INSERT INTO newsletter_ereignisse (datum, art) VALUES (?, ?)").bind(jetzt(), art).run();
}

function kopf(env, s, api = env.API_URL) {
  // RFC 8058: Mailprogramme zeigen „Abmelden“ und melden mit einem Klick direkt beim Server ab
  return { "List-Unsubscribe": `<${api}/newsletter/ein-klick?s=${s}>, <mailto:${env.BESTELL_EMAIL}?subject=Newsletter%20abmelden>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}
const fuss = (env, s) => `\n\n—\nSie möchten keine E-Mails mehr von uns? Abmelden mit einem Klick: ${abmeldeLink(env, s)}`;

export function bestaetigungsmail(env, token, s) {
  return `Guten Tag,

Sie (oder jemand mit Ihrer E-Mail-Adresse) möchten den Newsletter von Domo Gastro erhalten. Bitte bestätigen Sie das mit einem Klick:

${env.SITE_URL}/newsletter/?bestaetigen=${token}

Erst nach der Bestätigung tragen wir Sie ein und schicken Ihnen Ihren persönlichen ${NL.prozent}-%-Gutscheincode. Der Link gilt 7 Tage.

Sie haben sich nicht angemeldet? Dann ignorieren Sie diese E-Mail einfach; Sie bekommen dann keine weiteren E-Mails von uns.

Freundliche Grüße
Ihr Domo-Gastro-Team${fuss(env, s)}`;
}

export function codemail(env, code, s, jetztMs = Date.now()) {
  const a = aktionAktiv(AKTION, jetztMs);
  const m = mindestwert();
  return `Guten Tag,

danke für Ihre Anmeldung! Ab jetzt bekommen Sie von uns Angebote, Neuheiten und Tipps rund um Gastronomie-Ausstattung, ${NL.haeufigkeit}.

Ihr persönlicher Willkommensrabatt: ${NL.prozent} % auf Ihre nächste Bestellung
Gutscheincode: ${code}

So lösen Sie ihn ein: Geben Sie den Code im Warenkorb unter „Gutscheincode“ ein. Er gilt einmal, für den gesamten Warenwert einer Bestellung${m ? ` ab ${euroText(m)} Warenwert (netto)` : ""}, und ist nicht mit anderen Gutscheinen oder laufenden Rabattaktionen kombinierbar. Eine Barauszahlung ist nicht möglich.${a ? `\n\nGerade läuft unsere Aktion „${a.name}“ mit ${a.prozent} % auf alles. Ihr Code ist ab ${a.bis_text ? `dem Ende der Aktion (${a.bis_text})` : "dem Ende der Aktion"} einlösbar und verfällt nicht.` : ""}

Zum Shop: ${env.SITE_URL}/

Freundliche Grüße
Ihr Domo-Gastro-Team${fuss(env, s)}`;
}

// quelle: "fuss" (Feld unten auf jeder Seite) oder "kasse" (Häkchen beim Bestellen). api: öffentliche Adresse dieses Servers (für den Ein-Klick-Abmeldelink)
export async function anmelden(env, d, { ip = "", quelle = "fuss", api = "" } = {}) {
  if (d?.einwilligung !== true) throw new Fehler("Bitte bestätigen Sie, dass Sie den Newsletter erhalten möchten.");
  const mail = email(d.email);
  const q = ["kasse", "bewertung"].includes(quelle) ? quelle : "fuss";
  const z = await env.DB.prepare("SELECT * FROM newsletter WHERE email = ?").bind(mail).first();
  // Gleiche Antwort in jedem Fall: Ob jemand schon eingetragen ist, verraten wir nicht.
  const antwort = { ok: true };
  if (z?.status === "bestaetigt") return antwort;
  if (z?.status === "offen" && Date.now() - Date.parse(z.angemeldet) < ERNEUT_FRUEHESTENS) return antwort;
  const token = zufall(24), s = z?.abmelde_schluessel || zufall(16), t = jetzt();
  await env.DB.prepare(`INSERT INTO newsletter (email, status, quelle, einwilligung, angemeldet, anmelde_ip, bestaetigen_hash, bestaetigen_bis, abmelde_schluessel)
      VALUES (?1, 'offen', ?2, ?3, ?4, ?5, ?6, ?7, ?8)
    ON CONFLICT(email) DO UPDATE SET status = 'offen', quelle = ?2, einwilligung = ?3, angemeldet = ?4, anmelde_ip = ?5, bestaetigen_hash = ?6, bestaetigen_bis = ?7,
      bestaetigt = '', bestaetigt_ip = ''`)
    .bind(mail, q, NL.einwilligung, t, text(ip, 60), await sha256(token), Date.now() + LINK_GUELTIG, s).run();
  await ereignis(env, "anmeldung");
  await senden(env, mail, "Bitte bestätigen: Newsletter von Domo Gastro", bestaetigungsmail(env, token, s), api ? { kopf: kopf(env, s, api) } : {});
  return antwort;
}

// Kern einer Adresse: ohne „+Zusatz“ im Namen; bei Gmail ohne Punkte und googlemail.com = gmail.com
export function adressKern(mail) {
  let [name, domain = ""] = String(mail).toLowerCase().split("@");
  name = name.split("+")[0];
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") name = name.replace(/\./g, "");
  return name + "@" + domain;
}

export async function bestaetigen(env, d, { ip = "", api = "" } = {}) {
  const token = text(d?.token, 100);
  if (!/^[0-9a-f]{48}$/.test(token)) throw new Fehler("Dieser Bestätigungslink ist ungültig.");
  const z = await env.DB.prepare("SELECT * FROM newsletter WHERE bestaetigen_hash = ?").bind(await sha256(token)).first();
  if (!z) throw new Fehler("Dieser Bestätigungslink ist ungültig oder wurde durch eine neuere Anmeldung ersetzt. Bitte melden Sie sich erneut an.", 404);
  if (z.status === "bestaetigt") return { ok: true, schon: true };
  if (z.status !== "offen") throw new Fehler("Sie haben sich inzwischen abgemeldet. Wenn Sie den Newsletter doch möchten, melden Sie sich bitte erneut an.", 410);
  if (z.bestaetigen_bis < Date.now()) throw new Fehler("Dieser Bestätigungslink ist abgelaufen (7 Tage). Bitte melden Sie sich erneut an.", 410);
  await env.DB.prepare("UPDATE newsletter SET status = 'bestaetigt', bestaetigt = ?, bestaetigt_ip = ?, abgemeldet = '' WHERE email = ? AND status = 'offen'")
    .bind(jetzt(), text(ip, 60), z.email).run();
  await ereignis(env, "bestaetigung");
  // Lenn 2026-11-24: jede Adresse nur einmal. Schreibvarianten derselben Adresse (name+x@…, bei Gmail Punkte) zählen als dieselbe.
  const k = adressKern(z.email);
  const mitCode = (await env.DB.prepare("SELECT email FROM newsletter WHERE code <> '' AND email <> ?").bind(z.email).all()).results;
  if (mitCode.some((x) => adressKern(x.email) === k)) return { ok: true, code: false };
  // Nur ein Code je Adresse, auch bei gleichzeitigen Klicks: erst die Zeile reservieren, dann den Gutschein anlegen
  const code = PRAEFIX + codeZufall();
  const u = await env.DB.prepare("UPDATE newsletter SET code = ? WHERE email = ? AND code = ''").bind(code, z.email).run();
  if (!u.meta.changes) return { ok: true, code: false };
  await env.DB.prepare("INSERT INTO gutscheine (code, kunde_id, bewertung_id, prozent, erstellt) VALUES (?, NULL, NULL, ?, ?)").bind(code, NL.prozent, jetzt()).run();
  const ok = await senden(env, z.email, `Willkommen bei Domo Gastro – Ihr ${NL.prozent}-%-Gutschein`, codemail(env, code, z.abmelde_schluessel), api ? { kopf: kopf(env, z.abmelde_schluessel, api) } : {});
  if (ok) await env.DB.prepare("UPDATE newsletter SET mail_gesendet = ? WHERE email = ?").bind(jetzt(), z.email).run();
  return { ok: true, code: true };
}

// Abmeldelink aus Newsletter ODER Bestandskunden-Mail. Wer widerspricht, bekommt gar keine Werbung mehr (beide Gruppen);
// als Bestandskunde dauerhaft gesperrt, den Newsletter kann man später nur mit neuer, bestätigter Einwilligung wieder bekommen.
export async function abmelden(env, schluessel) {
  const s = text(schluessel, 64);
  if (!/^[0-9a-f]{32}$/.test(s)) throw new Fehler("Dieser Abmeldelink ist ungültig.");
  const z = (await env.DB.prepare("SELECT email FROM newsletter WHERE abmelde_schluessel = ?").bind(s).first())
    || (await env.DB.prepare("SELECT email FROM bestandskunden WHERE schluessel = ?").bind(s).first());
  if (!z) throw new Fehler("Diesen Abmeldelink kennen wir nicht. Schreiben Sie uns gern an sales@ts-systec.de, dann tragen wir Sie von Hand aus.", 404);
  await werbungSperren(env, z.email);
  return { ok: true };
}

export async function werbungSperren(env, mail) {
  const n = await env.DB.prepare("SELECT status FROM newsletter WHERE email = ?").bind(mail).first();
  if (n && n.status !== "abgemeldet") {
    await env.DB.prepare("UPDATE newsletter SET status = 'abgemeldet', abgemeldet = ?, bestaetigen_hash = '' WHERE email = ?").bind(jetzt(), mail).run();
    if (n.status === "bestaetigt") await ereignis(env, "abmeldung");
  }
  const b = await env.DB.prepare("SELECT gesperrt FROM bestandskunden WHERE email = ?").bind(mail).first();
  if (b && !b.gesperrt) {
    await env.DB.prepare("UPDATE bestandskunden SET gesperrt = ? WHERE email = ?").bind(jetzt(), mail).run();
    await ereignis(env, "widerspruch");
  }
}

// Nach jeder Bestellung: Käufer mit Hinweis an der Kasse in die Gruppe „Bestandskunden (§ 7 Abs. 3)“, mit den gekauften Kategorien.
// Ohne Hinweis (ältere Bestellung) nicht; mit Häkchen „keine Angebote“ gleich gesperrt. Kein Gutscheincode für diese Gruppe.
export async function bestandskundeMerken(env, nr) {
  const z = await env.DB.prepare("SELECT email, kunde, positionen, datum FROM bestellungen WHERE nr = ?").bind(nr).first();
  if (!z) return;
  const k = JSON.parse(z.kunde);
  if (!k.werbehinweis || k.werbehinweis < WERBEHINWEIS_STAND) return;
  const kat = [...new Set(JSON.parse(z.positionen).map((p) => KATALOG.artikel[p.sku]?.k).filter(Boolean))];
  const da = await env.DB.prepare("SELECT kategorien, gesperrt FROM bestandskunden WHERE email = ?").bind(z.email).first();
  if (!da) {
    await env.DB.prepare("INSERT INTO bestandskunden (email, schluessel, seit, hinweis_stand, letzte_bestellung, kategorien, gesperrt) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(z.email, zufall(16), z.datum, k.werbehinweis, z.datum, JSON.stringify(kat), k.keine_werbung ? jetzt() : "").run();
    if (k.keine_werbung) await ereignis(env, "widerspruch");
  } else {
    const alle = [...new Set([...JSON.parse(da.kategorien || "[]"), ...kat])];
    await env.DB.prepare("UPDATE bestandskunden SET letzte_bestellung = ?, kategorien = ? WHERE email = ?").bind(z.datum, JSON.stringify(alle), z.email).run();
    if (k.keine_werbung && !da.gesperrt) await werbungSperren(env, z.email);
  }
}

// Täglich: unbestätigte Anmeldungen nach 30 Tagen löschen (Datensparsamkeit). Wer schon einen Code bekam, bleibt als „abgemeldet“ stehen (ein Code je Adresse).
export async function aufraeumen(env) {
  const grenze = new Date(Date.now() - 30 * TAG).toISOString();
  await env.DB.prepare("DELETE FROM newsletter WHERE status = 'offen' AND code = '' AND angemeldet < ?").bind(grenze).run();
  await env.DB.prepare("UPDATE newsletter SET status = 'abgemeldet', bestaetigen_hash = '' WHERE status = 'offen' AND angemeldet < ?").bind(grenze).run();
}

export async function verwaltungListe(env) {
  const r = await env.DB.prepare(`SELECT n.email, n.quelle, n.angemeldet, n.anmelde_ip, n.bestaetigt, n.bestaetigt_ip, n.einwilligung, n.code,
      COALESCE(g.eingeloest_nr, '') AS eingeloest_nr
    FROM newsletter n LEFT JOIN gutscheine g ON g.code = n.code WHERE n.status = 'bestaetigt' ORDER BY n.bestaetigt DESC`).all();
  const z = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM newsletter GROUP BY status").all();
  const anzahl = { offen: 0, bestaetigt: 0, abgemeldet: 0 };
  for (const x of z.results) anzahl[x.status] = x.n;
  const ausgaben = (await env.DB.prepare(`SELECT a.id, a.betreff, a.status, a.empfaenger, a.gestartet, a.fertig,
      (SELECT COUNT(*) FROM newsletter_versand v WHERE v.ausgabe_id = a.id AND v.ergebnis = 'ok') AS gesendet,
      (SELECT COUNT(*) FROM newsletter_versand v WHERE v.ausgabe_id = a.id AND v.ergebnis = 'fehler') AS fehler,
      (SELECT COUNT(*) FROM newsletter_versand v WHERE v.ausgabe_id = a.id AND v.gesendet = '') AS offen
    FROM newsletter_ausgaben a ORDER BY a.id DESC LIMIT 24`).all()).results;
  const bk = (await env.DB.prepare("SELECT email, seit, hinweis_stand, letzte_bestellung, kategorien, gesperrt FROM bestandskunden ORDER BY seit DESC").all()).results;
  const katZahl = {};
  for (const x of bk) if (!x.gesperrt) for (const k of JSON.parse(x.kategorien || "[]")) katZahl[k] = (katZahl[k] || 0) + 1;
  const bestandskunden = { aktiv: bk.filter((x) => !x.gesperrt).length, gesperrt: bk.filter((x) => x.gesperrt).length, kategorien: katZahl, liste: bk, hinweis_stand: WERBEHINWEIS_STAND };
  for (const a of ausgaben) a.gruppe = (await env.DB.prepare("SELECT gruppe FROM newsletter_ausgabe_gruppe WHERE ausgabe_id = ?").bind(a.id).first())?.gruppe || "newsletter";
  return { liste: r.results, anzahl, mindestwert: mindestwert(), prozent: NL.prozent, statistik: await statistik(env), ausgaben, bestandskunden,
    tageslimit: tageslimit(env), heute_gesendet: await heuteGesendet(env) };
}

// Anmeldungen, Bestätigungen, Abmeldungen und eingelöste Newsletter-Codes je Tag (letzte 31 Tage) und je Monat (letzte 12)
async function statistik(env) {
  const reihe = async (laenge, seit) => {
    const e = (await env.DB.prepare(`SELECT substr(datum, 1, ?1) AS t, art, COUNT(*) AS n FROM newsletter_ereignisse WHERE datum >= ?2 GROUP BY t, art`).bind(laenge, seit).all()).results;
    const g = (await env.DB.prepare(`SELECT substr(eingeloest_am, 1, ?1) AS t, COUNT(*) AS n FROM gutscheine WHERE code LIKE ?3 AND eingeloest_nr <> '' AND eingeloest_am >= ?2 GROUP BY t`)
      .bind(laenge, seit, PRAEFIX + "%").all()).results;
    const nach = {};
    const zeile = (t) => (nach[t] ||= { zeit: t, anmeldung: 0, bestaetigung: 0, abmeldung: 0, widerspruch: 0, eingeloest: 0 });
    for (const x of e) zeile(x.t)[x.art] = x.n;
    for (const x of g) zeile(x.t).eingeloest = x.n;
    return Object.values(nach).sort((a, b) => (a.zeit < b.zeit ? 1 : -1));
  };
  const tage = new Date(Date.now() - 31 * TAG).toISOString().slice(0, 10);
  const d = new Date(); const monate = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 11, 1)).toISOString().slice(0, 10);
  return { tage: await reihe(10, tage), monate: await reihe(7, monate) };
}

/* ---------- Monatlicher Newsletter (Lenn 2026-11-24): Testmail, dann an alle Bestätigten, gedrosselt ---------- */
const tageslimit = (env) => Math.max(0, parseInt(env.NEWSLETTER_TAGESLIMIT, 10) || 60);
async function heuteGesendet(env) {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM newsletter_versand WHERE ergebnis IN ('ok', 'fehler') AND gesendet >= ?")
    .bind(jetzt().slice(0, 10)).first()).n;
}

// Newsletter mit Design (Lenn 2026-12-01): optional fertiges E-Mail-HTML. Platzhalter {{ABMELDEN}} = persönlicher Abmeldelink (Pflicht).
// Die Textfassung (multipart) ist der eingegebene Text oder, wenn leer, der aus dem HTML gelöste Text.
const MAX_HTML = 200000;
export function htmlAlsText(html) {
  return html.replace(/<(style|head|script)[\s\S]*?<\/\1>/gi, "").replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, h, t) => { const x = t.replace(/<[^>]+>/g, "").trim(); return x ? `${x} (${h})` : ""; })
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|h[1-6]|li|table)>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&rarr;/g, "→").replace(/&euro;/g, "€").replace(/&ndash;/g, "–").replace(/&mdash;/g, "—")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
function ausgabePruefen(d) {
  const betreff = text(d?.betreff, 150);
  const html = String(d?.html ?? "").trim();
  if (html.length > MAX_HTML) throw new Fehler("Das HTML ist zu groß (höchstens 200 KB). Bilder bitte als Link einbinden, nicht eingebettet.");
  if (html && !html.includes("{{ABMELDEN}}")) throw new Fehler("Im HTML fehlt der Platzhalter {{ABMELDEN}} für den persönlichen Abmeldelink.");
  let inhalt = String(d?.text ?? "").replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").trim().slice(0, 15000);
  if (html && inhalt.length < 20) inhalt = htmlAlsText(html.replace(/\{\{ABMELDEN\}\}/g, "")).replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").slice(0, 15000);
  if (betreff.length < 3) throw new Fehler("Bitte einen Betreff eingeben.");
  if (inhalt.length < 20) throw new Fehler("Bitte den Text des Newsletters eingeben.");
  return { betreff, inhalt, html };
}
const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const NL_SATZ = /Sie erhalten diese E-Mail, weil Sie sich für unseren Newsletter angemeldet haben\.?/;
// Gestaltete Fassung: Abmeldelink einsetzen; für Bestandskunden den Anmelde-Satz durch den Widerspruchshinweis (§ 7 Abs. 3 Nr. 4 UWG) ersetzen
export function newsletterHtml(env, html, s, gruppe = "newsletter") {
  let h = html.replace(/\{\{ABMELDEN\}\}/g, escHtml(abmeldeLink(env, s)));
  if (gruppe === "bestandskunden") {
    const link = abmeldeLink(env, s);
    const hinweis = `Sie erhalten diese E-Mail, weil Sie bei Domo Gastro (T&amp;S Systemtechnik GmbH) eingekauft haben, mit Angeboten zu ähnlichen Produkten. Sie können der Verwendung Ihrer E-Mail-Adresse für Werbung jederzeit widersprechen, ohne dass Ihnen andere als die Übermittlungskosten nach den Basistarifen entstehen: mit einem Klick unter <a href="${escHtml(link)}" style="color:inherit">${escHtml(link)}</a> oder per E-Mail an ${escHtml(env.BESTELL_EMAIL)}.`;
    h = NL_SATZ.test(h) ? h.replace(NL_SATZ, hinweis)
      : h.replace(/<\/body>/i, `<p style="font:12px/1.5 Arial,sans-serif;color:#5A6B80;max-width:600px;margin:12px auto;padding:0 12px">${hinweis}</p></body>`);
  }
  return h;
}
export const newsletterMail = (env, inhalt, s, gruppe = "newsletter") => gruppe === "bestandskunden"
  ? `${inhalt}\n\n—\nSie erhalten diese E-Mail, weil Sie bei Domo Gastro (T&S Systemtechnik GmbH) eingekauft haben, mit Angeboten zu ähnlichen Produkten. Sie können der Verwendung Ihrer E-Mail-Adresse für Werbung jederzeit widersprechen, ohne dass Ihnen andere als die Übermittlungskosten nach den Basistarifen entstehen: mit einem Klick unter ${abmeldeLink(env, s)} oder per E-Mail an ${env.BESTELL_EMAIL}.`
  : `${inhalt}${fuss(env, s)}\nSie bekommen diesen Newsletter, weil Sie ihn bei Domo Gastro bestellt und bestätigt haben.`;
const GRUPPEN = ["newsletter", "bestandskunden"];

export async function testSenden(env, d) {
  const { betreff, inhalt, html } = ausgabePruefen(d);
  const s = "0".repeat(32);  // Testlink, meldet niemanden ab
  const gruppe = GRUPPEN.includes(d?.gruppe) ? d.gruppe : "newsletter";
  const ok = await senden(env, env.BESTELL_EMAIL, `[TEST${gruppe === "bestandskunden" ? ", Bestandskunden" : ""}] ${betreff}`, newsletterMail(env, inhalt, s, gruppe), { kopf: kopf(env, s), ...(html ? { html: newsletterHtml(env, html, s, gruppe) } : {}) });
  if (!ok) throw new Fehler("Die Testmail konnte nicht verschickt werden (Resend).", 502);
  return { ok: true, an: env.BESTELL_EMAIL };
}

// gruppe "newsletter" = alle mit bestätigter Einwilligung. gruppe "bestandskunden" = § 7 Abs. 3 UWG, nur Käufer der gewählten Kategorien
// (Werbung nur für ähnliche Produkte!), ohne Gesperrte und ohne Newsletter-Abonnenten (die bekommen den Newsletter ohnehin).
export async function versandStarten(env, d) {
  if (d?.sicher !== true) throw new Fehler("Bitte den Versand bestätigen.");
  const { betreff, inhalt, html } = ausgabePruefen(d);
  const gruppe = GRUPPEN.includes(d.gruppe) ? d.gruppe : "newsletter";
  const kategorien = Array.isArray(d.kategorien) ? d.kategorien.map((x) => text(x, 80)).filter(Boolean) : [];
  if (gruppe === "bestandskunden" && !kategorien.length) throw new Fehler("Bitte die Kategorie(n) wählen, zu denen der Newsletter Angebote macht. Bestandskunden dürfen nur Angebote zu ähnlichen Produkten bekommen.");
  if (await env.DB.prepare("SELECT id FROM newsletter_ausgaben WHERE status = 'laeuft'").first()) throw new Fehler("Es läuft schon ein Newsletter-Versand. Bitte warten oder ihn abbrechen.", 409);
  const id = (await env.DB.prepare("INSERT INTO newsletter_ausgaben (betreff, text, status, gestartet) VALUES (?, ?, 'laeuft', ?)").bind(betreff, inhalt, jetzt()).run()).meta.last_row_id;
  await env.DB.prepare("INSERT INTO newsletter_ausgabe_gruppe (ausgabe_id, gruppe, kategorien) VALUES (?, ?, ?)").bind(id, gruppe, JSON.stringify(kategorien)).run();
  if (html) await env.DB.prepare("INSERT INTO newsletter_ausgabe_html (ausgabe_id, html) VALUES (?, ?)").bind(id, html).run();
  let n = 0;
  if (gruppe === "newsletter") {
    n = (await env.DB.prepare("INSERT INTO newsletter_versand (ausgabe_id, email) SELECT ?, email FROM newsletter WHERE status = 'bestaetigt'").bind(id).run()).meta.changes;
  } else {
    for (const x of await bestandskundenFuer(env, kategorien)) {
      await env.DB.prepare("INSERT INTO newsletter_versand (ausgabe_id, email) VALUES (?, ?)").bind(id, x.email).run();
      n++;
    }
  }
  await env.DB.prepare("UPDATE newsletter_ausgaben SET empfaenger = ? WHERE id = ?").bind(n, id).run();
  if (!n) await env.DB.prepare("UPDATE newsletter_ausgaben SET status = 'fertig', fertig = ? WHERE id = ?").bind(jetzt(), id).run();
  return { ok: true, id, empfaenger: n, tageslimit: tageslimit(env) };
}

async function bestandskundenFuer(env, kategorien) {
  const r = (await env.DB.prepare(`SELECT email, kategorien FROM bestandskunden WHERE gesperrt = ''
    AND email NOT IN (SELECT email FROM newsletter WHERE status = 'bestaetigt')`).all()).results;
  return r.filter((x) => JSON.parse(x.kategorien || "[]").some((k) => kategorien.includes(k)));
}

export async function versandAbbrechen(env, d) {
  await env.DB.prepare("UPDATE newsletter_ausgaben SET status = 'abgebrochen', fertig = ? WHERE id = ? AND status = 'laeuft'").bind(jetzt(), parseInt(d?.id, 10)).run();
  return { ok: true };
}

// Cron alle 10 Minuten: höchstens proLauf Mails (Subrequest-Grenze der Worker), höchstens Tageslimit pro UTC-Tag.
// Wer sich inzwischen abgemeldet hat, wird übersprungen. Bei 429/5xx von Resend: aufhören und beim nächsten Lauf weitermachen.
export async function versandWeiter(env, { proLauf = 25, pause = 150 } = {}) {
  const a = await env.DB.prepare("SELECT * FROM newsletter_ausgaben WHERE status = 'laeuft' ORDER BY id LIMIT 1").first();
  if (!a) return { gesendet: 0 };
  const frei = Math.min(proLauf, tageslimit(env) - await heuteGesendet(env));
  let gesendet = 0;
  if (frei > 0) {
    const gruppe = (await env.DB.prepare("SELECT gruppe FROM newsletter_ausgabe_gruppe WHERE ausgabe_id = ?").bind(a.id).first())?.gruppe || "newsletter";
    const html = (await env.DB.prepare("SELECT html FROM newsletter_ausgabe_html WHERE ausgabe_id = ?").bind(a.id).first())?.html || "";
    const sql = gruppe === "bestandskunden"
      ? `SELECT v.email, CASE WHEN b.gesperrt = '' THEN 'bestaetigt' ELSE 'gesperrt' END AS status, b.schluessel AS abmelde_schluessel
           FROM newsletter_versand v LEFT JOIN bestandskunden b ON b.email = v.email WHERE v.ausgabe_id = ? AND v.gesendet = '' LIMIT ?`
      : `SELECT v.email, n.status, n.abmelde_schluessel FROM newsletter_versand v LEFT JOIN newsletter n ON n.email = v.email
           WHERE v.ausgabe_id = ? AND v.gesendet = '' LIMIT ?`;
    const r = (await env.DB.prepare(sql).bind(a.id, frei + 200).all()).results;  // Abgemeldete/Gesperrte zählen nicht mit
    for (const x of r) {
      if (gesendet >= frei) break;
      const markieren = (ergebnis) => env.DB.prepare("UPDATE newsletter_versand SET gesendet = ?, ergebnis = ? WHERE ausgabe_id = ? AND email = ?").bind(jetzt(), ergebnis, a.id, x.email).run();
      if (x.status !== "bestaetigt") { await markieren("uebersprungen"); continue; }
      let status = 0;
      const ok = await senden(env, x.email, a.betreff, newsletterMail(env, a.text, x.abmelde_schluessel, gruppe),
        { kopf: kopf(env, x.abmelde_schluessel), ...(html ? { html: newsletterHtml(env, html, x.abmelde_schluessel, gruppe) } : {}), abruf: (u, o) => fetch(u, o).then((res) => { status = res.status; return res; }) });
      if (!ok && (status === 0 || status === 429 || status >= 500)) break;
      await markieren(ok ? "ok" : "fehler");
      gesendet++;
      if (pause) await new Promise((w) => setTimeout(w, pause));
    }
  }
  const rest = (await env.DB.prepare("SELECT COUNT(*) AS n FROM newsletter_versand WHERE ausgabe_id = ? AND gesendet = ''").bind(a.id).first()).n;
  if (!rest) await env.DB.prepare("UPDATE newsletter_ausgaben SET status = 'fertig', fertig = ? WHERE id = ?").bind(jetzt(), a.id).run();
  return { gesendet, rest };
}
