// Shop-Server für Domo Gastro (Cloudflare Worker + D1).
// Konto:      POST /konto/registrieren, /konto/anmelden, /konto/abmelden, /konto/passwort-vergessen, /konto/passwort-setzen
//             GET/PUT/DELETE /konto
// Bestellung: POST /bestellung (Überweisung), /bestellung/status; Kreditkarte/PayPal: GET /bezahlen, POST /bezahlen/start, /bezahlen/abschluss
// Widerruf:   POST /widerruf (Widerrufsbutton), Verwaltung: POST /verwaltung/widerruf
// Bewertung:  GET /bewertungen?produkt=…, POST /bewertungen (mit Konto oder Vorname + E-Mail, erscheint sofort)
// Gutschein:  POST /gutschein/pruefen; USt-IdNr.: POST /ustid/pruefen (EU-Abfrage VIES)
// Zeitplan:   täglich fällige Bitten um Bewertung verschicken (wrangler.toml [triggers])
// Bild:       GET /bild?u=… (Produktfoto mit CORS für den 3D-Raumplaner)
// Berater:    GET /beraten (eingerichtet?), POST /beraten (KI-Produktberater mit Claude, Schlüssel ANTHROPIC_API_KEY)
// Küche:      POST /kueche (Küche mit KI planen: Rückfragen, dann Einkaufsliste mit Artikelnummern)
// Newsletter:  POST /newsletter/anmelden, /newsletter/bestaetigen, /newsletter/abmelden; POST /newsletter/ein-klick?s=… (Mailprogramm, RFC 8058)
// Partner:    GET /partner, POST /partner/werden, PUT /partner/auszahlung, POST /partner/auszahlen (mit Konto); Verwaltung: GET/POST /verwaltung/partner
// Verwaltung: GET /verwaltung, GET /verwaltung/newsletter, POST /verwaltung/status, /verwaltung/nachricht, /verwaltung/bewertung (Schlüssel VERWALTUNG_SCHLUESSEL)
import { Fehler, json } from "./hilfe.js";
import * as konto from "./konto.js";
import * as shop from "./shop.js";
import Anthropic from "@anthropic-ai/sdk";
import * as berater from "./berater.js";
import * as planer from "./planen.js";
import * as kueche from "./kuechenplanung.js";
import * as widerruf from "./widerruf.js";
import * as newsletter from "./newsletter.js";
import * as statistik from "./statistik.js";
import * as partner from "./partner.js";

function herkunftVon(env, request) {
  const h = request.headers.get("Origin") || "";
  return (env.HERKUNFT || "").split(",").map((s) => s.trim()).includes(h) ? h : null;
}

async function gebremst(env, request, art) {
  if (!env.BREMSE) return false;
  const ip = request.headers.get("CF-Connecting-IP") || "unbekannt";
  return !(await env.BREMSE.limit({ key: `${art}:${ip}` })).success;
}

async function koerper(request) {
  if ((request.headers.get("Content-Length") | 0) > 60000) throw new Fehler("Anfrage zu groß.", 413);
  try { return await request.json(); } catch { throw new Fehler("Ungültige Anfrage."); }
}

const ipVon = (request) => request.headers.get("CF-Connecting-IP") || "";

// Häkchen „Newsletter“ an der Kasse: nach erfolgreicher Bestellung Bestätigungsmail (Double-Opt-in) an die Bestelladresse
function mitNewsletter(env, ctx, request, d, ergebnis) {
  // Bestandskunden-Gruppe (§ 7 Abs. 3 UWG): nur mit Hinweis an der Kasse, siehe newsletter.bestandskundeMerken
  if (ergebnis?.nr) ctx.waitUntil(newsletter.bestandskundeMerken(env, ergebnis.nr).catch((err) => console.error("Bestandskunde:", err)));
  if (ergebnis?.nr) ctx.waitUntil(statistik.zaehlen(env, "bestellung").catch((err) => console.error("Statistik:", err)));
  if (d.newsletter === true && ergebnis?.email) {
    ctx.waitUntil(newsletter.anmelden(env, { email: ergebnis.email, einwilligung: true }, { ip: ipVon(request), quelle: "kasse", api: new URL(request.url).origin })
      .catch((err) => console.error("Newsletter (Kasse):", err)));
  }
  return ergebnis;
}

