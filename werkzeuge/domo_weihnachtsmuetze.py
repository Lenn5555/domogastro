# Färbt Domos Kochmütze weihnachtsrot (Lenn 2026-12-12: Startseite weihnachtlich). Braucht numpy, scipy, opencv-python-headless.
# Aufruf: python3 werkzeuge/domo_weihnachtsmuetze.py clip seite/bilder/domo-ruhe.mp4 seite/bilder/domo-ruhe-weihnacht.mp4  (Standbild: bild ein.png aus.png)
import sys, subprocess, numpy as np, cv2
from scipy import ndimage as nd

class Zustand:
    flaeche = None  # Mützenfläche im letzten Bild (gegen Ausreißer, z. B. Hemd hängt dran)

def maske(rgb, alpha, z=None):
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    s, v = hsv[..., 1] / 255.0, hsv[..., 2] / 255.0
    innen = alpha > 0.5
    weiss = (s < 0.24) & (v > 0.30) & innen
    weiss = nd.binary_closing(weiss, structure=np.ones((7, 7)))
    ys = np.where(innen)[0]
    if not len(ys): return None
    oben, H = ys.min(), rgb.shape[0]
    hut = None
    for k in (13, 21, 29, 37):
        kern = nd.binary_opening(weiss, structure=np.ones((k, k)))  # dünne Brücken (Hemd) trennen
        lab, n = nd.label(kern, structure=np.ones((3, 3)))
        h = np.zeros_like(weiss)
        for i, sl in enumerate(nd.find_objects(lab)):
            if sl is not None and sl[0].start <= oben + 0.04 * H and (lab[sl] == i + 1).sum() > 0.002 * weiss.size:
                h |= lab == i + 1
        if not h.any(): break
        hut = h
        if z is None or z.flaeche is None or h.sum() < 1.35 * z.flaeche: break
    if hut is None: return None
    hell = (s < 0.45) & (v > 0.15) & innen  # weiß + schattige Unterseiten (leicht rosa/grau)
    offen = nd.binary_opening(hell, structure=np.ones((15, 15)))  # schmale Brücken ins Gesicht/Hemd kappen
    weit = nd.binary_propagation(hut & offen, structure=np.ones((3, 3)), mask=offen)
    weit = (nd.binary_dilation(weit, structure=np.ones((3, 3)), iterations=4) & hell) | hut
    # Notbremse: wird die Fläche sprunghaft größer, hängt das Hemd dran -> nur der Kern
    if z is not None and z.flaeche and weit.sum() > 1.35 * z.flaeche:
        weit = nd.binary_dilation(hut, structure=np.ones((3, 3)), iterations=7) & weiss
    hut = nd.binary_fill_holes(weit)
    if z is not None:
        z.flaeche = hut.sum() if z.flaeche is None else 0.7 * z.flaeche + 0.3 * hut.sum()
    return hut

ROT = np.array([0.80, 0.07, 0.11], np.float32)

def faerben(rgb, alpha, z=None):
    hut = maske(rgb, alpha, z)
    if hut is None: return rgb
    m = cv2.GaussianBlur(hut.astype(np.float32), (0, 0), 1.6)[..., None]
    f = rgb.astype(np.float32) / 255
    lum = f.max(axis=2, keepdims=True)
    neu = np.clip(ROT * (lum / 0.92) ** 1.6 * 1.05 + 0.10 * np.clip(lum - 0.9, 0, 1) * 8, 0, 1)
    out = f * (1 - m) + neu * m
    return (out * 255).round().astype(np.uint8)

def clip(ein, aus):
    w, h2 = map(int, subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", ein]).decode().split(","))
    h = h2 // 2
    r = subprocess.Popen(["ffmpeg", "-v", "error", "-i", ein, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    wr = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h2}", "-r", "24", "-i", "-",
                           "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-crf", "21", "-preset", "slow", "-movflags", "+faststart", "-an", aus], stdin=subprocess.PIPE)
    z = Zustand()
    while True:
        buf = r.stdout.read(w * h2 * 3)
        if len(buf) < w * h2 * 3: break
        fr = np.frombuffer(buf, np.uint8).reshape(h2, w, 3).copy()
        fr[:h] = faerben(fr[:h], fr[h:, :, 0].astype(np.float32) / 255, z)
        wr.stdin.write(fr.tobytes())
    wr.stdin.close(); wr.wait(); r.wait()

if __name__ == "__main__":
    if sys.argv[1] == "bild":
        im = cv2.imread(sys.argv[2], cv2.IMREAD_UNCHANGED)
        rgb = cv2.cvtColor(im[..., :3], cv2.COLOR_BGR2RGB); a = im[..., 3].astype(np.float32) / 255
        out = faerben(rgb, a)
        cv2.imwrite(sys.argv[3], np.dstack([cv2.cvtColor(out, cv2.COLOR_RGB2BGR), im[..., 3]]))
    else:
        clip(sys.argv[2], sys.argv[3])
