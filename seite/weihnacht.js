// Weihnachten auf der Startseite (Lenn 2026-12-12): leiser Schneefall im Startbereich.
// Ob Weihnachtszeit ist, entscheidet das kleine Skript im Startbereich (Klasse "weihnacht" an <html>, 1.12.–6.1.).
// Danach passiert hier nichts mehr, auch wenn die Seite noch nicht neu gebaut wurde.
(function () {
  "use strict";
  if (!document.documentElement.classList.contains("weihnacht")) return;
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var hero = document.querySelector(".hero");
  if (!hero) return;
  var c = document.createElement("canvas");
  c.className = "wb-schnee"; c.setAttribute("aria-hidden", "true");
  hero.insertBefore(c, hero.firstChild);
  var ctx = c.getContext("2d"), flocken = [], w = 0, h = 0, dpr = 1, sichtbar = true, letzte = 0;
  function groesse() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = hero.clientWidth; h = hero.clientHeight;
    c.width = w * dpr; c.height = h * dpr;
    var soll = Math.round(Math.min(110, w * h / 9000));
    while (flocken.length < soll) flocken.push(neu(true));
    flocken.length = soll;
  }
  function neu(irgendwo) {
    var r = Math.random() * 2.2 + 0.8;
    return { x: Math.random() * w, y: irgendwo ? Math.random() * h : -6, r: r, v: 12 + r * 11, p: Math.random() * 6.3, a: 0.35 + Math.random() * 0.5 };
  }
  function schritt(t) {
    var dt = Math.min(0.05, (t - (letzte || t)) / 1000); letzte = t;
    if (sichtbar) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      for (var i = 0; i < flocken.length; i++) {
        var f = flocken[i];
        f.y += f.v * dt; f.p += dt * 0.9; f.x += Math.sin(f.p) * 0.25;
        if (f.y > h + 6) flocken[i] = f = neu(false);
        ctx.globalAlpha = f.a; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fillStyle = "#fff"; ctx.fill();
      }
    }
    requestAnimationFrame(schritt);
  }
  groesse();
  window.addEventListener("resize", groesse);
  if ("IntersectionObserver" in window) new IntersectionObserver(function (e) { sichtbar = e[0].isIntersecting; }).observe(hero);
  requestAnimationFrame(schritt);
})();
