# Erzeugt den Weihnachtsbaum für die Startseite (Lenn 2026-12-12). Aufruf: python3 werkzeuge/weihnachtsbaum.py seite/bilder/weihnachtsbaum.svg
import random, math
random.seed(7)
W, H = 360, 520
teile = []
teile.append('''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 520"><style>.wb-l{animation:f 2.6s ease-in-out infinite;animation-delay:var(--d)}@keyframes f{0%,100%{opacity:1}50%{opacity:.35}}.wb-glanz{animation:g 3.2s ease-in-out infinite;transform-origin:180px 58px}@keyframes g{0%,100%{opacity:.75;transform:scale(1)}50%{opacity:1;transform:scale(1.12)}}@media (prefers-reduced-motion:reduce){.wb-l,.wb-glanz{animation:none}}</style><defs>
<linearGradient id="wbT" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0d3b2e"/><stop offset=".45" stop-color="#1c6b4c"/><stop offset=".62" stop-color="#17583f"/><stop offset="1" stop-color="#0a2c22"/></linearGradient>
<linearGradient id="wbS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".0"/><stop offset="1" stop-color="#000" stop-opacity=".28"/></linearGradient>
<radialGradient id="wbR" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#ff8a8a"/><stop offset=".45" stop-color="#d0202f"/><stop offset="1" stop-color="#6e0a14"/></radialGradient>
<radialGradient id="wbC" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#c9f6ff"/><stop offset=".45" stop-color="#22C3E6"/><stop offset="1" stop-color="#0b5d73"/></radialGradient>
<radialGradient id="wbG" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#fff2c4"/><stop offset=".45" stop-color="#e0b44c"/><stop offset="1" stop-color="#7a5714"/></radialGradient>
<radialGradient id="wbL"><stop offset="0" stop-color="#fff7d6"/><stop offset=".35" stop-color="#ffd879" stop-opacity=".9"/><stop offset="1" stop-color="#ffb300" stop-opacity="0"/></radialGradient>
<radialGradient id="wbStern"><stop offset="0" stop-color="#fff6cf" stop-opacity=".9"/><stop offset="1" stop-color="#ffd25a" stop-opacity="0"/></radialGradient>
</defs>''')
# Stamm
teile.append('<rect x="166" y="440" width="28" height="44" rx="4" fill="#4a2c17"/><rect x="166" y="440" width="10" height="44" fill="#5d3a1f"/>')
# Etagen von unten nach oben: (y_unten, halbe_breite, hoehe)
etagen = [(452, 165, 150), (378, 136, 140), (304, 108, 128), (232, 80, 116), (164, 54, 100)]
for yb, hb, hh in etagen:
    cx = 180; top = yb - hh
    # unterer Rand mit Bögen (Zweigspitzen)
    n = max(5, int(hb / 22))
    pts = [f"M{cx} {top}", f"C{cx+hb*0.25} {top+hh*0.35} {cx+hb*0.75} {yb-hh*0.25} {cx+hb} {yb}"]
    for i in range(n):
        x1 = cx + hb - (i + 1) * 2 * hb / n
        xm = cx + hb - (i + 0.5) * 2 * hb / n
        pts.append(f"Q{xm:.1f} {yb + 12 - (6 if i % 2 else 0):.1f} {x1:.1f} {yb:.1f}")
    pts.append(f"C{cx-hb*0.75} {yb-hh*0.25} {cx-hb*0.25} {top+hh*0.35} {cx} {top}Z")
    d = " ".join(pts)
    teile.append(f'<path d="{d}" fill="url(#wbT)"/><path d="{d}" fill="url(#wbS)" opacity=".8"/>')
    # Nadel-Striche
    for _ in range(int(hb / 4)):
        x = cx + random.uniform(-hb * .85, hb * .85); y = yb - random.uniform(4, hh * 0.55)
        if abs(x - cx) > (y - top) / hh * hb * 0.95: continue
        teile.append(f'<path d="M{x:.1f} {y:.1f}l{random.uniform(-7,7):.1f} {random.uniform(5,10):.1f}" stroke="#2f8a63" stroke-width="1.4" stroke-linecap="round" opacity=".55"/>')
