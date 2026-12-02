/* Domo Gastro – 3D-Ansicht des Raumplaners (Lenn 2026-12-01).
   Wird erst geladen, wenn jemand auf „3D-Ansicht“ klickt. Geräte sind maßgenaue Körper in Edelstahl-Optik,
   das Produktfoto liegt auf der Vorderseite (Foto über den Shop-Server /bild, weil WebGL CORS braucht).
   Später können einzelne Geräte echte 3D-Modelle bekommen (Feld „m“ in planer.json, noch nicht genutzt). */
import * as THREE from "./three.module.min.js";
import { OrbitControls } from "./OrbitControls.js";
import { RoomEnvironment } from "./RoomEnvironment.js";

const RAUMHOEHE = 2600, WAND = 120, HAUBE_UNTEN = 2000;
let szene, kamera, renderer, steuerung, gruppe, behaelter, waende = [], laeuft = false, ersteAnsicht = true, letzteGroesse = "";
// Verschieben in 3D (Lenn 2026-12-02): Gerät anfassen → auf dem Boden ziehen; der Planer rastet ein und prüft Überschneidungen
let rueckruf = {}, greifbar = [], zieh = null;
const strahl = new THREE.Raycaster(), zeiger = new THREE.Vector2(), bodenEbene = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), treffer = new THREE.Vector3();
const AUSWAHL = new THREE.LineBasicMaterial({ color: 0x22c3e6 });
const texturen = new Map();

function material(farbe, metall = 0.55, rau = 0.38) {
  return new THREE.MeshStandardMaterial({ color: farbe, metalness: metall, roughness: rau });
}
const STAHL = material(0xc9cfd6), STAHL_DUNKEL = material(0x8e98a4, 0.6, 0.45);
const WANDMAT = new THREE.MeshStandardMaterial({ color: 0xd9dee4, roughness: 0.92 });
const HAUBE = material(0xd5dae0, 0.7, 0.3);

// Foto „eingepasst“ auf eine Leinwand im Seitenverhältnis der Vorderseite (helles Grau außen, wie gebürsteter Stahl)
function fototextur(url, breite, hoehe) {
  const schluessel = url + "|" + Math.round(breite / hoehe * 100);
  if (texturen.has(schluessel)) return texturen.get(schluessel);
  const leinwand = document.createElement("canvas");
  const s = 512 / Math.max(breite, hoehe);
  leinwand.width = Math.max(64, Math.round(breite * s)); leinwand.height = Math.max(64, Math.round(hoehe * s));
  const c = leinwand.getContext("2d");
  c.fillStyle = "#e4e8ec"; c.fillRect(0, 0, leinwand.width, leinwand.height);
  const tex = new THREE.CanvasTexture(leinwand);
  tex.colorSpace = THREE.SRGBColorSpace;
  const bild = new Image();
  bild.crossOrigin = "anonymous";
  bild.onload = () => {
    const f = Math.min(leinwand.width / bild.width, leinwand.height / bild.height) * 0.96;
    const w = bild.width * f, h = bild.height * f;
    c.drawImage(bild, (leinwand.width - w) / 2, (leinwand.height - h) / 2, w, h);
    tex.needsUpdate = true; zeichnen();
  };
  bild.src = url;
  texturen.set(schluessel, tex);
  return tex;
}

function aufbauen(ziel) {
  behaelter = ziel;
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMappingExposure = 0.8;
  ziel.appendChild(renderer.domElement);
  szene = new THREE.Scene();
  szene.background = new THREE.Color(0x0a1628);
  const pmrem = new THREE.PMREMGenerator(renderer);
  szene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  szene.environmentIntensity = 0.55;
  kamera = new THREE.PerspectiveCamera(45, 1.5, 50, 200000);
  // vor OrbitControls anmelden, damit ein Griff auf ein Gerät das Drehen der Kamera abschaltet
  const flaeche = renderer.domElement;
  flaeche.addEventListener("pointerdown", greifen);
  flaeche.addEventListener("pointermove", ziehen);
  flaeche.addEventListener("pointerup", loslassen);
  flaeche.addEventListener("pointercancel", loslassen);
  flaeche.addEventListener("pointermove", (ev) => { if (!zieh) flaeche.style.cursor = treffen(ev) ? "grab" : ""; });
  steuerung = new OrbitControls(kamera, renderer.domElement);
  steuerung.enableDamping = true;
  steuerung.maxPolarAngle = Math.PI * 0.49;
  steuerung.addEventListener("change", zeichnen);
  szene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.55));
  const sonne = new THREE.DirectionalLight(0xffffff, 1.6);
  sonne.castShadow = true;
  sonne.shadow.mapSize.set(2048, 2048);
  sonne.shadow.bias = -0.0005;
  szene.add(sonne); szene.add(sonne.target);
  szene.userData.sonne = sonne;
  new ResizeObserver(() => groesse()).observe(ziel);
}