async function verteilen(request, env, ctx) {
  const url = new URL(request.url);
  const weg = `${request.method} ${url.pathname.replace(/\/+$/, "") || "/"}`;
  const d = request.method === "POST" || request.method === "PUT" ? await koerper(request) : {};
  switch (weg) {
    case "POST /konto/registrieren": return konto.registrieren(env, d);
    case "POST /konto/anmelden": return konto.anmelden(env, d);
    case "POST /konto/abmelden": return konto.abmelden(env, request);
    case "POST /konto/passwort-vergessen": return konto.passwortVergessen(env, d, ctx);
    case "POST /konto/passwort-setzen": return konto.passwortSetzen(env, d);
    case "GET /konto": return konto.lesen(env, await konto.pflichtKunde(env, request));
    case "PUT /konto": return konto.aendern(env, await konto.pflichtKunde(env, request), d);
    case "DELETE /konto": return konto.loeschen(env, await konto.pflichtKunde(env, request));
    case "GET /partner": return partner.lesen(env, await konto.pflichtKunde(env, request));
    case "POST /partner/werden": return partner.werden(env, await konto.pflichtKunde(env, request), d);
    case "PUT /partner/auszahlung": return partner.auszahlungSpeichern(env, await konto.pflichtKunde(env, request), d);
    case "POST /partner/auszahlen": return partner.auszahlen(env, ctx, await konto.pflichtKunde(env, request), d);
    case "POST /bestellung": return mitNewsletter(env, ctx, request, d, await shop.bestellen(env, ctx, d, await konto.kundeAusAnfrage(env, request)));
    case "POST /bestellung/status": return shop.status(env, d);
    case "POST /widerruf": return widerruf.widerrufen(env, ctx, d);
    case "GET /bezahlen": return shop.bezahlenInfo(env);
    case "POST /bezahlen/start": return shop.bezahlenStart(env, d, await konto.kundeAusAnfrage(env, request));
    case "POST /bezahlen/abschluss": return mitNewsletter(env, ctx, request, d, await shop.bezahlenAbschluss(env, ctx, d, await konto.kundeAusAnfrage(env, request)));
    case "GET /bewertungen/uebersicht": return shop.bewertungenUebersicht(env);
    case "GET /bewertungen": return shop.bewertungenLesen(env, url.searchParams.get("produkt"), await konto.kundeAusAnfrage(env, request));
    case "POST /gutschein/pruefen": return shop.gutscheinPruefen(env, d);
    case "POST /ustid/pruefen": return shop.ustidAnfrage(env, d);
    case "POST /bewertungen": {
      const kunde = await konto.kundeAusAnfrage(env, request);
      const { mail, ...antwort } = kunde ? await shop.bewerten(env, ctx, kunde, d) : await shop.bewertenOffen(env, d, ipVon(request));
      // Freiwilliges Häkchen „Newsletter“ im Bewertungsformular: nur Bestätigungsmail (Double-Opt-in), nie automatisch eintragen
      if (d.newsletter === true && mail) {
        ctx.waitUntil(newsletter.anmelden(env, { email: mail, einwilligung: true }, { ip: ipVon(request), quelle: "bewertung", api: url.origin })
          .catch((err) => console.error("Newsletter (Bewertung):", err)));
      }
      return antwort;
    }
    case "POST /newsletter/anmelden":
      if (env.NEWSLETTER_BREMSE && !(await env.NEWSLETTER_BREMSE.limit({ key: `nl:${ipVon(request)}` })).success) throw new Fehler("Zu viele Anmeldungen auf einmal. Bitte kurz warten.", 429);
      return newsletter.anmelden(env, d, { ip: ipVon(request), quelle: "fuss", api: url.origin });
    case "POST /newsletter/bestaetigen": return newsletter.bestaetigen(env, d, { ip: ipVon(request), api: url.origin });
    case "POST /newsletter/abmelden": return newsletter.abmelden(env, d.s);
    case "GET /beraten": return { aktiv: Boolean(env.ANTHROPIC_API_KEY) };
    case "POST /beraten": return beratenAnfrage(env, d, request);
    case "POST /planen": return planenAnfrage(env, d, request);
    case "POST /kueche": return kuecheAnfrage(env, d, request);
    case "GET /verwaltung": await shop.verwaltungPruefen(env, request); return shop.verwaltungListe(env);
    case "POST /zaehlen": return statistik.zaehlen(env, String(d.e || ""), String(d.q || ""), d.k, String(d.p || ""));
    case "GET /verwaltung/statistik": await shop.verwaltungPruefen(env, request); return statistik.verwaltungStatistik(env);
    case "GET /verwaltung/partner": await shop.verwaltungPruefen(env, request); return partner.verwaltungListe(env);
    case "POST /verwaltung/partner": await shop.verwaltungPruefen(env, request); return partner.verwaltungAktion(env, ctx, d);
    case "GET /verwaltung/newsletter": await shop.verwaltungPruefen(env, request); return newsletter.verwaltungListe(env);
    case "POST /verwaltung/newsletter/test": await shop.verwaltungPruefen(env, request); return newsletter.testSenden(env, d);
    case "POST /verwaltung/newsletter/senden": await shop.verwaltungPruefen(env, request); return newsletter.versandStarten(env, d);
    case "POST /verwaltung/newsletter/abbrechen": await shop.verwaltungPruefen(env, request); return newsletter.versandAbbrechen(env, d);
    case "POST /verwaltung/status": await shop.verwaltungPruefen(env, request); return shop.verwaltungStatus(env, ctx, d);
    case "POST /verwaltung/nachricht": await shop.verwaltungPruefen(env, request); return shop.verwaltungNachricht(env, d);
    case "POST /verwaltung/widerruf": await shop.verwaltungPruefen(env, request); return widerruf.verwaltungWiderruf(env, ctx, d);
    case "POST /verwaltung/bewertung": await shop.verwaltungPruefen(env, request); return shop.verwaltungBewertung(env, d);
    case "POST /verwaltung/gutschein": await shop.verwaltungPruefen(env, request); return shop.verwaltungGutscheinAnlegen(env, d);
    default: throw new Fehler("Nicht gefunden.", 404);
  }
}