# Lichterkette: Girlanden über die Etagen
lichter = []
for k, (yb, hb, hh) in enumerate(etagen):
    y0 = yb - hh * 0.32; x0, x1 = 180 - hb * 0.62, 180 + hb * 0.62
    teile.append(f'<path d="M{x0:.1f} {y0-14:.1f} Q180 {y0+26:.1f} {x1:.1f} {y0-6:.1f}" fill="none" stroke="#e7c86a" stroke-width="1.6" opacity=".75"/>')
    for i in range(1, 8):
        t = i / 8
        x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * 180 + t * t * x1
        y = (1 - t) ** 2 * (y0 - 14) + 2 * (1 - t) * t * (y0 + 26) + t * t * (y0 - 6)
        lichter.append((x, y))
for i, (x, y) in enumerate(lichter):
    teile.append(f'<g class="wb-l" style="--d:{(i*0.37)%2.6:.2f}s"><circle cx="{x:.1f}" cy="{y:.1f}" r="11" fill="url(#wbL)"/><circle cx="{x:.1f}" cy="{y:.1f}" r="2.6" fill="#fff6d8"/></g>')
# Kugeln
kugeln = [(120, 430, 'R', 11), (238, 420, 'C', 12), (178, 400, 'G', 9), (92, 445, 'G', 8), (272, 444, 'R', 9),
          (140, 350, 'C', 10), (222, 344, 'R', 10), (182, 324, 'G', 8), (156, 272, 'R', 9), (210, 268, 'C', 9),
          (180, 200, 'C', 8), (162, 140, 'R', 7), (198, 140, 'G', 6), (108, 382, 'R', 8), (258, 372, 'G', 7)]
for x, y, f, r in kugeln:
    teile.append(f'<line x1="{x}" y1="{y-r-7}" x2="{x}" y2="{y-r}" stroke="#d9c38a" stroke-width="1"/><circle cx="{x}" cy="{y}" r="{r}" fill="url(#wb{f})"/><ellipse cx="{x-r*.35:.1f}" cy="{y-r*.4:.1f}" rx="{r*.28:.1f}" ry="{r*.18:.1f}" fill="#fff" opacity=".55"/>')
# Stern
sx, sy, R, r = 180, 58, 26, 11
pts = " ".join(f"{sx + (R if i%2==0 else r)*math.sin(i*math.pi/5):.1f},{sy - (R if i%2==0 else r)*math.cos(i*math.pi/5):.1f}" for i in range(10))
teile.append(f'<circle class="wb-glanz" cx="{sx}" cy="{sy}" r="48" fill="url(#wbStern)"/><polygon points="{pts}" fill="url(#wbG)" stroke="#fff1c2" stroke-width="1.2"/>')
# Geschenke
def geschenk(x, y, w, h, farbe, band, dunkel):
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="3" fill="{farbe}"/><rect x="{x}" y="{y}" width="{w}" height="{h*0.22:.1f}" rx="3" fill="{dunkel}" opacity=".35"/>'
            f'<rect x="{x+w/2-4:.1f}" y="{y}" width="8" height="{h}" fill="{band}"/><rect x="{x}" y="{y+h*0.22-4:.1f}" width="{w}" height="7" fill="{band}" opacity=".9"/>'
            f'<path d="M{x+w/2:.1f} {y} c-14 -16 -26 -4 -14 2 M{x+w/2:.1f} {y} c14 -16 26 -4 14 2" fill="none" stroke="{band}" stroke-width="5" stroke-linecap="round"/>')
teile.append(geschenk(62, 462, 74, 54, '#c41e2a', '#f4d27a', '#000'))
teile.append(geschenk(140, 478, 58, 38, '#22C3E6', '#ffffff', '#000'))
teile.append(geschenk(204, 456, 82, 60, '#e0b44c', '#13294B', '#000'))
teile.append(geschenk(290, 486, 44, 30, '#f4f6fa', '#c41e2a', '#000'))
teile.append('</svg>')
import sys
open(sys.argv[1], "w").write("".join(teile))
