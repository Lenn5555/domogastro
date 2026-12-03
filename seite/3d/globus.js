/* Domo Gastro – drehbarer Globus mit allen Marken als Stecknadeln (Lenn 2026-12-03, Seite „Unsere Marken“).
   Ländergrenzen: /bilder/welt.json (Natural Earth, gebaut von werkzeuge/welt_bauen.py), Firmensitze aus daten/marken.json.
   Ziehen dreht die Kugel, ohne Berührung dreht sie sich langsam selbst. Klick auf Nadel oder Schild öffnet die Marke. */
import * as THREE from "./three.module.min.js";
import { OrbitControls } from "./OrbitControls.js";

const kasten = document.querySelector(".globus");
if (kasten) start(kasten).catch(function () { kasten.hidden = true; });

const MEER = "#d9eef5", LAND = "#22385a", GRENZE = "#5c7394", MARKE_LAND = "#00b4d8", NADEL = "#e63946";
const R = 1;

function punkt(lat, lon, r) {
  const a = lat * Math.PI / 180, b = lon * Math.PI / 180;
  return new THREE.Vector3(r * Math.cos(a) * Math.cos(b), r * Math.sin(a), -r * Math.cos(a) * Math.sin(b));
}

function textur(welt, markenLaender) {
  const B = 4096, H = 2048, c = document.createElement("canvas");
  c.width = B; c.height = H;
  const g = c.getContext("2d");
  g.fillStyle = MEER; g.fillRect(0, 0, B, H);
  g.lineJoin = "round";
  for (const [iso, ringe] of welt.l) {
    for (const r of ringe) {
      // Ringe über die Datumsgrenze „aufwickeln“, dann dreimal versetzt zeichnen (die Leinwand schneidet ab)
      const pkt = [];
      let vor = null, plus = 0;
      for (let i = 0; i < r.length; i += 2) {
        let lon = r[i] + plus;
        if (vor !== null && lon - vor > 180) { plus -= 360; lon -= 360; }
        else if (vor !== null && vor - lon > 180) { plus += 360; lon += 360; }
        pkt.push([lon, r[i + 1]]); vor = lon;
      }
      for (const v of [-360, 0, 360]) {
        g.beginPath();
        pkt.forEach(function (p, i) {
          const x = (p[0] + v + 180) / 360 * B, y = (90 - p[1]) / 180 * H;
          if (i) g.lineTo(x, y); else g.moveTo(x, y);
        });
        g.closePath();
        g.fillStyle = markenLaender.has(iso) ? MARKE_LAND : LAND;
        g.fill();
        g.strokeStyle = GRENZE; g.lineWidth = 1.4; g.stroke();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

async function start(kasten) {
  const marken = JSON.parse(kasten.querySelector("script[type='application/json']").textContent);
  const welt = await fetch(kasten.dataset.welt).then(function (r) { return r.json(); });
  const flaeche = kasten.querySelector(".globus-flaeche");
  const schilder = kasten.querySelector(".globus-schilder");
  const linien = kasten.querySelector(".globus-linien");

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  flaeche.appendChild(renderer.domElement);
  const szene = new THREE.Scene();
  const kamera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);

  const kugel = new THREE.Mesh(new THREE.SphereGeometry(R, 96, 64),
    new THREE.MeshLambertMaterial({ map: textur(welt, new Set(marken.map(function (m) { return m.land; }))) }));
  szene.add(kugel);
  // leichter Schimmer am Rand (Atmosphäre)
  szene.add(new THREE.Mesh(new THREE.SphereGeometry(R * 1.035, 64, 48),
    new THREE.MeshBasicMaterial({ color: 0x00b4d8, transparent: true, opacity: 0.12, side: THREE.BackSide })));
  szene.add(new THREE.AmbientLight(0xffffff, 1.9));
  const licht = new THREE.DirectionalLight(0xffffff, 1.3);
  kamera.add(licht); licht.position.set(-1.5, 1.5, 1);
  szene.add(kamera);

  // Stecknadeln: dünner Stift + Kopf, senkrecht auf der Oberfläche
  const kopfGeo = new THREE.SphereGeometry(0.022, 20, 14), stiftGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 0.07, 8);
  const kopfMat = new THREE.MeshPhongMaterial({ color: NADEL, shininess: 80 }), stiftMat = new THREE.MeshPhongMaterial({ color: 0xc8cdd3, shininess: 90 });
  const nadeln = marken.map(function (m) {
    const n = new THREE.Group(), boden = punkt(m.lat, m.lon, R);
    const stift = new THREE.Mesh(stiftGeo, stiftMat); stift.position.y = 0.035;
    const kopf = new THREE.Mesh(kopfGeo, kopfMat); kopf.position.y = 0.072; kopf.userData.marke = m;
    n.add(stift, kopf);
    n.position.copy(boden);
    n.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), boden.clone().normalize());
    szene.add(n);
    const a = document.createElement("a");
    a.className = "globus-schild"; a.href = m.url;
    a.innerHTML = '<b></b><span></span>';
    a.querySelector("b").textContent = m.name; a.querySelector("span").textContent = m.ort;
    schilder.appendChild(a);
    const l = document.createElementNS("http://www.w3.org/2000/svg", "line");
    linien.appendChild(l);
    return { m: m, kopf: kopf, schild: a, linie: l, spitze: punkt(m.lat, m.lon, R + 0.094), normale: boden.clone().normalize() };
  });

  const steuerung = new OrbitControls(kamera, renderer.domElement);
  steuerung.enableZoom = false; steuerung.enablePan = false; steuerung.enableDamping = true; steuerung.dampingFactor = 0.08;
  steuerung.rotateSpeed = 0.6;
  const ruhig = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  steuerung.autoRotate = !ruhig; steuerung.autoRotateSpeed = 0.5;
  let pause;
  steuerung.addEventListener("start", function () { steuerung.autoRotate = false; clearTimeout(pause); });
  steuerung.addEventListener("end", function () { clearTimeout(pause); if (!ruhig) pause = setTimeout(function () { steuerung.autoRotate = true; }, 5000); });
  // Start: Blick auf Europa, wo die meisten Marken sitzen
  kamera.position.copy(punkt(38, 22, 4));
  steuerung.update();

  // Klick auf einen Nadelkopf öffnet die Marke (Ziehen zählt nicht als Klick)
  const strahl = new THREE.Raycaster(), maus = new THREE.Vector2();
  let unten = null;
  renderer.domElement.addEventListener("pointerdown", function (ev) { unten = [ev.clientX, ev.clientY]; });
  renderer.domElement.addEventListener("pointerup", function (ev) {
    if (!unten || Math.hypot(ev.clientX - unten[0], ev.clientY - unten[1]) > 6) return;
    const r = renderer.domElement.getBoundingClientRect();
    maus.set((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1);
    strahl.setFromCamera(maus, kamera);
    const t = strahl.intersectObjects(nadeln.map(function (n) { return n.kopf; }).concat([kugel]))[0];
    if (t && t.object.userData.marke) location.href = t.object.userData.marke.url;
  });

  let b = 0, h = 0;
  function groesse() {
    const nb = flaeche.clientWidth, nh = flaeche.clientHeight;
    if (nb === b && nh === h) return;
    b = nb; h = nh;
    renderer.setSize(b, h, false);
    kamera.aspect = b / h;
    kamera.updateProjectionMatrix();
    // Abstand so wählen, dass die ganze Kugel in die schmalere Richtung passt
    const halb = Math.min(15, Math.atan(Math.tan(15 * Math.PI / 180) * kamera.aspect) * 180 / Math.PI) * Math.PI / 180;
    kamera.position.setLength(R * 1.1 / Math.sin(halb));
    linien.setAttribute("viewBox", "0 0 " + b + " " + h);
  }

  // Schilder neben die sichtbaren Nadeln legen, übereinanderliegende nach unten schieben
  const v = new THREE.Vector3(), blick = new THREE.Vector3();
  function schilderSetzen() {
    blick.copy(kamera.position).normalize();
    const sichtbar = [];
    for (const n of nadeln) {
      const vorne = n.normale.dot(blick) > 0.18;
      n.schild.hidden = !vorne; n.linie.style.display = vorne ? "" : "none";
      if (!vorne) continue;
      v.copy(n.spitze).project(kamera);
      n.x = (v.x + 1) / 2 * b; n.y = (1 - v.y) / 2 * h;
      sichtbar.push(n);
    }
    sichtbar.sort(function (a, c) { return a.y - c.y; });
    // westliche Nadeln bekommen ihr Schild links, östliche rechts (Mitte = mittlere Nadel), am Rand immer nach innen
    const xs = sichtbar.map(function (n) { return n.x; }).sort(function (a, c) { return a - c; });
    const mitte = xs.length ? xs[Math.floor((xs.length - 1) / 2)] : b / 2;
    const links = [], rechts = [];
    for (const n of sichtbar) ((n.x > b * 0.75 || (n.x <= mitte && n.x > b * 0.25)) ? links : rechts).push(n);
    for (const [gruppe, seite] of [[rechts, 1], [links, -1]]) {
      let unterkante = -Infinity;
      for (const n of gruppe) {
        const sh = n.schild.offsetHeight || 34, sb = n.schild.offsetWidth || 120;
        let y = Math.max(n.y - sh - 8, unterkante + 4);
        y = Math.min(y, h - sh - 2);
        unterkante = y + sh;
        let x = seite > 0 ? n.x + 18 : n.x - 18 - sb;
        x = Math.max(2, Math.min(x, b - sb - 2));
        n.schild.style.transform = "translate(" + Math.round(x) + "px," + Math.round(y) + "px)";
        n.linie.setAttribute("x1", n.x); n.linie.setAttribute("y1", n.y);
        n.linie.setAttribute("x2", seite > 0 ? x : x + sb); n.linie.setAttribute("y2", y + sh / 2);
      }
    }
  }

  let sichtbarImFenster = true;
  if ("IntersectionObserver" in window) new IntersectionObserver(function (e) { sichtbarImFenster = e[0].isIntersecting; }).observe(kasten);
  function bild() {
    requestAnimationFrame(bild);
    if (!sichtbarImFenster) return;
    groesse();
    steuerung.update();
    renderer.render(szene, kamera);
    schilderSetzen();
  }
  kasten.classList.add("bereit");
  bild();
}
