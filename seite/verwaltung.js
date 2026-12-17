// Verwaltung: Bestellstatus setzen, Bewertungen löschen. Schlüssel nur für diese Browser-Sitzung gemerkt.
(function () {
  "use strict";
  const DG = window.DG || {};
  const box = document.getElementById("verwaltung");
  if (!box) return;
  const STATI = { eingegangen: "eingegangen", zahlung_offen: "Zahlung offen", bezahlt: "bezahlt", in_bearbeitung: "in Bearbeitung", versendet: "versendet", zugestellt: "zugestellt", storniert: "storniert" };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const euro = (x) => Number(x).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
  let schluessel = "";
  try { schluessel = sessionStorage.getItem("dg-verwaltung") || ""; } catch {}

  async function rufen(pfad, daten) {
    const r = await fetch(DG.api + pfad, {
      method: daten ? "POST" : "GET",
      headers: { Authorization: `Bearer ${schluessel}`, ...(daten ? { "Content-Type": "application/json" } : {}) },
      ...(daten ? { body: JSON.stringify(daten) } : {}),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.fehler || `Fehler ${r.status}`);
    return d;
  }

  function anmelden(meldung) {
    box.innerHTML = `<form id="v-login" class="kasten" style="max-width:420px"><label>Verwaltungsschlüssel<input type="password" name="s" required autocomplete="current-password"></label>
      <button class="btn pri">Öffnen</button>${meldung ? `<p class="meldung fehler">${esc(meldung)}</p>` : ""}</form>`;
    box.querySelector("form").addEventListener("submit", (ev) => {
      ev.preventDefault();
      schluessel = ev.target.s.value.trim();
      try { sessionStorage.setItem("dg-verwaltung", schluessel); } catch {}
      laden();
    });
  }

  // Pro Bestellung nur der nächste nötige Schritt: Vorkasse → „Zahlung eingegangen“, dann → „Versendet“ (mit Sendungsnummer).
  // Kreditkarte/PayPal sind schon bezahlt. „In Bearbeitung“ und „Zugestellt“ braucht es nicht.
  const offen = (b) => ["eingegangen", "zahlung_offen"].includes(b.status);
  const zuVersenden = (b) => ["bezahlt", "in_bearbeitung"].includes(b.status);
  // Lenn 2026-12-11: erledigte Bestellungen (versendet/zugestellt/storniert, kein offener Widerruf) eingeklappt
  const fertig = (b) => ["versendet", "zugestellt", "storniert"].includes(b.status) && !(b.widerrufe || []).some((w) => w.status !== "erstattet");
  function aufgabe(b) {
    if (offen(b)) return `<p class="v-aufgabe">⏳ Wartet auf Überweisung von <b>${euro(b.brutto - (b.kunde.guthaben?.betrag || 0))}</b> (Verwendungszweck ${esc(b.nr)})
      <button class="btn pri" data-schritt="bezahlt" data-nr="${esc(b.nr)}">Zahlung ist eingegangen</button></p>`;
    if (zuVersenden(b)) return `<form class="v-aufgabe v-versand" data-nr="${esc(b.nr)}">📦 Bezahlt, bitte versenden:
      <input name="sendung" placeholder="GLS-Sendungsnummer (optional)"> <button class="btn pri">Als versendet melden</button></form>`;
    if (["versendet", "zugestellt"].includes(b.status)) return `<p class="v-aufgabe">✓ Versendet${b.sendung ? `, Sendung ${esc(b.sendung)}` : ""}. Nichts mehr zu tun.</p>`;
    return `<p class="v-aufgabe">Storniert.</p>`;
  }

  // Widerrufe: eingegangen → „Ware ist zurück“ → „Erstattet“ (Betrag änderbar, z. B. Wertersatz). Das Geld schickt Lenn selbst zurück.
  function widerrufe(b) {
    return (b.widerrufe || []).map((w) => {
      const kopf = `↩︎ <b>Widerruf</b> vom ${esc(w.datum.slice(0, 16).replace("T", " "))}: ${w.positionen.map((p) => `${p.menge} × ${esc(p.name)}`).join(", ")}${w.grund ? ` · „${esc(w.grund)}“` : ""}`;
      if (w.status === "erstattet") return `<p class="v-widerruf">${kopf}<br>✓ ${euro(w.betrag)} erstattet.</p>`;
      const wie = b.zahlart === "Vorkasse" ? "per Überweisung an den Kunden" : `in PayPal bei Transaktion ${esc(b.transaktion || "?")} über „Rückzahlung“`;
      return `<div class="v-widerruf">${kopf}${b.modus === "gewerbe" ? "<br><b>Gewerbekunde:</b> gesetzliches Widerrufsrecht gilt nicht, Kulanz?" : ""}
        <br>Kaufpreis dieser Artikel: <b>${euro(w.vorschlag)}</b>. Zu erstatten ${wie}, spätestens 14 Tage nach Eingang.
        ${w.status === "eingegangen" ? `<br><button class="btn sec" data-wid="${w.id}" data-wschritt="zurueck">Ware ist zurück</button>` : "<br>📦 Ware ist zurück."}
        <form class="v-erstatten" data-wid="${w.id}">Erstattet: <input name="betrag" inputmode="decimal" value="${String(w.vorschlag.toFixed(2)).replace(".", ",")}" style="width:110px"> €
        <button class="btn pri">Als erstattet melden</button></form></div>`;
    }).join("");
  }

  // Freie Mail an den Kunden im Domo-Gastro-Design, z. B. bei Lieferverzögerung (Lenn 2026-12-11)
  const vorlage = "leider verzögert sich die Lieferung Ihrer Bestellung. Der Hersteller hat uns einen neuen Liefertermin genannt: voraussichtlich [Datum]. Wir versenden Ihre Bestellung, sobald die Ware bei uns ist, und schicken Ihnen dann die Sendungsnummer.\n\nWir bitten um Entschuldigung für die Verzögerung. Möchten Sie lieber stornieren, antworten Sie einfach auf diese E-Mail.";
  function nachricht(b) {
    const alt = (b.nachrichten || []).map((n) => `<p class="klein">✉ ${esc(n.datum.slice(0, 16).replace("T", " "))} · <b>${esc(n.betreff)}</b><br>${esc(n.text).replace(/\n/g, "<br>")}</p>`).join("");
    return `<details class="klein"><summary>✉ Kunden schreiben${b.nachrichten?.length ? ` (${b.nachrichten.length} gesendet)` : ""}</summary>${alt}
      <form class="v-nachricht" data-nr="${esc(b.nr)}">
      <p>An: ${esc(b.email)} · Absender: Domo Gastro, Antworten gehen an sales@</p>
      <p><input name="betreff" value="Ihre Bestellung ${esc(b.nr)}: neuer Liefertermin" style="width:100%"></p>
      <p>Guten Tag ${esc(b.kunde.name)},</p>
      <textarea name="text" rows="7" style="width:100%">${esc(vorlage)}</textarea>
      <p>… danach automatisch: Bestellnummer, Hinweis „einfach antworten“, Freundliche Grüße, Ihr Domo-Gastro-Team.</p>
      <button class="btn pri">Mail an Kunden senden</button> <span class="v-nachricht-meldung"></span></form></details>`;
  }

  async function laden() {
    if (!DG.api) { box.innerHTML = `<p class="hinweis">Der Shop-Server ist noch nicht eingerichtet.</p>`; return; }
    if (!schluessel) return anmelden();
    let d;
    try { d = await rufen("/verwaltung"); } catch (err) { schluessel = ""; try { sessionStorage.removeItem("dg-verwaltung"); } catch {} return anmelden(err.message); }
    // Ab jetzt zählt dieser Browser nicht mehr in der Statistik (Lenn 2026-12-04)
    try { localStorage.setItem("dg-intern", "1"); } catch {}
    const bew = d.bewertungen.length ? d.bewertungen.map((b) => `<div class="v-karte"><b>${"★".repeat(b.sterne)}${"☆".repeat(5 - b.sterne)} ${esc(b.titel)}</b>
      ${b.text ? `<p>${esc(b.text)}</p>` : ""}<p class="klein">${esc(b.name)} · <a href="${DG.basis || ""}/produkt/${esc(b.produkt)}/">${esc(b.produkt)}</a> · ${esc(b.datum.slice(0, 16).replace("T", " "))}</p>
      <p class="klein">Verifizierter Kauf: <b>${b.verifiziert ? "ja" : "nein"}</b> · E-Mail: ${b.email ? esc(b.email) : "–"} · E-Mail bestätigt: ${b.herkunft === "konto" ? "über Kundenkonto" : "nein (ohne Konto abgegeben)"}</p>
      <button class="btn sec" data-bew="${b.id}">Löschen</button></div>`).join("")
      : "<p>Noch keine Bewertungen.</p>";
    const karte = (b) => `${fertig(b) ? `<details class="v-karte"><summary>` : `<div class="v-karte">`}<b>${esc(b.nr)}</b> · ${esc(b.datum.slice(0, 16).replace("T", " "))} · ${b.modus === "gewerbe" ? "Gewerbe" : "Privat"} · ${esc(b.zahlart)} · <b>${euro(b.brutto)}</b>${fertig(b) ? ` · ${b.status === "storniert" ? "storniert" : "✓ erledigt"}</summary>` : ""}
      <p class="klein">Rechnung: ${esc([b.kunde.firma, b.kunde.name, b.kunde.strasse, `${b.kunde.plz} ${b.kunde.ort}`, b.email, b.kunde.telefon].filter(Boolean).join(" · "))}${b.transaktion ? ` · PayPal ${esc(b.transaktion)}` : ""}</p>
      <p class="klein">Lieferung: ${b.kunde.liefer ? esc([b.kunde.liefer.firma, b.kunde.liefer.name, b.kunde.liefer.strasse, `${b.kunde.liefer.plz} ${b.kunde.liefer.ort}`].filter(Boolean).join(" · ")) : "wie Rechnungsadresse"}</p>
      <p class="klein">${b.positionen.map((p) => `${p.menge} × ${esc(p.name)} (${esc(p.sku)})`).join("<br>")}</p>
      ${b.kunde.gutschein ? `<p class="klein">Gutschein ${esc(b.kunde.gutschein.code)}: −${b.kunde.gutschein.betrag ? euro(b.kunde.gutschein.betrag) : b.kunde.gutschein.prozent + " %"} (−${euro(b.kunde.gutschein.rabatt)} netto)</p>` : ""}
      ${b.kunde.guthaben ? `<p class="klein">Shop-Gutschein ${esc(b.kunde.guthaben.code)}: −${euro(b.kunde.guthaben.betrag)} vom Zahlbetrag. Bei Widerruf diesen Teil NICHT in Geld erstatten: bei vollständigem Widerruf oder Storno geht er automatisch zurück auf den Gutschein, bei Teilwiderruf bitte Lenn/Claude fragen.</p>` : ""}
      ${b.kunde.hinweis ? `<p class="klein">Hinweis: ${esc(b.kunde.hinweis)}</p>` : ""}
      ${aufgabe(b)}
      ${widerrufe(b)}
      ${nachricht(b)}
      <details class="klein"><summary>Status von Hand ändern</summary>
      <form class="v-status" data-nr="${esc(b.nr)}"><select name="status">${Object.entries(STATI).map(([k, t]) => `<option value="${k}"${k === b.status ? " selected" : ""}>${t}</option>`).join("")}</select>
      <input name="sendung" placeholder="Sendungsnummer / Link" value="${esc(b.sendung || "")}">
      <label class="check klein"><input type="checkbox" name="mail" checked> Kunde per E-Mail informieren</label>
      <button class="btn sec">Speichern</button></form></details>${fertig(b) ? "</details>" : "</div>"}`;
    // Lenn 2026-12-11: offene Bestellungen oben, alle erledigten zusammen in einem eingeklappten Block
    const offeneB = d.bestellungen.filter((b) => !fertig(b)), erledigtB = d.bestellungen.filter(fertig);
    const best = !d.bestellungen.length ? "<p>Noch keine Bestellungen.</p>"
      : (offeneB.length ? offeneB.map(karte).join("") : "<p>Keine offenen Bestellungen.</p>")
      + (erledigtB.length ? `<details class="v-erledigt"><summary><b>Erledigte Bestellungen (${erledigtB.length})</b></summary>${erledigtB.map(karte).join("")}</details>` : "");
    const g = d.gutscheine;
    const gut = g ? `<div class="v-karte"><b>Bewertungs-Gutscheine (5 %, seit 24.11.2026 nicht mehr vergeben)</b>
      <p>Vergeben: <b>${g.vergeben}</b> · eingelöst: <b>${g.eingeloest}</b>${g.vergeben ? ` (${Math.round(g.eingeloest / g.vergeben * 100)} %)` : ""}</p>
      <p>Bestellungen mit Code: <b>${g.alle.anzahl}</b> · Umsatz <b>${euro(g.alle.brutto)}</b> brutto (${euro(g.alle.netto)} netto) · gewährter Rabatt ${euro(g.alle.rabatt)} netto</p>
      <p class="klein">Davon bezahlt: ${g.bezahlt.anzahl} Bestellungen, ${euro(g.bezahlt.brutto)} brutto (${euro(g.bezahlt.netto)} netto). Stornierte Bestellungen zählen nicht mit.</p></div>` : "";
    const ng = d.newsletter_gutscheine;
    const nlGut = ng ? `<div class="v-karte"><b>Newsletter-Gutscheine (DGN-, einmal je Adresse)</b>
      <p>Vergeben: <b>${ng.vergeben}</b> · eingelöst: <b>${ng.eingeloest}</b>${ng.vergeben ? ` (${Math.round(ng.eingeloest / ng.vergeben * 100)} %)` : ""}</p>
      <p>Bestellungen mit Code: <b>${ng.alle.anzahl}</b> · Umsatz <b>${euro(ng.alle.brutto)}</b> brutto (${euro(ng.alle.netto)} netto) · gewährter Rabatt ${euro(ng.alle.rabatt)} netto</p></div>` : "";
    const mc = Object.entries(d.mehrfach_codes || {}).map(([code, m]) => `<div class="v-karte"><b>Code ${esc(code)} (${m.prozent} %, ${esc(m.name)}, einmal je Kunde)</b>
      <p>Eingelöst: <b>${m.alle.anzahl}</b>× · Umsatz <b>${euro(m.alle.brutto)}</b> brutto (${euro(m.alle.netto)} netto) · gewährter Rabatt ${euro(m.alle.rabatt)} netto</p>
      <p class="klein">Davon bezahlt: ${m.bezahlt.anzahl} Bestellungen, ${euro(m.bezahlt.brutto)} brutto (${euro(m.bezahlt.netto)} netto). Stornierte Bestellungen zählen nicht mit.</p></div>`).join("");
    // Betrags-Gutscheine (Lenn 2026-12-17): z. B. 10 € ab 50 € als Entschuldigung für eine Lieferverzögerung
    const bgl = d.betragsgutscheine || [];
    const bg = `<div class="v-karte"><b>Gutschein anlegen (fester Betrag, einmal einlösbar)</b>
      <form id="v-gutschein" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:8px">
      <label class="klein">Betrag € (inkl. MwSt)<input name="betrag" type="number" min="1" max="500" step="0.01" value="10" required style="width:110px"></label>
      <label class="klein">ab Bestellwert € (inkl. MwSt)<input name="mindestwert" type="number" min="0" max="10000" step="0.01" value="50" style="width:110px"></label>
      <label class="klein" style="flex:1;min-width:180px">Notiz (nur für dich)<input name="notiz" maxlength="200" placeholder="z. B. Entschuldigung Lieferverzögerung DG-…"></label>
      <button class="btn pri">Code erzeugen</button></form><p id="v-gutschein-neu" class="klein"></p>
      <p class="klein">Nicht mit Preisaktionen kombinierbar. Den Code schickst du dem Kunden selbst, z. B. über „Nachricht an Kunden“ bei der Bestellung.</p>
      ${bgl.length ? `<table class="klein" style="width:100%;margin-top:8px"><tr><th align="left">Code</th><th align="left">Wert</th><th align="left">Notiz</th><th align="left">Status</th></tr>${bgl.map((x) => `<tr><td><b>${esc(x.code)}</b></td><td>${euro(x.betrag)}${x.mindestwert ? ` ab ${euro(x.mindestwert)}` : ""}</td><td>${esc(x.notiz)}</td><td>${x.eingeloest_nr ? `eingelöst (${esc(x.eingeloest_nr)})` : "offen"}</td></tr>`).join("")}</table>` : ""}</div>`;
    const nZahlung = d.bestellungen.filter(offen).length, nVersand = d.bestellungen.filter(zuVersenden).length;
    const nWiderruf = d.bestellungen.reduce((n, b) => n + (b.widerrufe || []).filter((w) => w.status !== "erstattet").length, 0);
    const todo = `<div class="v-karte"><b>Zu erledigen</b><p>${nZahlung || nVersand || nWiderruf ? `${nZahlung} Überweisung${nZahlung === 1 ? "" : "en"} abwarten · ${nVersand} Bestellung${nVersand === 1 ? "" : "en"} versenden${nWiderruf ? ` · <b>${nWiderruf} Widerruf${nWiderruf === 1 ? "" : "e"} erstatten</b>` : ""}` : "Alles erledigt."}</p></div>`;
    box.innerHTML = `${todo}<h2 id="v-bestellungen">Bestellungen (${d.bestellungen.filter((b) => !fertig(b)).length} offen)</h2>${best}<h2 id="v-statistik">Besucher und Käufe</h2><div id="v-stat" class="v-karte">Lädt …</div><h2>Gutscheine</h2>${bg}${mc}${gut}${nlGut}<h2 id="v-partner">Partnerprogramm</h2><div id="v-partner-box" class="v-karte">Lädt …</div><h2 id="v-newsletter">Newsletter</h2><div id="v-nl" class="v-karte">Lädt …</div><h2>Neueste Bewertungen (${d.bewertungen.length})</h2>${bew}
      <p><button class="btn sec" id="v-ab">Abmelden</button></p>
      <p class="klein">Dieser Browser wird nicht in der Statistik gezählt (auch nach dem Abmelden). Melde dich auf jedem Gerät, mit dem du im Shop testest, einmal hier an.</p>`;
    box.querySelectorAll("[data-bew]").forEach((k) => k.addEventListener("click", async () => {
      if (!confirm("Diese Bewertung endgültig löschen?")) return;
      k.disabled = true;
      try { await rufen("/verwaltung/bewertung", { id: k.dataset.bew, freigeben: false }); laden(); } catch (err) { alert(err.message); k.disabled = false; }
    }));
    document.getElementById("v-gutschein").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const f = ev.target, aus = document.getElementById("v-gutschein-neu");
      try {
        const g = await rufen("/verwaltung/gutschein", { betrag: f.betrag.value, mindestwert: f.mindestwert.value, notiz: f.notiz.value });
        aus.innerHTML = `Neuer Code: <b style="font-size:18px;user-select:all">${esc(g.code)}</b> (${euro(g.betrag)}${g.mindestwert ? ` ab ${euro(g.mindestwert)} Bestellwert` : ""})`;
        f.notiz.value = "";
      } catch (err) { aus.textContent = err.message; }
    });
    box.querySelectorAll(".v-nachricht").forEach((f) => f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const m = f.querySelector(".v-nachricht-meldung");
      if (/\[Datum\]/.test(f.text.value)) { m.textContent = "Bitte [Datum] durch den neuen Termin ersetzen."; return; }
      const k = f.querySelector("button"); k.disabled = true; k.textContent = "Wird gesendet …";
      try { await rufen("/verwaltung/nachricht", { nr: f.dataset.nr, betreff: f.betreff.value, text: f.text.value }); laden(); }
      catch (err) { m.textContent = err.message; k.disabled = false; k.textContent = "Mail an Kunden senden"; }
    }));
    box.querySelectorAll(".v-status").forEach((f) => f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const k = f.querySelector("button"); k.disabled = true; k.textContent = "…";
      try { await rufen("/verwaltung/status", { nr: f.dataset.nr, status: f.status.value, sendung: f.sendung.value, benachrichtigen: f.mail.checked }); k.textContent = "Gespeichert ✓"; }
      catch (err) { k.textContent = "Speichern"; alert(err.message); }
      k.disabled = false;
    }));
    box.querySelectorAll("[data-schritt]").forEach((k) => k.addEventListener("click", async () => {
      k.disabled = true;
      try { await rufen("/verwaltung/status", { nr: k.dataset.nr, status: k.dataset.schritt, benachrichtigen: true }); laden(); } catch (err) { alert(err.message); k.disabled = false; }
    }));
    box.querySelectorAll(".v-versand").forEach((f) => f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const k = f.querySelector("button"); k.disabled = true;
      try { await rufen("/verwaltung/status", { nr: f.dataset.nr, status: "versendet", sendung: f.sendung.value, benachrichtigen: true }); laden(); } catch (err) { alert(err.message); k.disabled = false; }
    }));
    box.querySelectorAll("[data-wschritt]").forEach((k) => k.addEventListener("click", async () => {
      k.disabled = true;
      try { await rufen("/verwaltung/widerruf", { id: k.dataset.wid, schritt: k.dataset.wschritt }); laden(); } catch (err) { alert(err.message); k.disabled = false; }
    }));
    box.querySelectorAll(".v-erstatten").forEach((f) => f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const betrag = f.betrag.value.trim();
      if (!confirm(`Hast du ${betrag} € wirklich schon zurückgezahlt? Der Kunde bekommt jetzt eine Mail.`)) return;
      const k = f.querySelector("button"); k.disabled = true;
      try { await rufen("/verwaltung/widerruf", { id: f.dataset.wid, schritt: "erstattet", betrag }); laden(); } catch (err) { alert(err.message); k.disabled = false; }
    }));
    newsletterLaden(); statistikLaden(); partnerLaden();
    document.getElementById("v-ab").addEventListener("click", () => { schluessel = ""; try { sessionStorage.removeItem("dg-verwaltung"); } catch {} anmelden(); });
  }
  // Partnerprogramm: Summen, offene Auszahlungen, jeder Partnerverkauf, Partnerliste
  const ZUSTAND = { vorgemerkt: "vorgemerkt", verfuegbar: "verfügbar", storniert: "entfallen" };
  const tag = (t) => (t ? new Date(t).toLocaleDateString("de-DE") : "");
  async function partnerLaden() {
    const ziel = document.getElementById("v-partner-box");
    let p;
    try { p = await rufen("/verwaltung/partner"); } catch (err) { ziel.textContent = err.message; return; }
    const g = p.gesamt;
    const offen = p.antraege.filter((a) => a.status === "beantragt");
    const STEUER = { privat: "Privatperson, ohne USt.", klein: "Kleinunternehmer, ohne USt.", ust: "USt.-pflichtig: Gutschrift mit 19 % USt." };
    const antrag = (a) => `<div class="v-aufgabe"><span>💸 <b>${euro(a.betrag)}</b> an ${esc(a.name || a.email)} (${esc(a.code)}) ·
      ${a.ziel.art === "paypal" ? `PayPal ${esc(a.ziel.paypal)}` : `IBAN ${esc(a.ziel.iban)}, ${esc(a.ziel.inhaber)}`} · ${esc(STEUER[a.ziel.steuer] || "")}${a.ziel.steuernr ? ` ${esc(a.ziel.steuernr)}` : ""} · beantragt ${tag(a.beantragt)}</span>
      <button class="btn pri" data-pa="ausgezahlt" data-id="${a.id}">Ausgezahlt</button> <button class="btn sec" data-pa="abgelehnt" data-id="${a.id}">Ablehnen</button></div>`;
    const verk = p.verkaeufe.length ? `<table class="v-tabelle"><tr><th>Datum</th><th>Bestellung</th><th>Partner</th><th>Warenwert netto</th><th>Provision</th><th>Stand</th><th></th></tr>
      ${p.verkaeufe.map((v) => `<tr><td>${tag(v.datum)}</td><td>${esc(v.nr)}</td><td>${esc(v.code)}</td><td>${euro(v.basis)}</td><td>${euro(v.betrag)}</td>
        <td>${v.grund ? `keine (${esc(v.grund)})` : ZUSTAND[v.zustand]}${v.zustand === "vorgemerkt" && v.frei_ab ? ` bis ${tag(v.frei_ab)}` : ""}</td>
        <td>${v.grund ? "" : v.zustand === "storniert" ? `<button class="klein" data-pv="provision_wiederherstellen" data-nr="${esc(v.nr)}">wiederherstellen</button>` : `<button class="klein" data-pv="provision_stornieren" data-nr="${esc(v.nr)}">stornieren</button>`}</td></tr>`).join("")}</table>` : "<p>Noch keine Verkäufe über Partner.</p>";
    const liste = p.partner.length ? `<details><summary>Partner (${p.partner.length})</summary><table class="v-tabelle"><tr><th>Code</th><th>Name</th><th>seit</th><th>Verkäufe</th><th>Umsatz netto</th><th>Guthaben</th><th>ausgezahlt</th><th></th></tr>
      ${p.partner.map((x) => `<tr><td>${esc(x.code)}</td><td>${esc(x.name)}<br><span class="klein">${esc(x.email)}</span></td><td>${tag(x.seit)}</td><td>${x.verkaeufe}</td><td>${euro(x.umsatz_netto)}</td><td>${euro(x.guthaben)}</td><td>${euro(x.ausgezahlt)}</td>
        <td>${x.status === "geloescht" ? "Konto gelöscht" : `<button class="klein" data-ps="${x.status === "aktiv" ? "sperren" : "entsperren"}" data-code="${esc(x.code)}">${x.status === "aktiv" ? "sperren" : "entsperren"}</button>`}</td></tr>`).join("")}</table></details>` : "";
    const gs = p.antraege.filter((a) => a.ziel.art === "gutschein");
    ziel.innerHTML = `<p>Aktive Partner: <b>${g.partner}</b> · Verkäufe über Partner: <b>${g.verkaeufe}</b> · Umsatz <b>${euro(g.umsatz_netto)}</b> netto · Provision gesamt <b>${euro(g.provision)}</b></p>
      <p class="klein">Vorgemerkt ${euro(g.vorgemerkt)} · verfügbar ${euro(g.verfuegbar)} · ausgezahlt ${euro(g.ausgezahlt)} (davon ${gs.length} als Shop-Gutschein über ${euro(gs.reduce((t, a) => t + a.ziel.wert, 0))}) · beantragt ${euro(g.beantragt)}${g.eigenkaeufe ? ` · ${g.eigenkaeufe} Eigenkauf${g.eigenkaeufe === 1 ? "" : "e"} ohne Provision` : ""}</p>
      ${offen.length ? `<p><b>Offene Auszahlungen</b> (erst überweisen bzw. per PayPal senden, dann „Ausgezahlt“ klicken; Partner bekommt eine Mail)</p>${offen.map(antrag).join("")}` : "<p class=\"klein\">Keine offenen Auszahlungen.</p>"}
      <p><b>Verkäufe über Partner</b></p>${verk}${liste}`;
    ziel.querySelectorAll("[data-pa]").forEach((k) => k.addEventListener("click", async () => {
      const notiz = k.dataset.pa === "abgelehnt" ? prompt("Grund für den Partner (optional):") : "";
      if (notiz === null) return;
      if (k.dataset.pa === "ausgezahlt" && !confirm("Hast du das Geld wirklich schon geschickt? Der Partner bekommt jetzt eine Mail.")) return;
      k.disabled = true;
      try { await rufen("/verwaltung/partner", { aktion: k.dataset.pa, id: k.dataset.id, notiz }); partnerLaden(); } catch (err) { alert(err.message); k.disabled = false; }
    }));
    ziel.querySelectorAll("[data-pv]").forEach((k) => k.addEventListener("click", async () => {
      if (!confirm(k.dataset.pv === "provision_stornieren" ? "Provision für diese Bestellung streichen?" : "Provision wiederherstellen?")) return;
      try { await rufen("/verwaltung/partner", { aktion: k.dataset.pv, nr: k.dataset.nr }); partnerLaden(); } catch (err) { alert(err.message); }
    }));
    ziel.querySelectorAll("[data-ps]").forEach((k) => k.addEventListener("click", async () => {
      if (!confirm(`Partner ${k.dataset.code} ${k.dataset.ps}?`)) return;
      try { await rufen("/verwaltung/partner", { aktion: k.dataset.ps, code: k.dataset.code }); partnerLaden(); } catch (err) { alert(err.message); }
    }));
  }
  // Eigene Statistik ohne Cookies: Trichter für 7 und 30 Tage, Einstiege nach Quelle, Tage einzeln
  async function statistikLaden() {
    const ziel = document.getElementById("v-stat");
    let s;
    try { s = await rufen("/verwaltung/statistik"); } catch (err) { ziel.textContent = err.message; return; }
    const SCHRITTE = [["einstieg", "Besuche"], ["seite", "Seitenaufrufe"], ["produkt", "Produktseiten angesehen"], ["warenkorb", "In den Warenkorb gelegt"], ["korbseite", "Warenkorb geöffnet"], ["kasse", "Kasse begonnen"], ["bestellung", "Bestellungen"]];
    const QUELLEN = [["ads", "Google-Anzeigen"], ["google", "Google-Suche (unbezahlt)"], ["andere", "Andere Websites"], ["direkt", "Direkt / unbekannt"]];
    const proz = (a, b) => (b ? ` <span class="klein">(${(a / b * 100).toFixed(1).replace(".", ",")} %)</span>` : "");
    const spalte = (t) => SCHRITTE.map(([k], i) => `<td>${s.summe[t][k] || 0}${i >= 2 ? proz(s.summe[t][k] || 0, s.summe[t].einstieg) : ""}</td>`);
    const zeilen = SCHRITTE.map(([, name], i) => `<tr><td>${name}</td>${spalte(7)[i]}${spalte(30)[i]}</tr>`).join("");
    const qz = QUELLEN.map(([k, name]) => `<tr><td>${name}</td><td>${s.quellen[7][k] || 0}</td><td>${s.quellen[30][k] || 0}</td></tr>`).join("");
    const tage = s.tage.map((x) => `<tr><td>${new Date(x.tag + "T12:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" })}</td>${SCHRITTE.map(([k]) => `<td>${x[k] || 0}</td>`).join("")}</tr>`).join("");
    ziel.innerHTML = `<p class="klein">Eigene Zählung ohne Cookies und ohne Einwilligung: nur Tageszähler, keine IP-Adressen, keine Kennung. Prozente = Anteil an den Besuchen. Ein Besuch = Aufruf, der von außen kommt (Google, Anzeige, andere Seite oder direkt eingetippt).</p>
      <table class="v-tabelle"><tr><th></th><th>7 Tage</th><th>30 Tage</th></tr>${zeilen}</table>
      <p><b>Woher kommen die Besuche?</b></p>
      <table class="v-tabelle"><tr><th></th><th>7 Tage</th><th>30 Tage</th></tr>${qz}</table>
      <p><b>Wert der Warenkörbe</b> <span class="klein">(netto, Preise zum Zeitpunkt des Aufrufs; derselbe Korb kann mehrfach zählen, z. B. nach Neuladen)</span></p>
      <table class="v-tabelle"><tr><th></th><th>7 Tage</th><th>30 Tage</th></tr>
      ${[["korbseite", "Warenkorb geöffnet"], ["kasse", "Kasse begonnen"]].map(([k, n]) => `<tr><td>${n}</td>${[7, 30].map((t) => { const w = s.werte?.[t]?.[k] || { anzahl: 0, summe: 0, schnitt: 0 }; return `<td>${w.anzahl}× · zusammen ${euro(w.summe)} · Schnitt ${euro(w.schnitt)}</td>`; }).join("")}</tr>`).join("")}</table>
      ${s.koerbe?.length ? `<details><summary>Warenkörbe einzeln (30 Tage)</summary><table class="v-tabelle"><tr><th>Tag</th><th></th><th>Wert netto</th><th>Artikel</th></tr>
        ${s.koerbe.map((k) => `<tr><td>${new Date(k.tag + "T12:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" })}</td><td>${k.ereignis === "kasse" ? "Kasse" : "Warenkorb"}</td><td>${euro(k.netto)}</td>
        <td>${k.artikel.map((a) => `${a.menge}× ${esc(a.n)}`).join("<br>")}</td></tr>`).join("")}</table></details>` : ""}
      <p id="v-seiten"><b>Aufrufe je Seite</b> <span class="klein">(gezählt seit ${s.seitenAb ? new Date(s.seitenAb + "T12:00:00").toLocaleDateString("de-DE") : "heute"})</span></p>
      ${s.bereiche?.length ? `<table class="v-tabelle"><tr><th>Bereich</th><th>7 Tage</th><th>30 Tage</th><th>verschiedene Seiten</th></tr>
        ${s.bereiche.map((b) => `<tr><td>${esc(b.bereich)}</td><td>${b[7]}</td><td>${b[30]}</td><td>${b.seiten}</td></tr>`).join("")}</table>
        <details><summary>Einzelne Seiten (meistbesuchte zuerst)</summary>
        <p><input type="search" id="v-seiten-filter" placeholder="Filtern, z. B. marke, raumplaner, fritteuse" style="width:100%;max-width:420px"></p>
        <table class="v-tabelle" id="v-seiten-tab"><tr><th>Seite</th><th>Bereich</th><th>7 Tage</th><th>30 Tage</th></tr>
        ${s.seiten.map((x) => `<tr data-such="${esc((x.pfad + " " + x.name + " " + x.bereich).toLowerCase())}"><td><a href="${esc(x.pfad)}" target="_blank" rel="noopener">${esc(x.name || x.pfad)}</a>${x.name ? `<br><span class="klein">${esc(x.pfad)}</span>` : ""}</td><td>${esc(x.bereich)}</td><td>${x[7]}</td><td>${x[30]}</td></tr>`).join("")}</table></details>`
        : '<p class="klein">Noch keine Zahlen je Seite. Die Zählung läuft ab jetzt.</p>'}
      ${tage ? `<details><summary>Tage einzeln</summary><table class="v-tabelle"><tr><th>Tag</th>${SCHRITTE.map(([, n]) => `<th>${n}</th>`).join("")}</tr>${tage}</table></details>` : "<p class=\"klein\">Noch keine Zahlen.</p>"}`;
  }
  document.addEventListener("input", (ev) => {
    if (ev.target.id !== "v-seiten-filter") return;
    const q = ev.target.value.trim().toLowerCase();
    document.querySelectorAll("#v-seiten-tab tr[data-such]").forEach((tr) => { tr.hidden = q && !tr.dataset.such.includes(q); });
  });
  // Newsletter: nur bestätigte Adressen (Double-Opt-in) mit Nachweis; CSV für einen späteren Versanddienst
  const csvFeld = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  async function newsletterLaden() {
    const ziel = document.getElementById("v-nl");
    let n;
    try { n = await rufen("/verwaltung/newsletter"); } catch (err) { ziel.textContent = err.message; return; }
    const a = n.anzahl;
    ziel.innerHTML = `<p>Bestätigt: <b>${a.bestaetigt}</b> · wartet auf Bestätigung: ${a.offen} · abgemeldet: ${a.abgemeldet}
      ${n.mindestwert ? ` · Mindestwert für den Code: ${euro(n.mindestwert)} netto` : " · Code ohne Mindestwert"}</p>
      ${n.liste.length ? `<p><button class="btn sec" id="v-nl-csv">Bestätigte Adressen als CSV herunterladen</button></p>
      <details class="klein"><summary>Liste anzeigen (${n.liste.length})</summary><table class="v-tabelle"><tr><th>E-Mail</th><th>Bestätigt</th><th>Quelle</th><th>Code</th></tr>
      ${n.liste.map((x) => `<tr><td>${esc(x.email)}</td><td>${esc(x.bestaetigt.slice(0, 16).replace("T", " "))}</td><td>${({ kasse: "Kasse", bewertung: "Bewertung" })[x.quelle] || "Anmeldefeld"}</td><td>${esc(x.code)}${x.eingeloest_nr ? ` ✓ ${esc(x.eingeloest_nr)}` : ""}</td></tr>`).join("")}</table></details>
      <p class="klein">Die CSV enthält je Adresse den Nachweis der Einwilligung (Zeitpunkt und IP von Anmeldung und Bestätigung, Wortlaut). Bitte sicher aufbewahren und nur für den Newsletter nutzen.</p>` : "<p>Noch keine bestätigten Anmeldungen.</p>"}`;
    // Statistik und Versand darunter
    const tab = (zeilen, fmt) => zeilen.length ? `<table class="v-tabelle"><tr><th>${fmt === "tag" ? "Tag" : "Monat"}</th><th>Anmeldungen</th><th>Bestätigt</th><th>Abmeldungen</th><th>Widersprüche Bestandskunden</th><th>Codes eingelöst</th></tr>
      ${zeilen.map((z) => `<tr><td>${fmt === "tag" ? esc(z.zeit.split("-").reverse().join(".")) : esc(z.zeit.split("-").reverse().join("/"))}</td><td>${z.anmeldung}</td><td>${z.bestaetigung}</td><td>${z.abmeldung}</td><td>${z.widerspruch || 0}</td><td>${z.eingeloest}</td></tr>`).join("")}</table>` : "<p>Noch keine Daten.</p>";
    const quote = (() => { const t = n.statistik.monate.reduce((x, z) => ({ an: x.an + z.anmeldung, be: x.be + z.bestaetigung }), { an: 0, be: 0 }); return t.an ? Math.round(t.be / t.an * 100) : null; })();
    const bk = n.bestandskunden || { aktiv: 0, gesperrt: 0, kategorien: {}, liste: [] };
    const STATUS_A = { laeuft: "läuft", fertig: "fertig", abgebrochen: "abgebrochen" };
    const ausg = n.ausgaben.length ? n.ausgaben.map((x) => `<div class="v-aufgabe"><span><b>${esc(x.betreff)}</b> · ${x.gruppe === "bestandskunden" ? "Bestandskunden" : "Abonnenten"} · ${esc(x.gestartet.slice(0, 16).replace("T", " "))} · ${STATUS_A[x.status] || esc(x.status)} ·
      ${x.gesendet} von ${x.empfaenger} verschickt${x.fehler ? `, ${x.fehler} Fehler` : ""}${x.status === "laeuft" ? `, noch ${x.offen} offen` : ""}</span>
      ${x.status === "laeuft" ? `<button class="btn sec" data-nl-stop="${x.id}">Abbrechen</button>` : ""}</div>`).join("") : "<p>Noch kein Newsletter verschickt.</p>";
    ziel.insertAdjacentHTML("afterend", `
      <div class="v-karte"><b>Bestandskunden (§ 7 Abs. 3 UWG)</b>
        <p>Aktiv: <b>${bk.aktiv}</b> · widersprochen (dauerhaft gesperrt): ${bk.gesperrt}</p>
        <p class="klein">Nur Käufer, die ab ${esc(bk.hinweis_stand || "")} bestellt haben (seitdem steht der Hinweis an der Kasse); ältere Käufer sind nicht dabei. Gast- und Kontobestellungen gleich. Kein Gutscheincode. Werbung nur für Produkte, die dem Gekauften ähnlich sind.</p>
        ${bk.liste.length ? `<p><button class="btn sec" id="v-bk-csv">Bestandskunden als CSV herunterladen</button></p>` : ""}</div>
      <div class="v-karte"><b>Statistik</b>${quote != null ? `<p class="klein">Bestätigungsquote der letzten 12 Monate: ${quote} %. Unbestätigte Anmeldungen werden nach 30 Tagen gelöscht.</p>` : ""}
        <details open><summary>Je Monat</summary>${tab(n.statistik.monate, "monat")}</details>
        <details><summary>Je Tag (letzte 31 Tage)</summary>${tab(n.statistik.tage, "tag")}</details></div>
      <div class="v-karte"><b>Newsletter verschicken</b>
        <p class="klein">Erst Testmail an ${esc(DG.mail || "sales@")} schicken und prüfen, dann an alle ${a.bestaetigt} bestätigten Adressen. Abmeldelink und Impressum kommen automatisch dazu.
        Versand gedrosselt: höchstens ${n.tageslimit} Newsletter-Mails pro Tag (heute schon ${n.heute_gesendet}), alle 10 Minuten ein Schwung.</p>
        <form id="v-nl-form">
        <fieldset style="border:0;padding:0;margin:0 0 10px"><legend><b>An wen?</b></legend>
        <label class="check"><input type="radio" name="gruppe" value="newsletter" checked> Newsletter-Abonnenten mit Einwilligung (${a.bestaetigt})</label>
        <label class="check"><input type="radio" name="gruppe" value="bestandskunden"> Bestandskunden (§ 7 Abs. 3 UWG, ohne Einwilligung, ${bk.aktiv} aktiv). Nur Angebote zu Produkten, die dem Gekauften ähnlich sind!</label>
        <div id="v-nl-kat" class="klein" hidden><p>Kategorien, zu denen dieser Newsletter Angebote macht. Er geht nur an Kunden, die in einer davon gekauft haben (Abonnenten ausgenommen, die bekommen den normalen Newsletter):</p>
        ${Object.keys(bk.kategorien).length ? Object.entries(bk.kategorien).map(([k, z]) => `<label class="check"><input type="checkbox" name="kat" value="${esc(k)}"> ${esc(k)} (${z})</label>`).join("") : "<p>Noch keine Bestandskunden.</p>"}</div></fieldset>
        <label>Betreff <input type="text" name="betreff" maxlength="150" required></label>
        <label>Text (Links einfach als https://… einfügen). Bei gestaltetem Newsletter: Textfassung für Mailprogramme ohne HTML, darf leer bleiben (wird dann aus dem HTML erzeugt). <textarea name="text" rows="10"></textarea></label>
        <label>Gestalteter Newsletter (HTML, optional): einfügen oder Datei wählen. Muss {{ABMELDEN}} für den Abmeldelink enthalten. <textarea name="html" rows="4" spellcheck="false" placeholder="<!doctype html>…"></textarea></label>
        <p><input type="file" id="v-nl-datei" accept=".html,.htm,text/html"> <span class="klein" id="v-nl-html-info"></span></p>
        <p><button class="btn sec" type="button" id="v-nl-test">Testmail senden</button> <button class="btn pri" type="button" id="v-nl-los">Jetzt verschicken</button></p>
        <p class="klein" id="v-nl-meldung" role="status"></p></form>
        <h3 style="font-size:15px;margin:14px 0 6px">Bisherige Newsletter</h3>${ausg}</div>`);
    const bkK = document.getElementById("v-bk-csv");
    if (bkK) bkK.addEventListener("click", () => {
      const spalten = ["email", "seit", "hinweis_stand", "letzte_bestellung", "kategorien", "gesperrt"];
      const csv = "\ufeff" + [spalten.join(";"), ...bk.liste.map((x) => spalten.map((sp) => csvFeld(x[sp])).join(";"))].join("\r\n");
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const l = Object.assign(document.createElement("a"), { href: url, download: `bestandskunden-domogastro-${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    const form = document.getElementById("v-nl-form"), meld = document.getElementById("v-nl-meldung");
    const htmlInfo = () => { const h = form.html.value.trim(); document.getElementById("v-nl-html-info").textContent = h ? `HTML geladen (${Math.round(h.length / 1024)} KB)${h.includes("{{ABMELDEN}}") ? "" : " – {{ABMELDEN}} fehlt!"}` : ""; };
    const merken = () => { try { localStorage.setItem("dg-nl-entwurf", JSON.stringify({ betreff: form.betreff.value, text: form.text.value, html: form.html.value })); } catch {} };
    try { const e = JSON.parse(localStorage.getItem("dg-nl-entwurf") || "null"); if (e) { form.betreff.value = e.betreff || ""; form.text.value = e.text || ""; form.html.value = e.html || ""; } } catch {}
    htmlInfo();
    form.addEventListener("input", () => { merken(); htmlInfo(); });
    document.getElementById("v-nl-datei").addEventListener("change", async (ev) => {
      const f = ev.target.files[0]; if (!f) return;
      form.html.value = await f.text();
      const t = form.html.value.match(/<title>([^<]*)<\/title>/i);
      if (t && !form.betreff.value) form.betreff.value = t[1].trim();
      merken(); htmlInfo();
    });
    const gruppe = () => form.querySelector("input[name=gruppe]:checked").value;
    form.querySelectorAll("input[name=gruppe]").forEach((r) => r.addEventListener("change", () => { document.getElementById("v-nl-kat").hidden = gruppe() !== "bestandskunden"; }));
    const daten = () => ({ betreff: form.betreff.value.trim(), text: form.text.value, html: form.html.value, gruppe: gruppe(),
      kategorien: [...form.querySelectorAll("input[name=kat]:checked")].map((x) => x.value) });
    document.getElementById("v-nl-test").addEventListener("click", async (ev) => {
      ev.target.disabled = true;
      try { const r = await rufen("/verwaltung/newsletter/test", daten()); meld.textContent = `Testmail an ${r.an} verschickt. Bitte im Postfach prüfen.`; }
      catch (err) { meld.textContent = err.message; }
      ev.target.disabled = false;
    });
    document.getElementById("v-nl-los").addEventListener("click", async (ev) => {
      const ziel = gruppe() === "bestandskunden" ? "die Bestandskunden der gewählten Kategorien" : `alle ${a.bestaetigt} bestätigten Abonnenten`;
      if (!confirm(`Newsletter „${form.betreff.value}“ jetzt an ${ziel} verschicken? Das lässt sich nicht zurückholen (nur noch nicht verschickte Mails lassen sich abbrechen).`)) return;
      ev.target.disabled = true;
      try { const r = await rufen("/verwaltung/newsletter/senden", { ...daten(), sicher: true }); try { localStorage.removeItem("dg-nl-entwurf"); } catch {}
        alert(`Versand gestartet: ${r.empfaenger} Empfänger, höchstens ${r.tageslimit} pro Tag.`); laden(); }
      catch (err) { meld.textContent = err.message; ev.target.disabled = false; }
    });
    box.querySelectorAll("[data-nl-stop]").forEach((k) => k.addEventListener("click", async () => {
      if (!confirm("Versand abbrechen? Bereits verschickte Mails bleiben verschickt.")) return;
      try { await rufen("/verwaltung/newsletter/abbrechen", { id: k.dataset.nlStop }); laden(); } catch (err) { alert(err.message); }
    }));
    const k = document.getElementById("v-nl-csv");
    if (k) k.addEventListener("click", () => {
      const spalten = ["email", "bestaetigt", "bestaetigt_ip", "angemeldet", "anmelde_ip", "quelle", "einwilligung", "code", "eingeloest_nr"];
      const csv = "\ufeff" + [spalten.join(";"), ...n.liste.map((x) => spalten.map((s) => csvFeld(x[s])).join(";"))].join("\r\n");
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const l = Object.assign(document.createElement("a"), { href: url, download: `newsletter-domogastro-${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  laden();
})();