async function planenAnfrage(env, d, request) {
  const anfrage = planer.anfragePruefen(d);
  if (!anfrage) throw new Fehler("Bitte Raumgröße (1,5 bis 30 m) und eine kurze Beschreibung angeben.");
  if (!env.ANTHROPIC_API_KEY) throw new Fehler("Die KI-Planung ist noch nicht eingerichtet.", 503);
  if (env.BERATER_BREMSE) {
    const ip = request.headers.get("CF-Connecting-IP") || "unbekannt";
    if (!(await env.BERATER_BREMSE.limit({ key: `planen:${ip}` })).success) throw new Fehler("Zu viele Anfragen auf einmal. Bitte kurz warten.", 429);
  }
  try {
    return await planer.planen(berater.neuerClient(env), anfrage, env.MODELL || undefined);
  } catch (err) {
    console.error("Planen:", err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : err);
    throw new Fehler("Die KI-Planung ist gerade nicht erreichbar. Bitte später noch einmal versuchen.", err instanceof Anthropic.RateLimitError ? 429 : 502);
  }
}

// „Küche mit KI planen“ (Lenn 2026-12-02): Gespräch mit Rückfragen → Einkaufsliste für den Warenkorb
async function kuecheAnfrage(env, d, request) {
  const verlauf = berater.verlaufPruefen(d);
  if (!verlauf) throw new Fehler("Bitte beschreiben Sie, was Sie vorhaben.");
  if (!env.ANTHROPIC_API_KEY) throw new Fehler("Die KI-Planung ist noch nicht eingerichtet.", 503);
  if (env.BERATER_BREMSE) {
    const ip = request.headers.get("CF-Connecting-IP") || "unbekannt";
    if (!(await env.BERATER_BREMSE.limit({ key: `kueche:${ip}` })).success) throw new Fehler("Zu viele Anfragen auf einmal. Bitte kurz warten.", 429);
  }
  try {
    return await kueche.planen(berater.neuerClient(env), verlauf, d.liste, env.MODELL || undefined);
  } catch (err) {
    console.error("Küche:", err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : err);
    throw new Fehler("Die KI-Planung ist gerade nicht erreichbar. Bitte später noch einmal versuchen.", err instanceof Anthropic.RateLimitError ? 429 : 502);
  }
}