function groesse() {
  const w = behaelter.clientWidth, h = behaelter.clientHeight;
  if (!w || !h || letzteGroesse === w + "x" + h) return;
  letzteGroesse = w + "x" + h;
  renderer.setSize(w, h, false);
  renderer.domElement.style.width = "100%"; renderer.domElement.style.height = "100%";
  kamera.aspect = w / h; kamera.updateProjectionMatrix(); zeichnen();
}

function strahlVon(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  zeiger.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  strahl.setFromCamera(zeiger, kamera);
}
function treffen(ev) {
  strahlVon(ev);
  const t = strahl.intersectObjects(greifbar.filter((g) => g.visible), true)[0];
  if (!t) return null;
  let o = t.object; while (o && o.userData.idx === undefined) o = o.parent;
  return o || null;
}
function greifen(ev) {
  if (ev.button !== 0 && ev.pointerType === "mouse") return;
  const o = treffen(ev);
  if (!o) return;
  if (!strahl.ray.intersectPlane(bodenEbene, treffer)) return;
  steuerung.enabled = false;
  zieh = { idx: o.userData.idx, dx: treffer.x - o.userData.x, dy: treffer.z - o.userData.y, id: ev.pointerId };
  renderer.domElement.setPointerCapture(ev.pointerId);
  renderer.domElement.style.cursor = "grabbing";
  if (rueckruf.waehlen) rueckruf.waehlen(o.userData.idx);
}
function ziehen(ev) {
  if (!zieh || ev.pointerId !== zieh.id) return;
  strahlVon(ev);
  if (!strahl.ray.intersectPlane(bodenEbene, treffer)) return;
  if (rueckruf.schieben) rueckruf.schieben(zieh.idx, treffer.x - zieh.dx, treffer.z - zieh.dy);
}
function loslassen(ev) {
  if (!zieh || (ev && ev.pointerId !== zieh.id)) return;
  zieh = null; steuerung.enabled = true; renderer.domElement.style.cursor = "";
}

