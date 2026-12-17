/* Domo Gastro – Shop-Logik im Browser.
   Preise in den Seiten sind NETTO (data-netto). Der Schalter Privat/Gewerbe zeigt brutto oder netto.
   Warenkorb und Anmeldung liegen im localStorage dieses Browsers (technisch erforderlich, § 25 Abs. 2 Nr. 2 TDDDG),
   keine Cookies, kein Tracking (nur eigene Tageszähler ohne Kennung, siehe zaehlen). Server (Konto, Bestellung, Bewertungen): window.DG.api; leer = noch nicht freigeschaltet. */
(function () {
  "use strict";
  // Befristete Hinweise (z. B. Weihnachtsferien) nach Ablauf ausblenden, auch wenn die Seite nicht neu gebaut wurde
  try { var heute = new Date().toISOString().slice(0, 10); document.querySelectorAll("[data-bis]").forEach(function (el) { if (heute > el.getAttribute("data-bis")) el.hidden = true; }); } catch (e) {}
  var DG = window.DG || {};
  var MWST = DG.mwst || 0.19;
  var B = DG.basis || "";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // Persönliches aus der Adresszeile nehmen (E-Mail, Bestätigungs-/Abmelde-/Passwort-Links), BEVOR irgendetwas
  // die Adresse weitergeben kann (Google Ads sendet nach Einwilligung die aktuelle Seitenadresse). Die Werte bleiben in URLQ.
  var URLQ = new URLSearchParams(location.search);
  (function () {
    var u = new URL(location.href), weg = false;
    ["email", "bestaetigen", "abmelden", "reset"].forEach(function (n) { if (u.searchParams.has(n)) { u.searchParams.delete(n); weg = true; } });
    if (weg) try { history.replaceState(history.state, "", u.pathname + u.search + u.hash); } catch (e) {}
  })();
  function urlq() { return new URLSearchParams(URLQ); }

  // Eigene Statistik ohne Cookies (Lenn 2026-11-26): nur „Ereignis + Quelle“ an unseren Server, keine Kennung, nichts im Browser gespeichert
  // Beim Öffnen des Warenkorbs und beim Kassenbeginn geht der Korbinhalt (Artikelnummer, Menge) mit, ohne Kennung
  function zaehlen(e, q, mitKorb) {
    if (!DG.api || navigator.webdriver || /^\/verwaltung/.test(location.pathname)) return;
    // Browser, in dem jemand in /verwaltung/ angemeldet war, zählt nicht mit (Lenn 2026-12-04: eigene Testkörbe verfälschten die Statistik)
    try { if (localStorage.getItem("dg-intern") === "1") return; } catch (x) {}
    var daten = { e: e, q: q || "" };
    if (e === "seite") { var pf = location.pathname; if (B && pf.indexOf(B) === 0) pf = pf.slice(B.length) || "/"; daten.p = pf; }
    if (mitKorb) daten.k = korb().map(function (p) { return [p.sku, p.menge]; });
    var body = JSON.stringify(daten);
    try { if (navigator.sendBeacon && navigator.sendBeacon(DG.api + "/zaehlen", new Blob([body], { type: "text/plain" }))) return; } catch (x) {}
    try { fetch(DG.api + "/zaehlen", { method: "POST", body: body, keepalive: true, headers: { "Content-Type": "text/plain" } }).catch(function () {}); } catch (x) {}
  }
  function besuchZaehlen() {
    zaehlen("seite");
    var ref = "", intern = false;
    try { if (document.referrer) { var r = new URL(document.referrer); ref = r.hostname; intern = r.origin === location.origin; } } catch (e) {}
    if (intern) return;
    var q = URLQ.has("gclid") || URLQ.has("gbraid") || URLQ.has("wbraid") || /cpc|ppc|paid/i.test(URLQ.get("utm_medium") || "") ? "ads"
      : /(^|\.)google\./.test(ref) ? "google" : ref ? "andere" : "direkt";
    zaehlen("einstieg", q);
  }

  function lies(k, std) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : std; } catch (e) { return std; } }
  function schreib(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function eur(v) { return v.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"; }
  // Lieferland (Auslandsversand, Lenn 2026-11-19): Privatpreise zeigen die MwSt. des Lieferlandes (OSS) bzw. 0 % bei Ausfuhr
  var VERSAND = DG.versand || { laender: [{ c: "DE", n: "Deutschland", eu: true, mwst: 19, zone: null, elektro: true }], zonen: {}, paket_kg: 20, oss: true };
  var landCode = lies("dg-land", "DE");
  if (!window.DGR || !DGR.landVon(VERSAND, landCode)) landCode = "DE";
  function satz() { return window.DGR ? DGR.steuerArt(VERSAND, DGR.landVon(VERSAND, landCode), false).satz : 19; }
  function satzText() { return String(satz()).replace(".", ","); }
  function brutto(n) { return Math.round(n * (1 + satz() / 100) * 100) / 100; }

  /* ---------- Privat / Gewerbe ---------- */
  var modus = lies("dg-modus", DG.modus || "privat");
  function istGewerbe() { return modus === "gewerbe"; }
  function preisText(netto) { return eur(istGewerbe() ? netto : brutto(netto)); }
  function steuerText() {
    if (satz() === 0) return istGewerbe() ? "netto, steuerfreie Ausfuhr" : "ohne MwSt. (Ausfuhr), zzgl. Einfuhrabgaben";
    return (istGewerbe() ? "zzgl. " : "inkl. ") + satzText() + " % MwSt.";
  }
  // Nur Anzeige aktualisieren, ohne Ereignis (Seiten rufen das in ihrem eigenen Neuzeichnen auf)
  function ohneStreich(sku) { return !!(DG.aktion && (DG.aktion.ohne_streichpreis || []).indexOf(sku) >= 0); }
  // Sterne unter den Produktkacheln (Lenn 2026-11-25): eine Abfrage je Seite, nur Produkte mit Bewertungen
  var bewUebersicht = null;
  function kachelSterne() {
    if (!DG.api || !document.querySelector("a.p:not([data-bew])")) return;
    bewUebersicht = bewUebersicht || api("/bewertungen/uebersicht").catch(function () { return {}; });
    bewUebersicht.then(function (u) {
      $$("a.p:not([data-bew])").forEach(function (k) {
        k.dataset.bew = "1";
        var m = (k.getAttribute("href") || "").match(/\/produkt\/([^/]+)\//), b = m && u[m[1]];
        if (!b || !b[1]) return;
        var s = document.createElement("span"); s.className = "bew-k";
        s.setAttribute("aria-label", b[0].toFixed(1).replace(".", ",") + " von 5 Sternen, " + b[1] + (b[1] === 1 ? " Bewertung" : " Bewertungen"));
        s.innerHTML = '<span class="sterne">' + sterne(b[0]) + "</span> " + b[0].toFixed(1).replace(".", ",") + " (" + b[1] + ")";
        var t = $(".t", k); (t || $(".n", k)).insertAdjacentElement("afterend", s);
      });
    });
  }
  function preiseSetzen() {
    kachelSterne();
    var akt = window.DGR && DGR.aktionAktiv(DG.aktion);
    $$(".pr[data-netto]").forEach(function (e) {
      var n = parseFloat(e.dataset.netto);
      if (isNaN(n)) return;
      var ab = e.dataset.ab ? "ab " : "";
      // Preisaktion (Black Week): bisheriger Preis durchgestrichen = niedrigster Preis der letzten 30 Tage (§ 11 PAngV)
      var neu = e.dataset.neu ? parseFloat(e.dataset.neu) : (akt && !e.dataset.oa ? DGR.stueckpreis(akt, n) : n);
      // Preis während der Aktion erhöht: Rabatt gilt, aber ohne Streichpreis (sonst irreführend, § 11 PAngV)
      if (akt && neu < n && e.dataset.ohne) e.textContent = ab + preisText(neu);
      else if (akt && neu < n) e.innerHTML = '<s class="vorher" title="Niedrigster Preis der letzten 30 Tage">' + esc(preisText(n)) + '</s> <span class="neu">' + esc(ab + preisText(neu)) + '</span> <span class="minus">−' + akt.prozent + ' %</span>';
      else e.textContent = ab + preisText(n);
    });
    $$(".aktion-hinweis").forEach(function (e) {
      e.hidden = !akt || !!e.dataset.oa;
      if (akt) e.innerHTML = '<span class="a1">' + esc(akt.name + ": " + akt.prozent + " % auf alles, ohne Code, bis " + (akt.bis_text || new Date(akt.bis).toLocaleString("de-DE")) + "." + (akt.ausgenommen_text ? " " + akt.ausgenommen_text : "")) + '</span> <span class="a2">Nicht mit Gutscheinen kombinierbar. Durchgestrichen: niedrigster Preis der letzten 30 Tage.</span>';
    });
    $$(".steuer").forEach(function (e) { e.textContent = steuerText() + (landCode === "DE" ? (e.dataset.zusatz || "") : ", zzgl. Versand"); });
    $$(".seg button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.modus === modus)); });
    $$(".nur-gewerbe").forEach(function (e) { e.hidden = !istGewerbe(); });
    $$(".nur-privat").forEach(function (e) { e.hidden = istGewerbe(); });
    var f = $(".fuss .steuerhinweis");
    var ausland = landCode !== "DE" ? " Preise für Lieferung nach " + DGR.landVon(VERSAND, landCode).n + ", Versandkosten siehe Warenkorb." : " Versandkostenfrei innerhalb Deutschlands.";
    if (f) f.textContent = (istGewerbe() ? "Preisanzeige für Gewerbekunden: alle Preise netto " + steuerText() + "." : "Alle Preise " + steuerText() + ".") + ausland;
  }
  function preiseZeigen() { preiseSetzen(); document.dispatchEvent(new CustomEvent("dg:modus")); }

  /* ---------- Warenkorb ---------- */
  function korb() { return lies("dg-korb", []); }
  function korbSpeichern(k) { schreib("dg-korb", k); korbZaehler(); }
  function korbZaehler() {
    var n = korb().reduce(function (s, p) { return s + p.menge; }, 0);
    $$(".korb b").forEach(function (b) { b.textContent = n; });
  }
  function inDenKorb(sku, menge) {
    var k = korb(), p = k.filter(function (x) { return x.sku === sku; })[0];
    if (p) p.menge = Math.min(99, p.menge + menge); else k.push({ sku: sku, menge: menge });
    korbSpeichern(k); zaehlen("warenkorb");
    var c = $(".korb"); if (c) { c.classList.remove("bump"); void c.offsetWidth; c.classList.add("bump"); }
  }

  /* ---------- Einwilligung (Cookie-Banner, Lenn 2026-11-20) ----------
     Notwendig (Warenkorb, Anmeldung, Preisanzeige) braucht keine Einwilligung. Komfort = Verlauf für „Für Sie ausgewählt“.
     Marketing = Google Ads, nur wenn in site.json eine google_ads_id steht; Google lädt erst nach Zustimmung (kein Laden vorher). */
  var EINW_VERSION = 1;
  function einwilligung() { var e = lies("dg-einwilligung", null); return e && e.v === EINW_VERSION ? e : null; }
  function darf(k) { var e = einwilligung(); return !!(e && e[k]); }
  function einwilligungSetzen(komfort, marketing, partner) {
    var vorher = einwilligung();
    schreib("dg-einwilligung", { v: EINW_VERSION, komfort: !!komfort, marketing: !!(marketing && DG.ads), partner: !!partner, zeit: new Date().toISOString() });
    if (!komfort) { schreib("dg-gesehen", null); schreib("dg-gekauft", null); }
    if (!partner) schreib("dg-partner", null); else partnerMerken();
    if (vorher && vorher.marketing && !marketing) {
      // Google-Cookies löschen und neu laden, damit nichts mehr läuft
      document.cookie.split(";").forEach(function (c) {
        var n = c.split("=")[0].trim();
        if (/^(_gcl|_ga|_gid|_gac)/.test(n)) ["", "; domain=" + location.hostname, "; domain=." + location.hostname.replace(/^www\./, "")].forEach(function (dm) {
          document.cookie = n + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/" + dm;
        });
      });
      location.reload(); return;
    }
    googleLaden();
    if ($("#auswahl")) startseiteAuswahl();
  }
  /* ---------- Partnerprogramm (Lenn 2026-11-27) ----------
     Partnerlink …/?p=CODE. Der Code bleibt 30 Tage im Browser, aber NUR mit Einwilligung „Partner-Empfehlung“ (§ 25 TDDDG).
     Ohne Einwilligung gilt er nur auf dieser Seite; an der Kasse kann man ihn immer von Hand eintragen. */
  var PARTNER_TAGE = 30;
  var partnerAusLink = (function () { var c = (URLQ.get("p") || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); return /^[A-Z0-9]{4,12}$/.test(c) ? c : ""; })();
  function partnerMerken() {
    if (partnerAusLink && darf("partner")) schreib("dg-partner", { code: partnerAusLink, bis: Date.now() + PARTNER_TAGE * 864e5 });
  }
  function partnerCode() {
    var p = darf("partner") ? lies("dg-partner", null) : null;
    if (p && p.bis > Date.now() && p.code) return p.code;
    if (p) schreib("dg-partner", null);
    return partnerAusLink;
  }
  function googleLaden() {
    if (!DG.ads || !darf("marketing") || window.gtag) return;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    gtag("consent", "default", { ad_storage: "granted", ad_user_data: "granted", ad_personalization: "granted", analytics_storage: "denied" });
    gtag("js", new Date()); gtag("config", DG.ads);
    var s = document.createElement("script"); s.async = true; s.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(DG.ads);
    document.head.appendChild(s);
  }
  function banner(mitEinstellungen) {
    var alt = $(".einw"); if (alt) alt.remove();
    var e = einwilligung() || {};
    var box = document.createElement("div");
    box.className = "einw"; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Cookie-Einstellungen");
    function zeile(name, titel, text, an, fest) {
      return '<label class="einw-zeile"><input type="checkbox" name="' + name + '"' + (an ? " checked" : "") + (fest ? " disabled" : "") + '><span><b>' + titel + "</b>" + text + "</span></label>";
    }
    box.innerHTML = '<div class="einw-in"><p><b>Cookies und Speicher</b> Wir speichern in Ihrem Browser nur, was der Shop braucht (Warenkorb, Anmeldung, Preisanzeige). ' +
      "Mit Ihrer Zustimmung merken wir uns zusätzlich, welche Produkte Sie angesehen und gekauft haben, um sie Ihnen auf der Startseite wieder zu zeigen" +
      (DG.ads ? ", messen mit Google Ads, ob Käufe über unsere Anzeigen kamen," : "") + " und merken uns den Code eines Partners, über dessen Link Sie kamen" + '. Sie können das jederzeit unter „Cookie-Einstellungen“ unten auf der Seite ändern. ' +
      '<a href="' + B + '/datenschutz/">Datenschutz</a></p>' +
      '<div class="einw-wahl"' + (mitEinstellungen ? "" : " hidden") + ">" +
      zeile("noetig", "Notwendig", "Warenkorb, Anmeldung, Privat/Gewerbe, Lieferland. Immer aktiv.", true, true) +
      zeile("komfort", "Komfort", "Zuletzt angesehene und gekaufte Produkte auf der Startseite. Bleibt nur in Ihrem Browser.", e.komfort) +
      (DG.ads ? zeile("marketing", "Marketing", "Google Ads Conversion-Messung (Google Ireland Ltd.; Übermittlung in die USA möglich).", e.marketing) : "") +
      zeile("partner", "Partner-Empfehlung", "Kamen Sie über den Link eines Partners, merken wir uns dessen Code " + PARTNER_TAGE + " Tage in Ihrem Browser, damit er für Ihre Bestellung eine Provision bekommt.", e.partner) +
      "</div>" +
      '<div class="einw-knoepfe"><button type="button" class="btn sec" data-a="alle">Alle akzeptieren</button>' +
      '<button type="button" class="btn sec" data-a="noetig">Nur notwendige</button>' +
      '<button type="button" class="btn sec" data-a="' + (mitEinstellungen ? "speichern" : "einst") + '">' + (mitEinstellungen ? "Auswahl speichern" : "Einstellungen") + "</button></div></div>";
    document.body.appendChild(box);
    box.addEventListener("click", function (ev) {
      var k = ev.target.closest("button[data-a]"); if (!k) return;
      var a = k.dataset.a;
      if (a === "einst") { $(".einw-wahl", box).hidden = false; k.dataset.a = "speichern"; k.textContent = "Auswahl speichern"; return; }
      var f = function (n) { var i = $('input[name="' + n + '"]', box); return !!(i && i.checked); };
      box.remove();
      if (a === "alle") einwilligungSetzen(true, true, true);
      else if (a === "noetig") einwilligungSetzen(false, false, false);
      else einwilligungSetzen(f("komfort"), f("marketing"), f("partner"));
    });
  }
  document.addEventListener("click", function (ev) {
    if (ev.target.closest(".einw-oeffnen")) { ev.preventDefault(); banner(true); }
  });

  // Verlauf nur im Browser (localStorage), geht nie an den Server; nur mit Einwilligung „Komfort“.
  function verlaufMerken(schluessel, slug) {
    if (!darf("komfort")) return;
    var l = lies(schluessel, []).filter(function (s) { return s !== slug; });
    l.unshift(slug); schreib(schluessel, l.slice(0, 30));
  }
  // Startseite „Ausgewählte Produkte“ (Lenn 2026-11-20): zuerst Gekauftes, dann zuletzt Angesehenes, Rest zufällig
  function startseiteAuswahl() {
    var sek = $("#auswahl"); if (!sek) return;
    var raster = $(".raster", sek), titel = $("h2", sek), ANZAHL = 10;
    index().then(function (ix) {
      var nachSlug = {};
      ix.produkte.forEach(function (p) { if (p.p && p.b) nachSlug[p.s] = p; });
      var eigene = [], drin = {};
      (darf("komfort") ? lies("dg-gekauft", []).concat(lies("dg-gesehen", [])) : []).forEach(function (s) {
        if (nachSlug[s] && !drin[s] && eigene.length < ANZAHL) { eigene.push(nachSlug[s]); drin[s] = 1; }
      });
      var rest = Object.keys(nachSlug).filter(function (s) { return !drin[s]; });
      for (var i = rest.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = rest[i]; rest[i] = rest[j]; rest[j] = t; }
      var liste = eigene.concat(rest.slice(0, ANZAHL - eigene.length).map(function (s) { return nachSlug[s]; }));
      var reserve = rest.slice(ANZAHL - eigene.length).map(function (s) { return nachSlug[s]; });
      function kachel(p) {
        var breiten = p.skus && p.skus.length > 1 && /hauben/i.test(p.u) ? " · " + p.skus.length + " Breiten" : "";
        return '<a class="p" href="' + B + "/produkt/" + esc(p.s) + '/"><div class="ph"><img src="' + esc(p.b) + '" alt="" loading="lazy"></div>' +
          '<p class="n">' + esc(p.n) + '</p><span class="t">' + esc(p.h || "") + breiten + "</span>" +
          '<div><span class="pr" data-netto="' + p.p.toFixed(2) + '"' + (p.ab ? " data-ab=1" : "") + (p.oa ? " data-oa=1" : "") + '></span><span class="steuer"></span></div></a>';
      }
      // Lenn 2026-12-02: keine Produkte ohne Bild. Lädt ein Foto nicht (toter Link beim Lieferanten), rückt ein anderes Produkt nach.
      function bildPruefen(img) {
        var erledigt = false;
        function ersetzen() {
          if (erledigt) return; erledigt = true;
          var a = img.closest("a.p"); if (!a || !a.parentNode) return;
          var p = reserve.shift();
          if (!p) { a.style.display = "none"; return; }
          var tmp = document.createElement("div"); tmp.innerHTML = kachel(p);
          var neu = tmp.firstChild; a.parentNode.replaceChild(neu, a);
          bildPruefen($("img", neu)); preiseSetzen();
        }
        img.addEventListener("error", ersetzen);
        if (img.complete && !img.naturalWidth && img.getAttribute("src")) ersetzen();
      }
      raster.innerHTML = liste.map(kachel).join("");
      $$("img", raster).forEach(bildPruefen);
      if (eigene.length) {
        titel.innerHTML = 'Für Sie ausgewählt <button type="button" class="verlauf-weg klein">Verlauf löschen</button>';
        $(".verlauf-weg", titel).addEventListener("click", function () {
          var e = einwilligung() || {};
          einwilligungSetzen(false, !!e.marketing, !!e.partner);
        });
      } else titel.textContent = "Ausgewählte Produkte";
      preiseSetzen();
    }).catch(function () { /* stehende Auswahl bleibt */ });
  }

  var indexVersprechen = null;
  function index() {
    if (!indexVersprechen) indexVersprechen = fetch(B + "/produkte-index.json" + (DG.v ? "?v=" + DG.v : "")).then(function (r) { return r.json(); });
    return indexVersprechen;
  }

  /* ---------- Server ---------- */
  function sitzung() { var s = lies("dg-sitzung", null); if (s && s.bis < Date.now()) { schreib("dg-sitzung", null); return null; } return s; }
  function api(pfad, daten, methode) {
    if (!DG.api) return Promise.reject(new Error("offline"));
    var s = sitzung(), kopf = { "Content-Type": "application/json" };
    if (s) kopf.Authorization = "Bearer " + s.token;
    return fetch(DG.api + pfad, { method: methode || (daten ? "POST" : "GET"), headers: kopf, body: daten ? JSON.stringify(daten) : undefined })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.status === 401 && s) { schreib("dg-sitzung", null); kontoKopf(); }
          if (!r.ok) throw new Error(j.fehler || "Der Server ist gerade nicht erreichbar.");
          return j;
        });
      });
  }
  function offlineHinweis(ziel) {
    ziel.innerHTML = '<p class="meldung">Kundenkonto, Bestellverfolgung und Bewertungen werden freigeschaltet, sobald der Shop-Server läuft. ' +
      'Bestellen können Sie trotzdem schon, als Gast über den Warenkorb.</p>';
  }
  function kontoKopf() {
    var s = sitzung();
    $$(".konto-link").forEach(function (a) { a.innerHTML = s ? "Mein Konto" : 'Anmelden<span class="lang"> | Konto anlegen</span>'; });
  }

  /* ---------- Produktseite ---------- */
  function produktseite() {
    var art = $(".produkt"); if (!art) return;
    var m = location.pathname.match(/\/produkt\/([^/]+)\/?$/);
    if (m) verlaufMerken("dg-gesehen", decodeURIComponent(m[1]));
    zaehlen("produkt");
    var wahl = $(".variante", art);
    function variante() {
      if (!wahl) return null;
      return wahl.options[wahl.selectedIndex];
    }
    function zeigen() {
      var o = variante(); if (!o) return;
      $(".sku", art).textContent = o.value;
      var pr = $(".preis-gross .pr", art);
      if (o.dataset.netto) { pr.dataset.netto = o.dataset.netto; if (ohneStreich(o.value)) pr.dataset.ohne = "1"; else delete pr.dataset.ohne; pr.hidden = false; $(".preis-gross .steuer", art).hidden = false; $(".anfrage", art).hidden = true; $(".kaufen", art).disabled = false; }
      else { pr.hidden = true; $(".preis-gross .steuer", art).hidden = true; $(".anfrage", art).hidden = false; $(".kaufen", art).disabled = true; }
      $(".masse", art).textContent = o.dataset.masse || "";
      $(".lieferzeit", art).textContent = o.dataset.lieferzeit || "";
      $(".kaufen", art).dataset.sku = o.value;
      preiseSetzen();
    }
    if (wahl) {
      // Link aus Google Shopping: ?v=SKU wählt die Variante vor
      var vor = new URLSearchParams(location.search).get("v");
      if (vor) for (var i = 0; i < wahl.options.length; i++) if (wahl.options[i].value === vor) wahl.selectedIndex = i;
      wahl.addEventListener("change", zeigen); zeigen();
    }
    $$(".daumen button", art).forEach(function (b) {
      b.addEventListener("click", function () {
        $(".gross img", art).src = b.dataset.bild;
        $$(".daumen button", art).forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      });
    });
    var k = $(".kaufen", art);
    if (k) k.addEventListener("click", function () {
      var m = Math.max(1, Math.min(99, parseInt($(".kauf input", art).value, 10) || 1));
      inDenKorb(k.dataset.sku, m);
      k.textContent = "Im Warenkorb ✓";
      setTimeout(function () { k.textContent = "In den Warenkorb"; }, 1600);
    });
    bewertungen(art.dataset.slug);
  }

  function sterne(n) { var s = ""; for (var i = 1; i <= 5; i++) s += i <= Math.round(n) ? "★" : "☆"; return s; }
  function bewertungen(slug) {
    var box = $("#bewertungen"); if (!box) return;
    var liste = $(".liste", box), form = $("form", box), hinweis = $(".bew-hinweis", box), start = Date.now();
    if (!DG.api) { liste.innerHTML = '<p class="klein">Bewertungen werden freigeschaltet, sobald der Shop-Server läuft.</p>'; return; }
    // Link aus der Bewertungs-Erinnerung: ?bestellung=…&k=… kennzeichnet die Bewertung als verifizierten Kauf
    var q = urlq(), kauf = q.get("bestellung") && q.get("k") ? { bestellung: q.get("bestellung"), k: q.get("k") } : null;
    // darf: "ja" = angemeldet, "offen" = ohne Konto (Vorname + E-Mail), "schon_bewertet"
    function laden() {
      return api("/bewertungen?produkt=" + encodeURIComponent(slug)).then(function (d) {
        $(".schnitt", box).textContent = d.anzahl ? sterne(d.schnitt) + " " + d.schnitt.toFixed(1).replace(".", ",") + " von 5 (" + d.anzahl + ")" : "";
        var vt = d.verteilung || {}, balken = d.anzahl ? '<div class="verteilung">' + [5, 4, 3, 2, 1].map(function (k) {
          var n = vt[k] || 0;
          return '<div><span>' + k + ' ★</span><i><b style="width:' + Math.round(n / d.anzahl * 100) + '%"></b></i><span>' + n + (n === 1 ? " Person" : " Personen") + "</span></div>";
        }).join("") + "</div>" : "";
        liste.innerHTML = balken + (d.liste.length ? d.liste.map(function (b) {
          return '<div class="bewertung"><span class="sterne">' + sterne(b.sterne) + "</span>" + (b.titel ? " <b>" + esc(b.titel) + "</b>" : "") +
            (b.verifiziert ? ' <span class="klein verifiziert">✓ Verifizierter Kauf</span>' : "") + (b.belohnt ? ' <span class="klein">· mit 5-%-Gutschein bedankt</span>' : "") +
            (b.text ? "<p>" + esc(b.text) + "</p>" : "<br>") + '<span class="klein">' + esc(b.name) + " am " + new Date(b.datum).toLocaleDateString("de-DE") + "</span></div>";
        }).join("") : d.anzahl ? "" : '<p class="klein">Noch keine Bewertungen. Seien Sie die oder der Erste!</p>');
        var gast = d.darf === "offen";
        form.hidden = !(gast || d.darf === "ja");
        form.querySelectorAll(".bew-gast").forEach(function (x) { x.hidden = !gast; });
        form.elements.name.required = gast;
        $(".bew-mail-feld", form).hidden = !gast || !!kauf; form.elements.email.required = false;
        nlZeigen();
        $(".bew-verifiziert", form).hidden = !(gast && kauf);
        hinweis.textContent = d.darf === "schon_bewertet" ? "Sie haben dieses Produkt bereits bewertet. Vielen Dank!" : "";
        if (location.hash === "#bewertungen") box.scrollIntoView();
      }).catch(function () { liste.innerHTML = '<p class="klein">Bewertungen konnten nicht geladen werden.</p>'; });
    }
    // Newsletter-Häkchen nur mit E-Mail-Adresse (angemeldet bzw. über den Link aus der Mail ist sie bekannt)
    function nlZeigen() {
      var mit = !$(".bew-gast", form).hidden ? (!!kauf || /@/.test(form.elements.email.value)) : true;
      $(".nl-bew", form).hidden = !mit; if (!mit) form.elements.newsletter.checked = false;
    }
    form.elements.email.addEventListener("input", nlZeigen);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var f = new FormData(form), st = $(".status", form), k = $("button[type=submit]", form);
      var daten = { produkt: slug, sterne: +f.get("sterne"), titel: f.get("titel"), text: f.get("text"), name: f.get("name") || "", email: f.get("email") || "",
        website: f.get("website") || "", dauer: Date.now() - start, newsletter: !!f.get("newsletter") };
      // Über den Link aus der Mail zählt die Adresse der Bestellung; das Feld ist dann ausgeblendet
      if (kauf) { daten.bestellung = kauf.bestellung; daten.k = kauf.k; }
      var nl = daten.newsletter;
      k.disabled = true;
      api("/bewertungen", daten)
        .then(function () { form.reset(); st.textContent = ""; return laden(); })
        .then(function () {
          form.hidden = true;
          hinweis.textContent = "Danke! Ihre Bewertung ist jetzt sichtbar." + (nl ? " Für den Newsletter haben wir Ihnen eine E-Mail zur Bestätigung geschickt." : "");
        })
        .catch(function (err) {
          st.className = "status meldung fehler"; st.textContent = err.message;

        })
        .then(function () { k.disabled = false; });
    });
    laden();
  }

  /* ---------- Kategorie: Filter und Sortierung ---------- */
  function kategorieseite() {
    var r = $(".raster[data-filter]"); if (!r) return;
    var karten = $$(".p", r), aktiv = "";
    function anwenden() {
      karten.forEach(function (k) { k.hidden = aktiv && k.dataset.unter !== aktiv; });
      $$(".chips button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.unter === aktiv)); });
    }
    $$(".chips button").forEach(function (b) { b.addEventListener("click", function () { aktiv = b.dataset.unter; anwenden(); }); });
    var sort = $("#sortierung");
    if (sort) sort.addEventListener("change", function () {
      var v = sort.value;
      karten.sort(function (a, b) {
        if (v === "name") return a.dataset.name.localeCompare(b.dataset.name, "de");
        var pa = parseFloat(a.dataset.preis) || 1e9, pb = parseFloat(b.dataset.preis) || 1e9;
        return v === "preis-ab" ? pb - pa : pa - pb;
      }).forEach(function (k) { r.appendChild(k); });
    });
    var h = decodeURIComponent(location.hash.slice(1));
    if (h && $$(".chips button").some(function (b) { return b.dataset.unter === h; })) aktiv = h;
    anwenden();
  }

  // Warenkorb: „Das könnte Ihnen auch gefallen“ (Lenn 2026-12-01) aus den Empfehlungen der Artikel im Korb (Index-Feld „e“)
  function empfehlungZeigen(ix) {
    var sek = $("#korb-empfehlung"); if (!sek) return;
    var k = korb(), imKorb = {}, gesehen = {}, runden = [];
    k.forEach(function (p) { var a = ix.artikel[p.sku]; if (a) imKorb[a.s] = 1; });
    ix.produkte.forEach(function (p, i) { if (imKorb[p.s]) runden.push((p.e || []).slice()); });
    var wahl = [];
    // reihum aus jedem Korbartikel die nächste Empfehlung, damit alle Artikel vertreten sind
    for (var r = 0; wahl.length < 8 && runden.some(function (l) { return l.length; }); r++) {
      runden.forEach(function (l) {
        while (l.length && wahl.length < 8) {
          var q = ix.produkte[l.shift()];
          if (q && q.p && !imKorb[q.s] && !gesehen[q.s]) { gesehen[q.s] = 1; wahl.push(q); break; }
        }
      });
    }
    sek.hidden = !wahl.length;
    $(".leiste", sek).innerHTML = wahl.map(karteHtml).join("");
    // Stellfüße-Hinweis, wenn ein Möbel oder Standgerät im Korb liegt (Index-Feld „f“)
    var bf = $("#korb-fuesse");
    if (bf) bf.hidden = fuesseWeg() || !ix.produkte.some(function (p) { return p.f && imKorb[p.s]; });
  }
  // Stellfüße-Hinweis wegklicken: gilt bis zum Schließen des Browsers (sessionStorage, nur Bedienkomfort)
  // Markenband (Lenn 2026-12-02): läuft langsam durch, lässt sich aber jederzeit wischen/scrollen (auch am Handy)
  function markenband() {
    var band = $(".marken .band"); if (!band) return;
    var spur = $(".spur", band), satz = [].slice.call(spur.children);  // ein Satz Karten (+ Kopie aus dem HTML)
    var ruhig = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    var pause = 0, x = 0, letzte = 0, n = satz.length / 2;
    // Länge eines Satzes = Abstand von Karte 1 zur ersten Karte der Kopie
    function periode() { var a = spur.children[0], b = spur.children[n]; return b && a ? b.offsetLeft - a.offsetLeft : 0; }
    // so viele Kopien anhängen, dass auch breite Bildschirme nie ans Ende kommen (2 Sätze + Bildschirmbreite)
    function auffuellen() {
      var p = periode(); if (!p) return;
      while (spur.scrollWidth < 2 * p + band.clientWidth + 50) {
        satz.slice(0, n).forEach(function (k) { var c = k.cloneNode(true); c.setAttribute("aria-hidden", "true"); c.tabIndex = -1; spur.appendChild(c); });
      }
    }
    auffuellen(); window.addEventListener("resize", auffuellen);
    function wickeln() {
      var p = periode(); if (!p) return;
      if (x >= p) { x -= p; band.scrollLeft = x; }                    // endlos: einen Satz zurück, sieht gleich aus
      else if (x < 1 && Date.now() < pause) { x += p; band.scrollLeft = x; }
    }
    function anhalten() { pause = Date.now() + 2500; }
    ["pointerdown", "touchstart", "wheel", "focusin"].forEach(function (e) { band.addEventListener(e, anhalten, { passive: true }); });
    band.addEventListener("mouseenter", function (ev) { if (ev.pointerType !== "touch") pause = Infinity; });
    band.addEventListener("mouseleave", function () { pause = Date.now() + 800; });
    band.addEventListener("scroll", function () {
      if (Math.abs(band.scrollLeft - x) > 2) { x = band.scrollLeft; wickeln(); }  // selbst gewischt/gescrollt
    }, { passive: true });
    if (ruhig) return;
    function schritt(t) {
      var dt = letzte ? Math.min(64, t - letzte) : 16; letzte = t;
      if (Date.now() > pause) { x += dt * 0.04; wickeln(); band.scrollLeft = x; }
      requestAnimationFrame(schritt);
    }
    requestAnimationFrame(schritt);
  }
  function fuesseWeg() { try { return sessionStorage.getItem("dg-bf-weg") === "1"; } catch (e) { return false; } }
  function fuesseHinweis() {
    $$("[data-bf-hinweis]").forEach(function (h) {
      if (fuesseWeg()) h.hidden = true;
      var b = $(".bf-zu", h);
      if (b) b.addEventListener("click", function () {
        try { sessionStorage.setItem("dg-bf-weg", "1"); } catch (e) {}
        $$("[data-bf-hinweis]").forEach(function (x) { x.hidden = true; });
      });
    });
  }

  /* ---------- Suche ---------- */
  function karteHtml(p) {
    return '<a class="p" href="' + B + "/produkt/" + p.s + '/"><div class="ph">' + (p.b ? '<img src="' + esc(p.b) + '" alt="" loading="lazy">' : "") +
      '</div><p class="n">' + esc(p.n) + '</p><span class="t">' + esc(p.h || "") + "</span>" +
      (p.p ? '<div><span class="pr" data-netto="' + p.p + '"' + (p.ab ? ' data-ab="1"' : "") + (p.oa ? ' data-oa="1"' : "") + '></span><span class="steuer"></span></div>' : '<span class="anfrage">Preis auf Anfrage</span>') + "</a>";
  }
  function suchseite() {
    var ziel = $("#treffer"); if (!ziel) return;
    var q = (new URLSearchParams(location.search).get("q") || "").trim();
    $$(".suche input").forEach(function (i) { i.value = q; });
    if (!q) { ziel.innerHTML = '<p class="klein">Bitte einen Suchbegriff eingeben.</p>'; return; }
    index().then(function (ix) {
      var w = q.toLowerCase().split(/\s+/);
      var t = ix.produkte.filter(function (p) {
        var hay = (p.n + " " + p.k + " " + p.u + " " + (p.h || "") + " " + p.skus.join(" ")).toLowerCase();
        return w.every(function (x) { return hay.indexOf(x) >= 0; });
      });
      $("#anzahl").textContent = t.length + " Treffer für „" + q + "“";
      ziel.innerHTML = t.map(karteHtml).join("") || '<p class="klein">Nichts gefunden. Versuchen Sie einen anderen Begriff oder eine Artikelnummer.</p>';
      preiseSetzen();
    });
  }

  /* ---------- Warenkorb und Kasse ---------- */
  var gutschein = null;  // { code, prozent } nach erfolgreicher Prüfung
  var guthaben = null;   // { code, rest } Shop-Guthaben aus dem Partnerprogramm (DGP-…), wird vom Zahlbetrag abgezogen
  var ustidOk = false;   // Unternehmer mit von der EU bestätigter USt-IdNr. (steuerfreie innergemeinschaftliche Lieferung)
  function r2(x) { return Math.round(x * 100) / 100; }
  function rechnen(ix) {
    var pos = korb().map(function (p) { var a = ix.artikel[p.sku]; return a && a.p ? { sku: p.sku, menge: p.menge, a: a } : null; }).filter(Boolean);
    var g = DGR.gesamtRechnen(VERSAND, landCode, pos, gutschein ? (gutschein.betrag ? { betrag: gutschein.betrag } : gutschein.prozent) : 0, istGewerbe() && ustidOk, DG.aktion);
    g.pos = pos;
    g.anrechnung = guthaben ? r2(Math.min(guthaben.rest, g.brutto)) : 0;
    g.zahlbetrag = r2(g.brutto - g.anrechnung);
    return g;
  }
  function kasse() {
    var ziel = $("#korb-liste"); if (!ziel) return;
    var form = $("#bestellung"), sum = $("#summe");
    if (form) { var kasseGezaehlt = false; form.addEventListener("focusin", function () { if (!kasseGezaehlt) { kasseGezaehlt = true; zaehlen("kasse", "", true); } }); }
    if (korb().length) zaehlen("korbseite", "", true);
    index().then(function (ix) {
      function zeichnen() {
        var r = rechnen(ix);
        // Artikel ohne Preis oder nicht mehr im Sortiment still entfernen
        if (r.pos.length !== korb().length) korbSpeichern(r.pos.map(function (p) { return { sku: p.sku, menge: p.menge }; }));
        if (!r.pos.length) { ziel.innerHTML = '<p>Ihr Warenkorb ist leer. <a href="' + B + '/">Weiter einkaufen</a></p>'; form.hidden = true; sum.hidden = true; if ($("#korb-empfehlung")) $("#korb-empfehlung").hidden = true; return; }
        form.hidden = false; sum.hidden = false;
        ziel.innerHTML = r.pos.map(function (p) {
          return '<div class="posten" data-sku="' + esc(p.sku) + '">' + (p.a.b ? '<img src="' + esc(p.a.b) + '" alt="">' : "<span></span>") +
            '<div><a href="' + B + "/produkt/" + p.a.s + '/">' + esc(p.a.n) + '</a><div class="klein">Art.-Nr. ' + esc(p.sku) + " · Lieferzeit " + esc(p.a.l || "auf Anfrage") + (p.a.sp ? " · Spedition" : "") +
            '</div><div class="menge"><label class="sr" for="m-' + esc(p.sku) + '">Menge</label><input id="m-' + esc(p.sku) + '" type="number" min="1" max="99" value="' + p.menge + '"><button class="weg" type="button">Entfernen</button></div></div>' +
            '<div><span class="pr" data-netto="' + (p.a.p * p.menge).toFixed(2) + '" data-neu="' + (DGR.stueckpreis(DG.aktion, p.a.p, null, p.sku) * p.menge).toFixed(2) + '"' + (ohneStreich(p.sku) ? ' data-ohne="1"' : '') + '></span></div></div>';
        }).join("");
        var g = istGewerbe();
        var faktor = g ? 1 : 1 + r.satz / 100;
        var st = String(r.satz).replace(".", ",");
        var de = r.land.c === "DE";
        var versandText = de ? "Versand (Deutschland)" : "Versand nach " + esc(r.land.n);
        var hinweis = { IG: "Steuerfreie innergemeinschaftliche Lieferung: Ihre USt-IdNr. wurde bei der EU bestätigt.",
          AUSFUHR: "Steuerfreie Ausfuhr. Einfuhrumsatzsteuer, Zoll und Gebühren in " + esc(r.land.n) + " zahlen Sie bei der Zustellung.",
          OSS: "Mit der Umsatzsteuer des Lieferlandes (" + st + " %)." }[r.art] || "";
        sum.innerHTML = "<div><span>Warenwert " + (g || r.satz === 0 ? "netto" : "inkl. MwSt.") + "</span><b>" + eur(r2(r.warenwert * faktor)) + "</b></div>" +
          (gutschein ? "<div><span>Gutschein " + esc(gutschein.code) + " (" + (gutschein.betrag ? eur(gutschein.betrag) + " brutto" : gutschein.prozent + " %") + ")</span><b>−" + eur(r2(r.rabatt * faktor)) + "</b></div>" : "") +
          "<div><span>" + versandText + (r.zuschlag ? " (inkl. Frachtzuschlag)" : "") + "</span><b>" + (r.versand ? eur(r2(r.versand * faktor)) : "kostenlos") + "</b></div>" +
          (r.satz === 0 ? "<div><span>Umsatzsteuer</span><b>0,00 €</b></div>" :
            g ? "<div><span>zzgl. " + st + " % MwSt.</span><b>" + eur(r.mwst) + "</b></div>" : "<div><span>darin " + st + " % MwSt.</span><b>" + eur(r.mwst) + "</b></div>") +
          '<div class="gesamt"><span>Gesamtbetrag</span><span>' + eur(r.brutto) + "</span></div>" +
          (guthaben ? "<div><span>Gutschein " + esc(guthaben.code) + "</span><b>−" + eur(r.anrechnung) + '</b></div><div class="gesamt"><span>Zu zahlen</span><span>' + eur(r.zahlbetrag) + "</span></div>" : "") +
          (hinweis ? '<p class="klein">' + hinweis + "</p>" : "") +
          (r.anfrage.length ? '<p class="meldung fehler">' + (r.anfrage.length === 1 ? "„" + esc(r.anfrage[0].a.n) + "“ wird" : r.anfrage.length + " Artikel werden") + " per Spedition geliefert. Nach " + esc(r.land.n) +
            ' erstellen wir dafür ein Versandangebot: <a href="mailto:' + esc(DG.mail) + "?subject=" + encodeURIComponent("Versandangebot " + r.land.n) + "&body=" +
            encodeURIComponent(r.anfrage.map(function (p) { return p.menge + " × " + p.a.n + " (" + p.sku + ")"; }).join("\n")) + '">Angebot anfragen</a>. Artikel im Paketversand können Sie direkt bestellen.</p>' : "") +
          (r.gesperrt.length ? '<p class="meldung fehler">' + esc(r.gesperrt[0].a.n) + " können wir nach " + esc(r.land.n) + " noch nicht liefern.</p>" : "") +
          '<p class="klein">' + (de || r.land.spedition ? "Speditionsware wird bis Bordsteinkante geliefert." : "Fester Versandpreis je Bestellung. Bei sehr großen Mengen oder schweren und sperrigen Geräten können höhere Versandkosten anfallen. Dann melden wir uns vor dem Versand mit dem Mehrbetrag und einer gesonderten Zahlungsaufforderung; sind Sie nicht einverstanden, können Sie kostenlos stornieren. <a href=\"" + B + "/versand/\">Alle Versandpreise</a>") + "</p>";
        empfehlungZeigen(ix);
        preiseSetzen();
        if (info) zahlungZeigen();
      }
      ziel.addEventListener("change", function (e) {
        if (!e.target.matches("input")) return;
        var sku = e.target.closest(".posten").dataset.sku, k = korb();
        k.forEach(function (p) { if (p.sku === sku) p.menge = Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1)); });
        korbSpeichern(k); zeichnen();
      });
      ziel.addEventListener("click", function (e) {
        if (!e.target.matches(".weg")) return;
        var sku = e.target.closest(".posten").dataset.sku;
        korbSpeichern(korb().filter(function (p) { return p.sku !== sku; })); zeichnen();
      });
      document.addEventListener("dg:modus", zeichnen);
      zeichnen();

      if (form.elements.partner && !form.elements.partner.value) form.elements.partner.value = partnerCode();
      // Mit Konto: Adresse vorbelegen
      var s = sitzung();
      if (s && DG.api) api("/konto").then(function (d) {
        var k = d.kunde || {};
        ["name", "firma", "ustid", "strasse", "plz", "ort", "telefon", "email"].forEach(function (f) { if (k[f] && form.elements[f] && !form.elements[f].value) form.elements[f].value = k[f]; });
        $("#gast-hinweis").innerHTML = "Sie bestellen als <b>" + esc(k.email) + "</b>. Die Bestellung erscheint in Ihrem Konto.";
      }).catch(function () {});

      function bestelldaten() {
        var f = new FormData(form), r = rechnen(ix);
        return {
          modus: modus, positionen: r.pos.map(function (p) { return { sku: p.sku, menge: p.menge }; }),
          kunde: { land: landCode, name: f.get("name"), firma: f.get("firma") || "", ustid: f.get("ustid") || "", strasse: f.get("strasse"), plz: f.get("plz"), ort: f.get("ort"),
                   email: f.get("email"), telefon: f.get("telefon") || "", hinweis: f.get("hinweis") || "", werbehinweis: true, keine_werbung: !!f.get("keine_werbung"),
                   liefer: f.get("gleich") ? null : { firma: f.get("l_firma") || "", name: f.get("l_name"), strasse: f.get("l_strasse"), plz: f.get("l_plz"), ort: f.get("l_ort") } },
          zahlart: f.get("zahlart"), agb: !!f.get("agb"), gesamt_brutto: r.brutto, gutschein: gutschein ? gutschein.code : "", guthaben: guthaben ? guthaben.code : "", partner: (f.get("partner") || "").trim(),
          konto_anlegen: !!f.get("konto_anlegen"), passwort: f.get("passwort") || "", bewertungsmail: !!f.get("bewertungsmail"), newsletter: !!f.get("newsletter"),
        };
      }
      function gewerbeFehlt() {
        if (istGewerbe() && !form.elements.gewerbe_bestaetigt.checked) {
          var st = $(".status", form); st.className = "status meldung fehler"; st.textContent = "Bitte bestätigen Sie, dass Sie als Unternehmer bestellen, oder wechseln Sie oben auf „Privat“.";
          return true;
        }
        return false;
      }
      function fertig(d, email) {
        if (d.sitzung) schreib("dg-sitzung", d.sitzung);
        index().then(function (ix) {
          korb().forEach(function (p) { var a = ix.artikel[p.sku]; if (a) verlaufMerken("dg-gekauft", a.s); });
        }).catch(function () {}).then(function () { korbSpeichern([]); });
        // E-Mail nicht in die Adresse (sonst ginge sie mit der Seitenadresse an Google), sondern nur für diesen Tab merken
        try { sessionStorage.setItem("dg-bestellung", JSON.stringify({ nr: d.nr, email: d.email || email })); } catch (e) {}
        location.href = B + "/bestellung/?nr=" + encodeURIComponent(d.nr) + "&neu=1";
      }

      // Kreditkarte und PayPal: wie bei beinundfuss.de erscheinen die PayPal-Knöpfe statt „Zahlungspflichtig bestellen“.
      // Bestellt und gespeichert wird erst, wenn die Zahlung durch ist.
      var info = { aktiv: false }, quelle = null, ppSkript = null;
      function paypalLaden() {
        if (!ppSkript) ppSkript = new Promise(function (ok, nein) {
          var sk = document.createElement("script");
          sk.src = "https://www.paypal.com/sdk/js?client-id=" + encodeURIComponent(info.client_id) +
            "&currency=EUR&intent=capture&components=buttons" + (info.applepay ? ",applepay" : "") + "&locale=de_DE&enable-funding=card,paylater&disable-funding=sepa";
          sk.onload = function () { ok(window.paypal); };
          sk.onerror = function () { ppSkript = null; nein(new Error("PayPal konnte nicht geladen werden.")); };
          document.head.appendChild(sk);
        });
        return ppSkript;
      }
      // Apple Pay über PayPal (Lenn 2026-12-04): nur in Safari auf Apple-Geräten mit Karte in der Wallet sichtbar.
      // Ablauf: Apple-Pay-Blatt → PayPal prüft den Händler → /bezahlen/start legt die PayPal-Bestellung an →
      // confirmOrder mit dem Apple-Token → /bezahlen/abschluss zieht ein und speichert (wie bei PayPal und Karte).
      var apSkript = null;
      function appleLaden() {
        if (!apSkript) apSkript = new Promise(function (ok, nein) {
          var sk = document.createElement("script");
          sk.src = "https://applepay.cdn-apple.com/jsapi/1.latest/apple-pay-sdk.js";
          sk.onload = ok; sk.onerror = function () { apSkript = null; nein(new Error("Apple Pay konnte nicht geladen werden.")); };
          document.head.appendChild(sk);
        });
        return apSkript;
      }
      function applePayMoeglich() {
        try { return !!(window.ApplePaySession && ApplePaySession.supportsVersion(4) && ApplePaySession.canMakePayments()); } catch (e) { return false; }
      }
      function applePayPruefen() {
        var l = form.querySelector(".applepay-art");
        if (!l || !info.aktiv || !info.applepay || !applePayMoeglich()) return;
        l.hidden = false;  // PayPal wird erst geladen, wenn Apple Pay gewählt ist (Datenschutzerklärung)
      }
      function applePayZeigen(feld) {
        Promise.all([paypalLaden(), appleLaden()]).then(function (x) {
          if (quelle !== "applepay") return;
          var pp = x[0], ap = pp.Applepay && pp.Applepay();
          if (!ap) throw new Error("Apple Pay ist gerade nicht verfügbar.");
          return ap.config().then(function (c) {
          if (!c || !c.isEligible) throw new Error("Apple Pay ist gerade nicht verfügbar.");
          if (quelle !== "applepay") return;
          feld.innerHTML = '<apple-pay-button buttonstyle="black" type="buy" locale="de-DE" style="--apple-pay-button-width:100%;--apple-pay-button-height:46px;--apple-pay-button-border-radius:8px;display:block"></apple-pay-button>';
          feld.firstChild.addEventListener("click", function () {
            var st = $(".status", form);
            if (!form.reportValidity() || gewerbeFehlt()) return;
            st.className = "status meldung"; st.textContent = "";
            var betrag = rechnen(ix).zahlbetrag.toFixed(2), daten = bestelldaten(), sitzung;
            try {
              sitzung = new ApplePaySession(4, {
                countryCode: c.countryCode || "DE", currencyCode: "EUR",
                merchantCapabilities: c.merchantCapabilities || ["supports3DS"], supportedNetworks: c.supportedNetworks || ["visa", "masterCard"],
                requiredBillingContactFields: ["postalAddress", "name"],  // PayPal braucht die Rechnungsadresse der Karte
                total: { label: "Domo Gastro", amount: betrag, type: "final" },
              });
            } catch (e) { st.className = "status meldung fehler"; st.textContent = "Apple Pay konnte nicht gestartet werden."; return; }
            sitzung.onvalidatemerchant = function (ev) {
              ap.validateMerchant({ validationUrl: ev.validationURL, displayName: "Domo Gastro" })
                .then(function (v) { sitzung.completeMerchantValidation(v.merchantSession); })
                .catch(function () { sitzung.abort(); st.className = "status meldung fehler"; st.textContent = "Apple Pay ist gerade nicht verfügbar. Bitte eine andere Zahlungsart wählen."; });
            };
            sitzung.onpaymentauthorized = function (ev) {
              st.className = "status meldung"; st.textContent = "Zahlung wird abgeschlossen …";
              var id;
              api("/bezahlen/start", daten).then(function (o) {
                id = o.id;
                return ap.confirmOrder({ orderId: id, token: ev.payment.token, billingContact: ev.payment.billingContact });
              }).then(function () {
                daten.paypal_id = id;
                return api("/bezahlen/abschluss", daten);
              }).then(function (r) {
                sitzung.completePayment(ApplePaySession.STATUS_SUCCESS);
                fertig(r, daten.kunde.email);
              }).catch(function (err) {
                sitzung.completePayment(ApplePaySession.STATUS_FAILURE);
                try { console.error("Apple Pay", err, JSON.stringify(err)); } catch (e) {}
                var technisch = err && (err.paypalDebugId || err.debug_id || (err.details && err.details[0] && err.details[0].issue));
                st.className = "status meldung fehler";
                st.textContent = (err && err.message && !/internal server error/i.test(err.message) ? err.message : "Die Apple-Pay-Zahlung hat nicht geklappt, es wurde nichts abgebucht.") +
                  " Sie können auch Kreditkarte, PayPal oder „Überweisung (Vorkasse)“ wählen." + (technisch ? " (Fehlercode " + technisch + ")" : "");
              });
            };
            sitzung.oncancel = function () { st.className = "status meldung"; st.textContent = "Zahlung abgebrochen. Es wurde nichts abgebucht."; };
            sitzung.begin();
          });
          });
        }).catch(function (err) { feld.textContent = err.message + " Bitte eine andere Zahlungsart wählen."; });
      }
      function zahlungZeigen() {
        var art = (form.querySelector("input[name=zahlart]:checked") || {}).value;
        var sofort = info.aktiv && (art === "Kreditkarte" || art === "PayPal" || art === "Apple Pay");
        var knopf = $("button[type=submit]", form), box = $("#sofort"), feld = $("#paypal-knoepfe");
        var anfrage = rechnen(ix).anfrage.length > 0;  // Speditionsware ins Ausland: nur auf Anfrage
        knopf.hidden = sofort && !anfrage; box.hidden = !sofort || anfrage; knopf.disabled = anfrage;
        if (!sofort || anfrage) return;
        $(".sofort-summe", box).innerHTML = "Jetzt zu zahlen: <b>" + eur(rechnen(ix).zahlbetrag) + "</b>" + (rechnen(ix).satz ? " inkl. MwSt." : "") + (rechnen(ix).versand ? " inkl. Versand." : ", Versand kostenlos.") + "<br>Mit der Zahlung ist Ihre Bestellung verbindlich.";
        var neu = art === "Kreditkarte" ? "card" : art === "Apple Pay" ? "applepay" : "paypal";
        if (quelle === neu) return;
        quelle = neu; feld.textContent = "PayPal wird geladen …";
        if (neu === "applepay") { applePayZeigen(feld); return; }
        paypalLaden().then(function (pp) {
          if (quelle !== neu) return;
          feld.textContent = "";
          // PayPal-Auswahl: zusätzlich „Später bezahlen“ (nach 30 Tagen oder Ratenzahlung, Lenn 2026-12-10),
          // falls PayPal es für diesen Kunden anbietet. Abrechnung wie PayPal: wir bekommen das Geld sofort.
          var quellen = neu === "card" ? [pp.FUNDING.CARD] : [pp.FUNDING.PAYPAL, pp.FUNDING.PAYLATER];
          quellen.forEach(function (fq) {
          var b = pp.Buttons({
            fundingSource: fq,
            style: { layout: "vertical", label: "pay" },
            onClick: function (_, actions) {
              if (!form.reportValidity() || gewerbeFehlt()) return actions.reject();
              $(".status", form).textContent = "";
              return actions.resolve();
            },
            createOrder: function () { return api("/bezahlen/start", bestelldaten()).then(function (x) { return x.id; }); },
            onApprove: function (d) {
              var st = $(".status", form), x = bestelldaten();
              st.className = "status meldung"; st.textContent = "Zahlung wird abgeschlossen …";
              x.paypal_id = d.orderID;
              return api("/bezahlen/abschluss", x).then(function (r) { fertig(r, x.kunde.email); })
                .catch(function (err) { st.className = "status meldung fehler"; st.textContent = err.message; });
            },
            onCancel: function () { var st = $(".status", form); st.className = "status meldung"; st.textContent = "Zahlung abgebrochen. Es wurde nichts abgebucht."; },
            onError: function (err) {
              var st = $(".status", form); st.className = "status meldung fehler";
              st.textContent = (err && err.message && !/^Fehler$/.test(err.message) ? err.message : "Die Zahlung hat nicht geklappt.") + " Sie können auch „Überweisung (Vorkasse)“ wählen.";
            },
          });
          if (b.isEligible()) { var platz = document.createElement("div"); feld.appendChild(platz); b.render(platz); }
          });
        }).catch(function (err) { feld.textContent = err.message + " Bitte „Überweisung (Vorkasse)“ wählen."; });
      }
      form.addEventListener("change", function (e) { if (e.target.name === "zahlart") zahlungZeigen(); });
      document.addEventListener("dg:modus", zahlungZeigen);
      if (DG.api) api("/bezahlen").then(function (x) {
        info = x || { aktiv: false };
        form.querySelectorAll(".sofort-art").forEach(function (l) { l.hidden = !info.aktiv; });
        applePayPruefen();
        zahlungZeigen();
      }).catch(function () {});

      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var st = $(".status", form), r = rechnen(ix);
        if (gewerbeFehlt()) return;
        var daten = bestelldaten();
        var knopf = $("button[type=submit]", form);
        if (!DG.api) {
          // Übergangslösung ohne Server: vorbereitete E-Mail
          var zeilen = r.pos.map(function (p) { return p.menge + " × " + p.a.n + " (Art.-Nr. " + p.sku + ") je " + eur(p.a.p) + " netto"; });
          var text = "Bestellung (" + (istGewerbe() ? "Gewerbe" : "Privat") + ")\n\n" + zeilen.join("\n") + "\n\nSumme: " + eur(r.netto) + " netto, " + eur(r.brutto) + " brutto\nZahlart: " + daten.zahlart +
            "\n\n" + [daten.kunde.firma, daten.kunde.name, daten.kunde.strasse, daten.kunde.plz + " " + daten.kunde.ort, daten.kunde.email, daten.kunde.telefon, daten.kunde.ustid, daten.kunde.hinweis].filter(Boolean).join("\n") +
            (daten.kunde.liefer ? "\n\nLieferadresse:\n" + [daten.kunde.liefer.firma, daten.kunde.liefer.name, daten.kunde.liefer.strasse, daten.kunde.liefer.plz + " " + daten.kunde.liefer.ort].filter(Boolean).join("\n") : "");
          location.href = "mailto:" + DG.mail + "?subject=" + encodeURIComponent("Bestellung Domo Gastro") + "&body=" + encodeURIComponent(text);
          return;
        }
        knopf.disabled = true; st.className = "status meldung"; st.textContent = "Bestellung wird übermittelt …";
        api("/bestellung", daten).then(function (d) { fertig(d, daten.kunde.email); }).catch(function (err) { knopf.disabled = false; st.className = "status meldung fehler"; st.textContent = err.message; });
      });
      // Gutscheincode prüfen und Rabatt in der Summe zeigen
      var gs = $("#gutschein-status");
      $("#gutschein-los").addEventListener("click", function () {
        var code = form.elements.gutschein.value.trim();
        if (!code) { gutschein = null; guthaben = null; gs.textContent = ""; zeichnen(); return; }
        api("/gutschein/pruefen", { code: code }).then(function (d) {
          if (d.art === "wert") {
            // Shop-Guthaben: zusätzlich zu einem Rabatt-Gutschein möglich, Feld wird für einen weiteren Code frei
            guthaben = d; form.elements.gutschein.value = gutschein ? gutschein.code : ""; gs.className = "klein ok";
            gs.textContent = "Gutschein " + d.code + " eingelöst: " + eur(d.rest) + " Guthaben werden vom Zahlbetrag abgezogen."; zeichnen(); return;
          }
          gutschein = d; gs.className = "klein ok"; gs.textContent = d.betrag
            ? "Gutschein eingelöst: " + eur(d.betrag) + " Rabatt." + (d.mindestwert ? " Gilt ab " + eur(d.mindestwert) + " Bestellwert." : "")
            : "Gutschein eingelöst: " + d.prozent + " % Rabatt auf den Warenwert." + (d.mindestwert ? " Gilt ab " + eur(d.mindestwert) + " Warenwert (netto)." : ""); zeichnen();
        }).catch(function (err) { gutschein = null; gs.className = "klein fehler"; gs.textContent = err.message; zeichnen(); });
      });
      form.elements.gutschein.addEventListener("input", function () { if (gutschein) { gutschein = null; gs.textContent = guthaben ? "Gutschein " + guthaben.code + " bleibt eingelöst." : ""; zeichnen(); } });
      // Lieferland: bestimmt Versand, Steuer und PLZ-Format; gemerkt für die Preisanzeige auf allen Seiten
      var landWahl = form.elements.land;
      landWahl.innerHTML = VERSAND.laender.map(function (l) { return '<option value="' + l.c + '"' + (l.c === landCode ? " selected" : "") + ">" + esc(l.n) + "</option>"; }).join("");
      var gl = form.elements.gleich;
      function plzMuster() { return landCode === "DE" ? "[0-9]{5}" : "[A-Za-z0-9][A-Za-z0-9 .\\-]{0,11}"; }
      function lieferUmschalten() {
        var eigen = !gl.checked;
        $("#liefer").hidden = !eigen;
        ["l_name", "l_strasse", "l_plz", "l_ort"].forEach(function (n) { form.elements[n].required = eigen; });
        form.elements.l_plz.setAttribute("pattern", plzMuster());
        if (eigen) form.elements.plz.removeAttribute("pattern"); else form.elements.plz.setAttribute("pattern", plzMuster());
        form.elements.plz.inputMode = form.elements.l_plz.inputMode = landCode === "DE" ? "numeric" : "text";
      }
      gl.addEventListener("change", lieferUmschalten);
      // USt-IdNr. (Gewerbe, EU-Ausland): bei der EU prüfen, dann ohne MwSt. rechnen
      var us = $("#ustid-status");
      function ustidPruefen() {
        var l = DGR.landVon(VERSAND, landCode), wert = form.elements.ustid.value.trim();
        ustidOk = false; us.textContent = "";
        if (!istGewerbe() || !wert || !l.eu || l.c === "DE" || !DG.api) { zeichnen(); return; }
        us.className = "klein"; us.textContent = "USt-IdNr. wird bei der EU geprüft …";
        api("/ustid/pruefen", { ustid: wert, land: l.c }).then(function (d) {
          ustidOk = !!d.gueltig;
          us.className = "klein " + (d.gueltig ? "ok" : "fehler");
          us.textContent = d.gueltig ? "USt-IdNr. bestätigt" + (d.name && d.name !== "---" ? " (" + d.name + ")" : "") + ": Lieferung ohne MwSt. (innergemeinschaftlich)." : d.fehler;
          zeichnen();
        }).catch(function (err) { us.className = "klein fehler"; us.textContent = err.message; zeichnen(); });
      }
      form.elements.ustid.addEventListener("change", ustidPruefen);
      // Hinweis für Unternehmen im EU-Ausland, die noch im Privat-Modus sind: USt-IdNr. gibt es nur unter „Gewerbe“
      function auslandHinweise() {
        var l = DGR.landVon(VERSAND, landCode);
        $("#land-hinweis").hidden = landCode === "DE";
        $("#gewerbe-tipp").hidden = !(l && l.eu && l.c !== "DE" && !istGewerbe());
      }
      $("#gewerbe-wechsel").addEventListener("click", function () {
        var k = $('.seg button[data-modus="gewerbe"]');
        if (k) k.click();
        setTimeout(function () { if (form.elements.firma) form.elements.firma.focus(); }, 50);
      });
      landWahl.addEventListener("change", function () {
        landCode = landWahl.value; schreib("dg-land", landCode);
        auslandHinweise();
        lieferUmschalten(); preiseSetzen(); ustidPruefen();
      });
      // USt-IdNr. für Gewerbe Pflicht, außer Lieferung nach CH/LI (Lenn 2026-12-17)
      function ustidPflicht() {
        var pflicht = istGewerbe() && landCode !== "CH" && landCode !== "LI";
        form.elements.ustid.required = pflicht;
        var lb = form.elements.ustid.parentNode.firstChild;
        if (lb && lb.nodeType === 3) lb.nodeValue = pflicht ? "USt-IdNr. " : "USt-IdNr. (optional) ";
      }
      landWahl.addEventListener("change", ustidPflicht);
      document.addEventListener("dg:modus", function () { auslandHinweise(); ustidPflicht(); if (form.elements.ustid.value) ustidPruefen(); });
      auslandHinweise(); ustidPflicht();
      lieferUmschalten();
      var ka = form.elements.konto_anlegen;
      // Bitte um Bewertung gibt es auch ohne Konto (Lenn 2026-12-17)
      if (ka) ka.addEventListener("change", function () { $("#pw-feld").hidden = !ka.checked; form.elements.passwort.required = ka.checked; });
      if (s && ka) ka.closest("label").hidden = true;
    });
  }

  /* ---------- Bestellstatus (Gast und Konto) ---------- */
  // Drei Schritte; „in Bearbeitung“ zählt als bezahlt, „zugestellt“ als versendet (Zustellung zeigt die Sendungsverfolgung)
  var SCHRITTE = [["eingegangen", "Eingegangen"], ["bezahlt", "Bezahlt"], ["versendet", "Versendet"]];
  var GLEICH = { zahlung_offen: "eingegangen", in_bearbeitung: "bezahlt", zugestellt: "versendet" };
  // Versand mit GLS (Lenn 2026-11-19): Sendungsnummer wird zum Link auf die GLS-Sendungsverfolgung
  function verfolgen(sendung) {
    return /^https?:\/\//.test(sendung) ? sendung : "https://gls-group.com/DE/de/paketverfolgung?match=" + encodeURIComponent(sendung);
  }
  function statusHtml(b) {
    if (b.status === "storniert") return '<div class="bestellstatus"><span class="an">Storniert</span></div>';
    var i = SCHRITTE.map(function (x) { return x[0]; }).indexOf(GLEICH[b.status] || b.status);
    return '<div class="bestellstatus">' + SCHRITTE.map(function (x, j) { return '<span class="' + (j <= i ? "an" : "") + '">' + x[1] + "</span>"; }).join("") + "</div>";
  }
  var WSTAND = { eingegangen: "Widerruf eingegangen", zurueck: "Ware ist bei uns, Erstattung folgt", erstattet: "erstattet" };
  function widerrufHtml(b) {
    return (b.widerrufe || []).map(function (w) {
      return '<p class="klein">Widerruf vom ' + new Date(w.datum).toLocaleDateString("de-DE") + ": " + w.positionen.map(function (p) { return p.menge + " × " + esc(p.name); }).join(", ") +
        " · <b>" + WSTAND[w.status] + (w.status === "erstattet" ? " (" + eur(w.betrag) + ")" : "") + "</b></p>";
    }).join("");
  }
  function bestellHtml(b, email) {
    return '<div class="kasten" style="margin-bottom:14px"><b>Bestellung ' + esc(b.nr) + "</b> vom " + new Date(b.datum).toLocaleDateString("de-DE") + statusHtml(b) +
      "<ul>" + b.positionen.map(function (p) { return "<li>" + p.menge + " × " + esc(p.name) + " (" + esc(p.sku) + ")</li>"; }).join("") + "</ul>" +
      "<p>Gesamt: <b>" + eur(b.brutto) + "</b> inkl. MwSt. · " + esc(b.zahlart) + (b.sendung ? " · Sendung " + (/^https?:\/\//.test(b.sendung) ? "" : esc(b.sendung) + " ") + '<a href="' + esc(verfolgen(b.sendung)) + '" target="_blank" rel="noopener">bei GLS verfolgen</a>' : "") + "</p>" +
      widerrufHtml(b) +
      (b.status !== "storniert" ? '<p class="klein"><a href="' + B + "/widerrufen/?nr=" + encodeURIComponent(b.nr) + (email ? "&email=" + encodeURIComponent(email) : "") + '">Vertrag widerrufen</a></p>' : "") + "</div>";
  }
  function bestellseite() {
    var ziel = $("#bestell-ergebnis"); if (!ziel) return;
    var form = $("#bestell-suche"), q = urlq();
    if (q.get("nr") && !q.get("email")) try { var gem = JSON.parse(sessionStorage.getItem("dg-bestellung") || "null"); if (gem && gem.nr === q.get("nr")) q.set("email", gem.email); } catch (e) {}
    if (!DG.api) { offlineHinweis(ziel); form.hidden = true; return; }
    function laden(nr, email) {
      api("/bestellung/status", { nr: nr, email: email }).then(function (b) {
        if (q.get("neu") && window.gtag && DG.ads && DG.adsKauf) {
          var gemeldet = false; try { gemeldet = sessionStorage.getItem("dg-conv-" + b.nr); sessionStorage.setItem("dg-conv-" + b.nr, "1"); } catch (e) {}
          if (!gemeldet) gtag("event", "conversion", { send_to: DG.ads + "/" + DG.adsKauf, value: b.netto || 0, currency: "EUR", transaction_id: b.nr });
        }
        ziel.innerHTML = (q.get("neu") ? '<p class="meldung ok">Vielen Dank! Ihre Bestellung ist eingegangen. Eine Bestätigung kommt per E-Mail.' +
          (b.zahlart === "Vorkasse" ? " Die Bankverbindung kommt in einer eigenen E-Mail; Verwendungszweck ist Ihre Bestellnummer." : " Ihre Zahlung ist eingegangen, wir versenden jetzt.") + "</p>" +
          // Bitte um Shop-Bewertung direkt nach der Bestellung (Lenn 2026-12-17: keine Mail, sofort auf der Seite). Nur Link, kein Trustpilot-Skript.
          '<div class="kasten tp-bitte"><p><b>Wie war Ihr Einkauf bei uns?</b> Über eine ehrliche Bewertung auf Trustpilot freuen wir uns, egal ob gut oder kritisch. Das dauert nur eine Minute.</p>' +
          '<p><a class="btn pri" href="https://de.trustpilot.com/evaluate/domogastro.de" target="_blank" rel="noopener">Jetzt auf Trustpilot bewerten</a></p></div>' : "") + bestellHtml(b, email);
      }).catch(function (err) { ziel.innerHTML = '<p class="meldung fehler">' + esc(err.message) + "</p>"; });
    }
    if (q.get("nr")) { form.elements.nr.value = q.get("nr"); form.elements.email.value = q.get("email") || ""; laden(q.get("nr"), q.get("email")); }
    form.addEventListener("submit", function (e) { e.preventDefault(); laden(form.elements.nr.value.trim(), form.elements.email.value.trim()); });
  }

  /* ---------- Widerruf (Widerrufsbutton) ---------- */
  function widerrufseite() {
    var ziel = $("#widerruf-ergebnis"); if (!ziel) return;
    var form = $("#widerruf-suche"), q = urlq();
    if (!DG.api) { ziel.innerHTML = '<p class="meldung">Bitte widerrufen Sie per E-Mail an ' + esc(DG.mail || "") + '.</p>'; form.hidden = true; return; }
    function laden(nr, email) {
      ziel.innerHTML = "";
      api("/bestellung/status", { nr: nr, email: email }).then(function (b) {
        if (b.status === "storniert") { ziel.innerHTML = '<p class="meldung">Diese Bestellung ist bereits storniert.</p>'; return; }
        var schon = {};
        (b.widerrufe || []).forEach(function (w) { w.positionen.forEach(function (p) { schon[p.sku] = (schon[p.sku] || 0) + p.menge; }); });
        var zeilen = b.positionen.map(function (p) {
          var rest = p.menge - (schon[p.sku] || 0);
          return '<div class="w-zeile"><label class="check"><input type="checkbox" name="sku" value="' + esc(p.sku) + '"' + (rest ? " checked" : " disabled") + "> " + esc(p.name) + ' <span class="klein">(' + esc(p.sku) + ")</span></label>" +
            (rest ? (rest > 1 ? '<label class="klein">Stück <input type="number" name="m-' + esc(p.sku) + '" min="1" max="' + rest + '" value="' + rest + '"></label>' : '<input type="hidden" name="m-' + esc(p.sku) + '" value="1">') : '<span class="klein">bereits widerrufen</span>') + "</div>";
        }).join("");
        ziel.innerHTML = widerrufHtml(b) + '<form id="widerruf-form" class="kasten"><p><b>Bestellung ' + esc(b.nr) + "</b> vom " + new Date(b.datum).toLocaleDateString("de-DE") + ". Welche Artikel möchten Sie widerrufen?</p>" + zeilen +
          '<label>Anmerkung (freiwillig) <textarea name="grund" rows="2" maxlength="1000"></textarea></label>' +
          '<button class="btn pri">Widerruf bestätigen</button><p class="status"></p></form>';
        var f = $("#widerruf-form");
        f.addEventListener("submit", function (e) {
          e.preventDefault();
          var pos = $$("input[name=sku]:checked", f).map(function (c) { return { sku: c.value, menge: f.elements["m-" + c.value].value }; });
          var st = $(".status", f);
          if (!pos.length) { st.className = "status meldung fehler"; st.textContent = "Bitte wählen Sie mindestens einen Artikel."; return; }
          var k = $("button", f); k.disabled = true;
          api("/widerruf", { nr: b.nr, email: email, positionen: pos, grund: f.elements.grund.value }).then(function (d) {
            ziel.innerHTML = '<p class="meldung ok">Ihr Widerruf ist am ' + new Date(d.datum).toLocaleString("de-DE", { dateStyle: "long", timeStyle: "short" }) +
              " Uhr bei uns eingegangen. Die Eingangsbestätigung mit der Rücksendeadresse haben wir Ihnen per E-Mail geschickt.</p>";
          }).catch(function (err) { k.disabled = false; st.className = "status meldung fehler"; st.textContent = err.message; });
        });
      }).catch(function (err) { ziel.innerHTML = '<p class="meldung fehler">' + esc(err.message) + "</p>"; });
    }
    if (q.get("nr")) { form.elements.nr.value = q.get("nr"); form.elements.email.value = q.get("email") || ""; if (q.get("email")) laden(q.get("nr"), q.get("email")); }
    form.addEventListener("submit", function (e) { e.preventDefault(); laden(form.elements.nr.value.trim(), form.elements.email.value.trim()); });
  }

  /* ---------- Konto ---------- */
  function kontoseite() {
    var box = $("#konto"); if (!box) return;
    if (!DG.api) { offlineHinweis($("#konto-meldung")); $$("form", box).forEach(function (f) { f.hidden = true; }); $(".reiter", box).hidden = true; return; }
    var q = urlq();
    function meld(t, ok) { var m = $("#konto-meldung"); m.innerHTML = t ? '<p class="meldung ' + (ok ? "ok" : "fehler") + '">' + esc(t) + "</p>" : ""; }
    function reiter(name) {
      $$(".reiter button", box).forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.ziel === name)); });
      $$("[data-bereich]", box).forEach(function (f) { f.hidden = f.dataset.bereich !== name; });
    }
    $$(".reiter button", box).forEach(function (b) { b.addEventListener("click", function () { meld(""); reiter(b.dataset.ziel); }); });
    function angemeldet() {
      $(".reiter", box).hidden = true;
      $$("[data-bereich]", box).forEach(function (f) { f.hidden = f.dataset.bereich !== "uebersicht"; });
      api("/konto").then(function (d) {
        var k = d.kunde;
        $("#konto-name").textContent = k.name || k.email;
        var pf = $("#profil");
        ["name", "firma", "ustid", "strasse", "plz", "ort", "telefon"].forEach(function (f) { if (pf.elements[f]) pf.elements[f].value = k[f] || ""; });
        partnerBereich();
        $("#meine-bestellungen").innerHTML = d.bestellungen.length ? d.bestellungen.map(function (b) { return bestellHtml(b, k.email); }).join("") : '<p class="klein">Noch keine Bestellungen.</p>';
      }).catch(function (err) { meld(err.message); });
    }
    function sitzungSetzen(d) { schreib("dg-sitzung", d.sitzung); kontoKopf(); angemeldet(); }

    // Partnerprogramm: Link, Guthaben, Provisionen, Auszahlung (Server: /partner)
    var ZUSTAND = { vorgemerkt: "vorgemerkt", verfuegbar: "verfügbar", storniert: "entfallen" };
    var AUSZ = { beantragt: "beantragt", ausgezahlt: "ausgezahlt", abgelehnt: "abgelehnt" };
    function datum(t) { return t ? new Date(t).toLocaleDateString("de-DE") : ""; }
    function partnerBereich(daten) {
      var ziel = $("#partner-bereich"); if (!ziel) return;
      (daten ? Promise.resolve(daten) : api("/partner")).then(function (d) {
        var p = d.partner, satzT = String(d.satz).replace(".", ",");
        if (!p) {
          ziel.innerHTML = '<div class="kasten"><p><b>Empfehlen und ' + satzT + ' % verdienen.</b> Teilen Sie Ihren persönlichen Link. Kauft jemand darüber bei uns, bekommen Sie ' + satzT +
            ' % vom Warenwert (netto, ohne Versand). Auszahlung ab ' + d.mindest + ' € per Überweisung oder PayPal. <a href="' + B + '/partnerprogramm/">So funktioniert es</a></p>' +
            '<form id="partner-werden"><label class="check"><input type="checkbox" name="bedingungen" required> Ich stimme den <a href="' + B + '/partnerprogramm/#bedingungen" target="_blank">Partnerbedingungen</a> zu.</label>' +
            '<button class="btn pri">Partner werden</button></form></div>';
          $("#partner-werden").addEventListener("submit", function (e) {
            e.preventDefault();
            api("/partner/werden", { bedingungen: true }).then(partnerBereich).catch(function (err) { meld(err.message); });
          });
          return;
        }
        var s = p.summen, a = p.auszahlung || {};
        var prov = p.provisionen.length ? '<table class="v-tabelle"><tr><th>Datum</th><th>Warenwert netto</th><th>Provision</th><th>Stand</th></tr>' + p.provisionen.map(function (x) {
          return "<tr><td>" + datum(x.datum) + "</td><td>" + eur(x.basis) + "</td><td>" + eur(x.betrag) + "</td><td>" + ZUSTAND[x.zustand] +
            (x.zustand === "vorgemerkt" && x.frei_ab ? " (ab " + datum(x.frei_ab) + ")" : "") + "</td></tr>";
        }).join("") + "</table>" : '<p class="klein">Noch keine vermittelten Bestellungen.</p>';
        var ausz = p.auszahlungen.length ? '<p class="klein">' + p.auszahlungen.map(function (x) {
          return datum(x.beantragt) + ": " + eur(x.betrag) + (x.art === "gutschein" ? " als Gutschein <b>" + esc(x.code) + "</b> über " + eur(x.wert) : " " + AUSZ[x.status]);
        }).join("<br>") + "</p>" : "";
        var kann = s.guthaben >= d.mindest && !s.beantragt, mehr = r2(s.guthaben * (100 + d.aufschlag) / 100);
        ziel.innerHTML = (p.status !== "aktiv" ? '<p class="meldung fehler">Ihr Partnerkonto ist gesperrt. Neue Bestellungen über Ihren Link bekommen keine Provision. Fragen an sales@ts-systec.de.</p>' : "") +
          '<div class="kasten"><p>Ihr Partnerlink (funktioniert auch an jeder Produktseite mit <b>?p=' + esc(p.code) + '</b>):</p>' +
          '<p style="display:flex;gap:8px;flex-wrap:wrap"><input type="text" readonly value="' + esc(p.link) + '" id="partner-link" style="flex:1;min-width:220px"> <button type="button" class="btn sec" id="partner-kopieren">Kopieren</button></p>' +
          '<p class="klein">Ihr Code zum Weitersagen: <b>' + esc(p.code) + '</b> (kann an der Kasse eingetragen werden). Bitte kennzeichnen Sie Ihre Empfehlungen als Werbung, z. B. mit „Anzeige“ oder „#werbung“.</p></div>' +
          '<div class="kasten"><p>Verfügbar: <b>' + eur(s.guthaben) + '</b> · vorgemerkt: ' + eur(s.vorgemerkt) + ' · ausgezahlt: ' + eur(s.ausgezahlt) + (s.beantragt ? " · beantragt: " + eur(s.beantragt) : "") + '</p>' +
          '<p class="klein">Eine Provision wird ' + d.frei_tage + ' Tage nach dem Versand verfügbar, wenn die Bestellung bezahlt und nicht widerrufen ist. Bei Widerruf oder Storno entfällt sie (bei Teilwiderruf anteilig).</p>' +
          prov + ausz +
          '<p style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button type="button" class="btn pri" id="partner-gutschein"' + (kann ? "" : " disabled") + '>Als Shop-Gutschein nehmen (+' + d.aufschlag + ' %' + (kann ? ": " + eur(mehr) : "") + ')</button>' +
          '<button type="button" class="btn sec" id="partner-auszahlen"' + (kann ? "" : " disabled") + '>Auszahlung beantragen</button> <span class="klein">ab ' + d.mindest + ' € verfügbar</span></p>' +
          '<p class="klein">Als Shop-Gutschein bekommen Sie ' + d.aufschlag + ' % mehr, sofort per E-Mail. Er gilt für alle Artikel, auch in mehreren Bestellungen, und kann weitergegeben werden; eine Auszahlung in Geld ist dann nicht mehr möglich.</p></div>' +
          '<form id="partner-auszahlung" class="kasten"><p><b>Auszahlungsdaten</b></p>' +
          '<label class="check"><input type="radio" name="art" value="ueberweisung"' + (a.art !== "paypal" ? " checked" : "") + '> Überweisung</label>' +
          '<label class="check"><input type="radio" name="art" value="paypal"' + (a.art === "paypal" ? " checked" : "") + '> PayPal</label>' +
          '<label>Name (Kontoinhaber bzw. Empfänger) <input type="text" name="inhaber" required value="' + esc(a.inhaber || "") + '"></label>' +
          '<label class="p-ueberweisung">IBAN <input type="text" name="iban" autocomplete="off" spellcheck="false" value="' + esc(a.iban || "") + '"></label>' +
          '<label class="p-paypal">PayPal-E-Mail <input type="email" name="paypal" value="' + esc(a.paypal || "") + '"></label>' +
          '<label>Steuerlich bin ich <select name="steuer"><option value="privat">Privatperson</option><option value="klein">Kleinunternehmer (§ 19 UStG)</option><option value="ust">umsatzsteuerpflichtiger Unternehmer</option></select></label>' +
          '<label class="p-ust">USt-IdNr. oder Steuernummer <input type="text" name="steuernr" value="' + esc(a.steuernr || "") + '"></label>' +
          '<p class="klein">Umsatzsteuerpflichtige Unternehmer erhalten eine Gutschrift mit Umsatzsteuer. Provisionen können für Sie steuerpflichtig sein; das prüfen Sie bitte selbst.</p>' +
          '<button class="btn sec">Speichern</button></form>';
        var f = $("#partner-auszahlung");
        f.elements.steuer.value = a.steuer || "privat";
        function felder() {
          var pp = f.querySelector("input[name=art]:checked").value === "paypal";
          $(".p-ueberweisung", f).hidden = pp; $(".p-paypal", f).hidden = !pp; $(".p-ust", f).hidden = f.elements.steuer.value !== "ust";
        }
        f.addEventListener("change", felder); felder();
        f.addEventListener("submit", function (e) {
          e.preventDefault(); var x = new FormData(f), dd = {};
          x.forEach(function (v, k) { dd[k] = v; });
          api("/partner/auszahlung", dd, "PUT").then(function (n) { partnerBereich(n); meld("Auszahlungsdaten gespeichert.", true); }).catch(function (err) { meld(err.message); });
        });
        $("#partner-kopieren").addEventListener("click", function () {
          var i = $("#partner-link"); i.select();
          (navigator.clipboard ? navigator.clipboard.writeText(i.value) : Promise.reject()).catch(function () { try { document.execCommand("copy"); } catch (x) {} });
          this.textContent = "Kopiert ✓";
        });
        $("#partner-gutschein").addEventListener("click", function () {
          if (!confirm("Guthaben von " + eur(s.guthaben) + " in einen Shop-Gutschein über " + eur(mehr) + " umwandeln? Das lässt sich nicht rückgängig machen.")) return;
          this.disabled = true;
          api("/partner/auszahlen", { art: "gutschein" }).then(function (n) { partnerBereich(n); meld("Ihr Gutschein ist unterwegs. Den Code finden Sie auch hier im Konto.", true); })
            .catch(function (err) { meld(err.message); });
        });
        $("#partner-auszahlen").addEventListener("click", function () {
          if (!confirm("Verfügbares Guthaben von " + eur(s.guthaben) + " jetzt auszahlen lassen?")) return;
          this.disabled = true;
          api("/partner/auszahlen", {}).then(function (n) { partnerBereich(n); meld("Auszahlung beantragt. Wir zahlen in der Regel innerhalb weniger Werktage aus.", true); })
            .catch(function (err) { meld(err.message); });
        });
      }).catch(function (err) { ziel.innerHTML = '<p class="klein">' + esc(err.message) + "</p>"; });
    }
    $("#anmelden").addEventListener("submit", function (e) {
      e.preventDefault(); var f = new FormData(e.target);
      api("/konto/anmelden", { email: f.get("email"), passwort: f.get("passwort") }).then(sitzungSetzen).catch(function (err) { meld(err.message); });
    });
    $("#registrieren").addEventListener("submit", function (e) {
      e.preventDefault(); var f = new FormData(e.target);
      if (f.get("passwort") !== f.get("passwort2")) { meld("Die Passwörter stimmen nicht überein."); return; }
      api("/konto/registrieren", { email: f.get("email"), passwort: f.get("passwort"), name: f.get("name"), datenschutz: !!f.get("datenschutz") })
        .then(function (d) { sitzungSetzen(d); meld("Willkommen! Ihr Konto ist angelegt.", true); }).catch(function (err) { meld(err.message); });
    });
    $("#vergessen").addEventListener("submit", function (e) {
      e.preventDefault(); var f = new FormData(e.target);
      api("/konto/passwort-vergessen", { email: f.get("email") }).then(function () { meld("Falls ein Konto mit dieser Adresse existiert, ist eine E-Mail mit einem Link unterwegs.", true); })
        .catch(function (err) { meld(err.message); });
    });
    $("#neues-passwort").addEventListener("submit", function (e) {
      e.preventDefault(); var f = new FormData(e.target);
      api("/konto/passwort-setzen", { token: q.get("reset"), passwort: f.get("passwort") }).then(function (d) { history.replaceState(null, "", location.pathname); sitzungSetzen(d); meld("Passwort geändert.", true); })
        .catch(function (err) { meld(err.message); });
    });
    $("#profil").addEventListener("submit", function (e) {
      e.preventDefault(); var f = new FormData(e.target), d = {};
      f.forEach(function (v, k) { d[k] = v; });
      api("/konto", d, "PUT").then(function () { meld("Gespeichert.", true); }).catch(function (err) { meld(err.message); });
    });
    $("#abmelden").addEventListener("click", function () { api("/konto/abmelden", {}).catch(function () {}); schreib("dg-sitzung", null); kontoKopf(); location.reload(); });
    $("#loeschen").addEventListener("click", function () {
      if (!confirm("Konto wirklich löschen? Bestellungen bleiben wegen der Aufbewahrungspflicht gespeichert, werden aber vom Konto getrennt.")) return;
      api("/konto", {}, "DELETE").then(function () { schreib("dg-sitzung", null); location.href = B + "/"; }).catch(function (err) { meld(err.message); });
    });
    if (q.get("reset")) reiter("neu");
    else if (sitzung()) angemeldet();
    else reiter("anmelden");
  }


  /* ---------- KI-Berater „Frag Domo“ (Server: POST /beraten) ---------- */
  function berater() {
    if (!DG.api || /\/verwaltung\//.test(location.pathname)) return;
    // Knopf nur zeigen, wenn der Server den Berater eingerichtet hat
    try { if (sessionStorage.getItem("dg-berater-aktiv")) return beraterZeigen(); } catch (e) {}
    api("/beraten").then(function (d) {
      if (!d.aktiv) return;
      try { sessionStorage.setItem("dg-berater-aktiv", "1"); } catch (e) {}
      beraterZeigen();
    }).catch(function () {});
  }
  function beraterZeigen() {
    // Texte, die den Berater erwähnen (z. B. Ratgeber), nur zeigen, wenn er wirklich läuft
    $$(".nur-berater").forEach(function (x) { x.hidden = false; });
    $$(".ohne-berater").forEach(function (x) { x.hidden = true; });
    var stand = (function () { try { return JSON.parse(sessionStorage.getItem("dg-berater")) || {}; } catch (e) { return {}; } })();
    var verlauf = stand.verlauf || [], karten = stand.karten || {}, offen = !!stand.offen;
    function merken() { try { sessionStorage.setItem("dg-berater", JSON.stringify({ verlauf: verlauf, karten: karten, offen: offen })); } catch (e) {} }
    var knopf = document.createElement("button");
    knopf.type = "button"; knopf.className = "ki-knopf"; knopf.setAttribute("aria-expanded", "false"); knopf.setAttribute("aria-controls", "ki-fenster");
    knopf.innerHTML = '<img src="' + B + '/bilder/domo-koch.webp" alt=""><span>Frag Domo</span>';
    var fenster = document.createElement("section");
    fenster.id = "ki-fenster"; fenster.className = "ki-fenster"; fenster.hidden = true; fenster.setAttribute("aria-label", "Produktberater");
    fenster.innerHTML = '<div class="ki-kopf"><img src="' + B + '/bilder/domo-koch.webp" alt=""><div><b>Domo</b><span>Ihr Produktberater</span></div>' +
      '<button type="button" class="ki-neu" title="Neues Gespräch">Neu</button><button type="button" class="ki-zu" aria-label="Schließen">×</button></div>' +
      '<div class="ki-verlauf" aria-live="polite"></div>' +
      '<form class="ki-form"><label class="sr" for="ki-text">Ihre Frage</label><textarea id="ki-text" rows="2" maxlength="1500" placeholder="Was suchen Sie? z. B. Fritteuse für einen Imbiss, 400 V"></textarea><button>Senden</button></form>' +
      '<p class="ki-hinweis">KI-Antworten können Fehler enthalten. Verbindlich sind die Produktseiten. Bitte keine persönlichen Daten eingeben. <a href="' + B + '/datenschutz/#ki-berater">Datenschutz</a></p>';
    document.body.appendChild(knopf); document.body.appendChild(fenster);
    var box = $(".ki-verlauf", fenster), form = $(".ki-form", fenster), feld = $("#ki-text"), senden = $("button", form);
    var VORSCHLAEGE = ["Ich eröffne einen Imbiss. Was brauche ich?", "Abzugshaube für 160 cm Gerätebreite", "Pizzaofen für zu Hause", "Etwas zum Warmhalten am Buffet"];

    function blase(rolle, text) {
      var b = document.createElement("div"); b.className = "ki-blase ki-" + rolle;
      String(text).split(/\n{2,}/).forEach(function (abs) { var p = document.createElement("p"); p.textContent = abs; b.appendChild(p); });
      box.appendChild(b); return b;
    }
    function produkte(slugs) {
      if (!slugs || !slugs.length) return;
      var reihe = document.createElement("div"); reihe.className = "ki-karten";
      box.appendChild(reihe);
      index().then(function (ix) {
        var nach = {}; ix.produkte.forEach(function (p) { nach[p.s] = p; });
        reihe.innerHTML = slugs.map(function (s) { return nach[s] ? karteHtml(nach[s]) : ""; }).join("");
        preiseSetzen(); unten();
      });
    }
    function unten() { box.scrollTop = box.scrollHeight; }
    function begruessen() {
      blase("berater", "Hallo, ich bin Domo. Sagen Sie mir, was Sie vorhaben oder was Sie suchen, dann suche ich passende Geräte aus dem Shop heraus.");
      var c = document.createElement("div"); c.className = "ki-chips";
      VORSCHLAEGE.forEach(function (t) {
        var x = document.createElement("button"); x.type = "button"; x.textContent = t;
        x.addEventListener("click", function () { fragen(t); }); c.appendChild(x);
      });
      box.appendChild(c);
    }
    function zeichnen() {
      box.innerHTML = "";
      if (!verlauf.length) begruessen();
      verlauf.forEach(function (m, i) { blase(m.rolle, m.text); produkte(karten[i]); });
      unten();
    }
    function fragen(text) {
      text = text.trim(); if (!text || senden.disabled) return;
      var c = $(".ki-chips", box); if (c) c.remove();
      verlauf.push({ rolle: "kunde", text: text }); merken();
      blase("kunde", text); feld.value = "";
      var warte = blase("berater", "Domo sucht passende Geräte …"); warte.classList.add("ki-warte");
      senden.disabled = true; unten();
      api("/beraten", { verlauf: verlauf }).then(function (d) {
        warte.remove();
        verlauf.push({ rolle: "berater", text: d.antwort });
        if (d.produkte && d.produkte.length) karten[verlauf.length - 1] = d.produkte;
        merken(); blase("berater", d.antwort); produkte(d.produkte);
      }).catch(function (err) {
        warte.remove(); verlauf.pop(); merken();
        var f = blase("berater", err.message === "offline" ? "Der Berater ist noch nicht freigeschaltet." : err.message); f.classList.add("ki-fehler");
        feld.value = text;
      }).then(function () { senden.disabled = false; unten(); feld.focus(); });
    }
    function auf(o) {
      offen = o; merken();
      fenster.hidden = !offen; knopf.hidden = offen; knopf.setAttribute("aria-expanded", String(offen));
      if (offen) { if (!box.childNodes.length) zeichnen(); feld.focus(); unten(); } else knopf.focus();
    }
    knopf.addEventListener("click", function () { auf(true); });
    $(".ki-zu", fenster).addEventListener("click", function () { auf(false); });
    $(".ki-neu", fenster).addEventListener("click", function () { verlauf = []; karten = {}; merken(); zeichnen(); feld.focus(); });
    fenster.addEventListener("keydown", function (e) { if (e.key === "Escape") auf(false); });
    form.addEventListener("submit", function (e) { e.preventDefault(); fragen(feld.value); });
    feld.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); fragen(feld.value); } });
    if (offen) auf(true);
  }

  /* ---------- Küche mit KI planen (Lenn 2026-12-02, Server: POST /kueche) ----------
     Gespräch mit Rückfragen; die Einkaufsliste kommt als [{sku, menge, zweck}] und lässt sich anpassen.
     Stand nur in sessionStorage (dg-kueche), nichts auf dem Server. */
  function kuechePlanen() {
    var wurzel = $("#kp"); if (!wurzel) return;
    document.body.classList.add("kp-seite"); // eigener Chat auf der Seite, kein zweiter „Frag Domo“-Knopf
    var box = $(".ki-verlauf", wurzel), form = $(".ki-form", wurzel), feld = $("#kp-text"), senden = $("button", form);
    var posBox = $(".kp-pos", wurzel), summe = $(".kp-summe", wurzel), knopf = $(".kp-korb", wurzel), fertig = $(".kp-fertig", wurzel);
    var start = box.innerHTML;
    var stand = (function () { try { return JSON.parse(sessionStorage.getItem("dg-kueche")) || {}; } catch (e) { return {}; } })();
    var verlauf = stand.verlauf || [], liste = stand.liste || [];
    function merken() { try { sessionStorage.setItem("dg-kueche", JSON.stringify({ verlauf: verlauf, liste: liste })); } catch (e) {} }
    function blase(rolle, text) {
      var b = document.createElement("div"); b.className = "ki-blase ki-" + rolle;
      // einfache Formatierung der KI-Antwort: **fett**, Zeilen mit „- “ als Liste; alles andere als Text (escaped)
      function fett(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); }
      String(text).split(/\n{2,}/).forEach(function (abs) {
        var z = abs.split("\n"), liste = z.filter(function (x) { return /^\s*[-•]\s+/.test(x); });
        if (liste.length) {
          var kopf = z.filter(function (x) { return !/^\s*[-•]\s+/.test(x); }).join(" ");
          if (kopf) { var k = document.createElement("p"); k.innerHTML = fett(kopf); b.appendChild(k); }
          var ul = document.createElement("ul");
          ul.innerHTML = liste.map(function (x) { return "<li>" + fett(x.replace(/^\s*[-•]\s+/, "")) + "</li>"; }).join("");
          b.appendChild(ul);
        } else { var p = document.createElement("p"); p.innerHTML = fett(abs); b.appendChild(p); }
      });
      box.appendChild(b); return b;
    }
    function unten() { box.scrollTop = box.scrollHeight; }
    function stueck(a, sku) { return window.DGR && DGR.stueckpreis ? DGR.stueckpreis(DG.aktion, a.p, null, sku) : a.p; }
    function listeZeichnen() {
      fertig.hidden = true;
      if (!liste.length) {
        posBox.innerHTML = '<p class="klein">Noch leer. Sobald Domo genug weiß, erscheint hier die Liste.</p>';
        summe.hidden = true; knopf.disabled = true; return;
      }
      index().then(function (ix) {
        liste = liste.filter(function (p) { return ix.artikel[p.sku] && ix.artikel[p.sku].p; });
        var netto = 0;
        posBox.innerHTML = liste.map(function (p, i) {
          var a = ix.artikel[p.sku], st = stueck(a, p.sku); netto += st * p.menge;
          var link = B + "/produkt/" + a.s + "/";
          return '<div class="kp-zeile"><a class="kp-bild" href="' + link + '" target="_blank" rel="noopener">' + (a.b ? '<img src="' + esc(a.b) + '" alt="" loading="lazy">' : "") + "</a>" +
            '<div class="kp-text"><a href="' + link + '" target="_blank" rel="noopener">' + esc(a.n) + "</a>" +
            (p.zweck ? '<span class="klein">' + esc(p.zweck) + "</span>" : "") + '<span class="kp-preis">' + preisText(st * p.menge) + "</span></div>" +
            '<label class="sr" for="kp-m' + i + '">Menge</label><input id="kp-m' + i + '" class="kp-menge" type="number" min="1" max="99" value="' + p.menge + '" data-i="' + i + '">' +
            '<button type="button" class="kp-weg" data-i="' + i + '" aria-label="Aus der Liste nehmen">×</button></div>';
        }).join("");
        $(".kp-betrag", summe).textContent = preisText(netto);
        $(".steuer", summe).textContent = steuerText();
        summe.hidden = false; knopf.disabled = false; merken();
      });
    }
    posBox.addEventListener("change", function (e) {
      if (!e.target.classList.contains("kp-menge")) return;
      liste[Number(e.target.dataset.i)].menge = Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1)); merken(); listeZeichnen();
    });
    posBox.addEventListener("click", function (e) {
      var b = e.target.closest(".kp-weg"); if (!b) return;
      var i = Number(b.dataset.i);
      liste = liste.filter(function (p, j) { return j !== i; }); merken(); listeZeichnen();
    });
    knopf.addEventListener("click", function () {
      liste.forEach(function (p) { inDenKorb(p.sku, p.menge); });
      fertig.hidden = false; knopf.disabled = true;
    });
    function chipsBinden() {
      $$(".ki-chips button", box).forEach(function (x) { x.addEventListener("click", function () { fragen(x.textContent); }); });
    }
    function zeichnen() {
      box.innerHTML = start;
      var c = $(".ki-chips", box); if (c && verlauf.length) c.parentNode.removeChild(c);
      verlauf.forEach(function (m) { blase(m.rolle, m.text); });
      chipsBinden(); unten(); listeZeichnen();
    }
    function fragen(text) {
      text = text.trim(); if (!text || senden.disabled) return;
      var c = $(".ki-chips", box); if (c) c.parentNode.removeChild(c);
      verlauf.push({ rolle: "kunde", text: text }); merken();
      blase("kunde", text); feld.value = "";
      var warte = blase("berater", "Domo überlegt … (das kann ein paar Sekunden dauern)"); warte.classList.add("ki-warte");
      senden.disabled = true; unten();
      api("/kueche", { verlauf: verlauf, liste: liste.map(function (p) { return { sku: p.sku, menge: p.menge }; }) }).then(function (d) {
        warte.parentNode.removeChild(warte);
        verlauf.push({ rolle: "berater", text: d.antwort });
        if (d.liste && d.liste.length) liste = d.liste;
        merken(); blase("berater", d.antwort); listeZeichnen();
      }).catch(function (err) {
        warte.parentNode.removeChild(warte); verlauf.pop(); merken();
        var f = blase("berater", err.message === "offline" ? "Die KI-Planung ist noch nicht freigeschaltet." : err.message); f.classList.add("ki-fehler");
        feld.value = text;
      }).then(function () { senden.disabled = false; unten(); feld.focus(); });
    }
    $(".ki-neu", wurzel).addEventListener("click", function () { verlauf = []; liste = []; merken(); zeichnen(); feld.focus(); });
    form.addEventListener("submit", function (e) { e.preventDefault(); fragen(feld.value); });
    feld.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); fragen(feld.value); } });
    document.addEventListener("dg:modus", listeZeichnen);
    zeichnen();
    api("/beraten").then(function (d) { if (!d.aktiv) throw new Error("aus"); }).catch(function () {
      wurzel.hidden = true; $(".kp-aus").hidden = false;
    });
  }

  /* ---------- Newsletter (Double-Opt-in, Lenn 2026-11-24) ---------- */
  function newsletter() {
    document.querySelectorAll(".nl-form").forEach(function (f) {
      var st = f.parentNode.querySelector(".nl-status");
      f.addEventListener("submit", function (e) {
        e.preventDefault();
        var k = $("button", f); k.disabled = true;
        api("/newsletter/anmelden", { email: f.elements.email.value.trim(), einwilligung: true }).then(function () {
          st.className = "nl-status klein ok";
          st.textContent = "Fast geschafft: Wir haben Ihnen eine E-Mail geschickt. Bitte klicken Sie dort auf den Bestätigungslink, dann kommt Ihr Gutscheincode.";
          f.reset();
        }).catch(function (err) {
          st.className = "nl-status klein fehler";
          st.textContent = err.message === "offline" ? "Die Anmeldung ist gerade nicht möglich." : err.message;
        }).then(function () { k.disabled = false; });
      });
    });
    var ziel = $("#nl-seite");
    if (!ziel) return;
    var q = urlq(), token = q.get("bestaetigen"), s = q.get("abmelden");
    if (!token && !s) return;
    try { history.replaceState(null, "", location.pathname); } catch (e) {}
    function zeigen(art, html) { ziel.innerHTML = '<div class="meldung ' + art + '" style="margin:0 0 22px">' + html + "</div>"; }
    if (token) {
      zeigen("", '<p><b>Nur noch ein Klick:</b> Bestätigen Sie, dass Sie den Newsletter von Domo Gastro erhalten möchten.</p><p><button class="btn pri" type="button" id="nl-ja">Anmeldung bestätigen</button></p>');
      $("#nl-ja").addEventListener("click", function () {
        this.disabled = true;
        api("/newsletter/bestaetigen", { token: token }).then(function (d) {
          zeigen("ok", d.schon ? "<p>Ihre Anmeldung war schon bestätigt. Danke!</p>"
            : d.code ? "<p><b>Danke, Sie sind eingetragen!</b> Ihr persönlicher Gutscheincode ist per E-Mail unterwegs.</p>"
            : "<p><b>Danke, Sie sind eingetragen!</b> Den Willkommenscode gibt es nur einmal je E-Mail-Adresse, und für diese Adresse wurde er schon vergeben.</p>");
        }).catch(function (err) { zeigen("fehler", "<p>" + esc(err.message) + "</p>"); });
      });
    } else {
      zeigen("", "<p>Sie werden abgemeldet …</p>");
      api("/newsletter/abmelden", { s: s }).then(function () {
        zeigen("ok", "<p><b>Sie sind abgemeldet.</b> Sie bekommen keine Werbe-E-Mails mehr von uns. Bestellbestätigungen zu künftigen Bestellungen schicken wir natürlich weiterhin.</p>");
      }).catch(function (err) { zeigen("fehler", "<p>" + esc(err.message) + "</p>"); });
    }
  }

  /* ---------- Start ---------- */
  document.addEventListener("click", function (e) {
    var s = e.target.closest(".seg button");
    if (s) { modus = s.dataset.modus; schreib("dg-modus", modus); preiseZeigen(); return; }
    var a = e.target.closest(".add[data-sku]");
    if (a) { e.preventDefault(); inDenKorb(a.dataset.sku, 1); }
  });
  korbZaehler(); kontoKopf(); preiseZeigen();
  if (!einwilligung()) banner(false);
  else { googleLaden(); if (partnerAusLink && einwilligung().partner === undefined) banner(true); else partnerMerken(); }
  besuchZaehlen();
  fuesseHinweis(); markenband(); produktseite(); startseiteAuswahl(); kategorieseite(); suchseite(); kasse(); bestellseite(); widerrufseite(); kontoseite(); berater(); kuechePlanen(); newsletter();
})();