async function beratenAnfrage(env, d, request) {
  const verlauf = berater.verlaufPruefen(d);
  if (!verlauf) throw new Fehler("Bitte eine Frage eingeben.");
  if (!env.ANTHROPIC_API_KEY) throw new Fehler("Der Berater ist noch nicht eingerichtet.", 503);
  // eigene, strengere Bremse für den Berater (jede Antwort kostet), zusätzlich zur allgemeinen
  if (env.BERATER_BREMSE) {
    const ip = request.headers.get("CF-Connecting-IP") || "unbekannt";
    if (!(await env.BERATER_BREMSE.limit({ key: `beraten:${ip}` })).success) throw new Fehler("Zu viele Fragen auf einmal. Bitte kurz warten.", 429);
  }
  try {
    return await berater.beraten(berater.neuerClient(env), verlauf, env.MODELL || undefined);
  } catch (err) {
    console.error("Berater:", err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : err);
    throw new Fehler("Der Berater ist gerade nicht erreichbar. Bitte später noch einmal versuchen.", err instanceof Anthropic.RateLimitError ? 429 : 502);
  }
}

const BILD_HOSTS = ["ts-systemtechnik.de", "www.ts-systemtechnik.de", "www.casselin.com", "casselin.com", "www.skyrainbowgermany.com", "skyrainbowgermany.com", "domogastro.de"];

async function bildHolen(request, ctx) {
  let ziel;
  try { ziel = new URL(new URL(request.url).searchParams.get("u") || ""); } catch { return new Response("Ungültig", { status: 400 }); }
  if (ziel.protocol !== "https:" || !BILD_HOSTS.includes(ziel.hostname)) return new Response("Nicht erlaubt", { status: 403 });
  const cache = caches.default, schluessel = new Request(request.url, { method: "GET" });
  const alt = await cache.match(schluessel);
  if (alt) return alt;
  const r = await fetch(ziel.toString(), { cf: { cacheTtl: 604800, cacheEverything: true } });
  const typ = r.headers.get("Content-Type") || "";
  if (!r.ok || !typ.startsWith("image/") || (r.headers.get("Content-Length") | 0) > 5e6) return new Response("Kein Bild", { status: 404 });
  const antwort = new Response(r.body, { headers: { "Content-Type": typ, "Cache-Control": "public, max-age=604800", "Access-Control-Allow-Origin": "*" } });
  ctx.waitUntil(cache.put(schluessel, antwort.clone()));
  return antwort;
}

export default {
  async scheduled(ereignis, env, ctx) {
    if (ereignis.cron === "*/10 * * * *") { ctx.waitUntil(newsletter.versandWeiter(env)); return; }
    ctx.waitUntil(shop.bewertungsanfragenSenden(env));
    ctx.waitUntil(newsletter.aufraeumen(env));
    ctx.waitUntil(shop.bewertungIpAufraeumen(env));
    ctx.waitUntil(statistik.aufraeumen(env));
  },
  async fetch(request, env, ctx) {
    const herkunft = herkunftVon(env, request);
    const cors = herkunft ? { "Access-Control-Allow-Origin": herkunft, Vary: "Origin" } : {};
    if (request.method === "OPTIONS") {
      return new Response(null, { status: herkunft ? 204 : 403, headers: herkunft ? {
        ...cors, "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400" } : {} });
    }
    // Ein-Klick-Abmeldung aus dem Mailprogramm (RFC 8058): kommt ohne Origin und als Formular, nicht als JSON
    const pfad = new URL(request.url).pathname.replace(/\/+$/, "");
    if (request.method === "POST" && pfad === "/newsletter/ein-klick") {
      try { await newsletter.abmelden(env, new URL(request.url).searchParams.get("s")); return new Response("Abgemeldet.", { status: 200 }); }
      catch (err) { return new Response(err instanceof Fehler ? err.message : "Fehler", { status: err?.status || 500 }); }
    }
    // Produktfotos für den 3D-Raumplaner (WebGL braucht CORS): nur Bilder unserer Lieferanten-Server, im Cloudflare-Cache
    if (request.method === "GET" && pfad === "/bild") return bildHolen(request, ctx);
    try {
      if (!herkunft && request.method !== "GET") throw new Fehler("Nicht erlaubt.", 403);
      const art = new URL(request.url).pathname.split("/")[1] || "start";
      if (await gebremst(env, request, art)) throw new Fehler("Zu viele Anfragen. Bitte kurz warten.", 429);
      return json(await verteilen(request, env, ctx), 200, cors);
    } catch (err) {
      if (err instanceof Fehler) return json({ fehler: err.message }, err.status, cors);
      if (err?.message && /E-Mail-Adresse/.test(err.message)) return json({ fehler: err.message }, 400, cors);
      console.error(err);
      return json({ fehler: "Da ist etwas schiefgegangen. Bitte später erneut versuchen oder an sales@ts-systec.de schreiben." }, 500, cors);
    }
  },
};