function kiste(w, h, d, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

// Gerät: Korpus aus Stahl, Arbeitsplatte etwas heller, Foto auf der Vorderseite (+z vor der Drehung)
function geraet(t) {
  const g = new THREE.Group();
  const h = t.h || 850;
  if (t.typ === "oben") {
    const k = kiste(t.w, h, t.d, HAUBE);
    k.position.y = HAUBE_UNTEN + h / 2;
    g.add(k);
    // Haube von unten offen: dunkle Unterseite andeuten
    const innen = new THREE.Mesh(new THREE.PlaneGeometry(t.w - 40, t.d - 40), STAHL_DUNKEL);
    innen.rotation.x = Math.PI / 2; innen.position.y = HAUBE_UNTEN + 2;
    g.add(innen);
    return g;
  }
  const mats = [STAHL, STAHL, material(0xdfe3e8, 0.5, 0.3), STAHL_DUNKEL, STAHL, STAHL];
  if (t.foto) {
    mats[4] = new THREE.MeshStandardMaterial({ map: fototextur(t.foto, t.w, h), metalness: 0.15, roughness: 0.5 });
  }
  const k = kiste(t.w, h, t.d, mats);
  k.position.y = h / 2;
  g.add(k);
  return g;
}

function flaeche(t, farbe, deckkraft) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(t.w, t.d),
    new THREE.MeshBasicMaterial({ color: farbe, transparent: true, opacity: deckkraft, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 3;
  return m;
}

function bauen(daten) {
  if (gruppe) { szene.remove(gruppe); gruppe.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); }
  gruppe = new THREE.Group(); waende = []; greifbar = [];
  const W = daten.w, D = daten.d;
  // Boden (Fliesen-Raster 0,5 m)
  const boden = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: 0x8f99a5, roughness: 0.8 }));
  boden.rotation.x = -Math.PI / 2; boden.position.set(W / 2, 0, D / 2); boden.receiveShadow = true;
  gruppe.add(boden);
  const raster = new THREE.GridHelper(Math.max(W, D), Math.max(W, D) / 500, 0x6f7a87, 0x7d8895);
  raster.position.set(Math.max(W, D) / 2, 1, Math.max(W, D) / 2);
  raster.material.transparent = true; raster.material.opacity = 0.35;
  // Raster nur innerhalb des Raums: per Clipping
  raster.material.clippingPlanes = [new THREE.Plane(new THREE.Vector3(-1, 0, 0), W), new THREE.Plane(new THREE.Vector3(0, 0, -1), D)];
  renderer.localClippingEnabled = true;
  gruppe.add(raster);
  // Außenwände: die zur Kamera zeigenden werden beim Zeichnen ausgeblendet
  [[W / 2, -WAND / 2, W + 2 * WAND, WAND, 0, -1], [W / 2, D + WAND / 2, W + 2 * WAND, WAND, 0, 1],
   [-WAND / 2, D / 2, WAND, D, -1, 0], [W + WAND / 2, D / 2, WAND, D, 1, 0]].forEach(([x, z, w, d, nx, nz]) => {
    const m = kiste(w, RAUMHOEHE, d, WANDMAT); m.position.set(x, RAUMHOEHE / 2, z);
    m.userData.normale = new THREE.Vector3(nx, 0, nz);
    waende.push(m); gruppe.add(m);
  });
  daten.teile.forEach((t) => {
    let obj;
    if (t.typ === "wand") { obj = kiste(t.sw, RAUMHOEHE, t.sd, WANDMAT); obj.position.y = RAUMHOEHE / 2; }
    else if (t.typ === "tuer") obj = flaeche({ w: t.sw, d: t.sd }, 0xf5b942, 0.35);
    else if (t.typ === "frei") obj = flaeche({ w: t.sw, d: t.sd }, 0x3ddc97, 0.25);
    else obj = geraet(t);
    const huelle = new THREE.Group();
    huelle.add(obj);
    if (t.typ !== "wand" && t.typ !== "tuer" && t.typ !== "frei") obj.rotation.y = -t.r * Math.PI / 180;
    huelle.position.set(t.x + t.sw / 2, 0, t.y + t.sd / 2);
    huelle.userData = { idx: t.idx, x: t.x, y: t.y };
    if (t.gewaehlt) {
      const hoch = t.typ === "wand" ? RAUMHOEHE : t.typ === "tuer" || t.typ === "frei" ? 20 : t.typ === "oben" ? HAUBE_UNTEN + (t.h || 450) : (t.h || 850);
      const rahmen = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(t.sw + 30, hoch + 30, t.sd + 30)), AUSWAHL);
      rahmen.position.y = hoch / 2; rahmen.raycast = () => {};
      huelle.add(rahmen);
    }
    greifbar.push(huelle);
    gruppe.add(huelle);
  });
  szene.add(gruppe);
  const sonne = szene.userData.sonne, gr = Math.max(W, D);
  sonne.position.set(W * 0.3, gr * 1.6, D * 1.2); sonne.target.position.set(W / 2, 0, D / 2);
  const c = sonne.shadow.camera; c.left = -gr; c.right = gr; c.top = gr; c.bottom = -gr; c.near = 100; c.far = gr * 5; c.updateProjectionMatrix();
  if (ersteAnsicht || daten.neueAnsicht) {
    ersteAnsicht = false;
    steuerung.target.set(W / 2, 600, D / 2);
    kamera.position.set(W / 2 + gr * 0.15, gr * 0.95, D + gr * 0.75);
    steuerung.update();
  }
  zeichnen();
}

function waendeAusblenden() {
  const blick = new THREE.Vector3().subVectors(kamera.position, steuerung.target).setY(0).normalize();
  waende.forEach((w) => { w.visible = w.userData.normale.dot(blick) < 0.35; });
}

function zeichnen() {
  if (laeuft || !renderer) return;
  laeuft = true;
  requestAnimationFrame(() => {
    laeuft = false;
    if (steuerung.update()) zeichnen();
    waendeAusblenden();
    renderer.render(szene, kamera);
  });
}

export function zeigen(ziel, daten, rueck) {
  rueckruf = rueck || {};
  if (!renderer) aufbauen(ziel);
  groesse();
  bauen(daten);
}
