// Kleine Domo-Szenen auf Produktseiten (Lenn 2026-12-11: Domo angelt eine Erdbeere ins Schoko-Fondue).
// Wie domo.js: das MP4 enthält oben das Bild, unten die Transparenz; WebGL setzt beides zusammen.
// Läuft einmal, sobald die Szene sichtbar ist, bleibt dann auf dem letzten Bild stehen. Klick spielt sie erneut ab.
// Ohne WebGL oder bei „Bewegung reduzieren“ bleibt das Standbild.
(function () {
  "use strict";
  var ruhig = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (ruhig) return;
  Array.prototype.forEach.call(document.querySelectorAll(".domo-clip[data-video]"), function (box) {
    var bild = box.querySelector("img"), leinwand = box.querySelector("canvas");
    var gl = null;
    try { gl = leinwand.getContext("webgl", { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true, antialias: false }); } catch (e) { gl = null; }
    if (!gl) return;
    function shader(art, quelle) {
      var s = gl.createShader(art); gl.shaderSource(s, quelle); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    }
    try {
      var prog = gl.createProgram();
      gl.attachShader(prog, shader(gl.VERTEX_SHADER,
        "attribute vec2 p;varying vec2 uv;void main(){uv=vec2((p.x+1.)*.5,(1.-p.y)*.5);gl_Position=vec4(p,0.,1.);}"));
      gl.attachShader(prog, shader(gl.FRAGMENT_SHADER,
        "precision mediump float;uniform sampler2D t;varying vec2 uv;void main(){" +
        "vec3 c=texture2D(t,vec2(uv.x,uv.y*.5)).rgb;float a=texture2D(t,vec2(uv.x,.5+uv.y*.5)).r;" +
        "a=clamp((a-.03)/.94,0.,1.);gl_FragColor=vec4(c*a,a);}"));
      gl.linkProgram(prog); gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      var loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function (k) { gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); });
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.clearColor(0, 0, 0, 0);
    } catch (e) { console.warn("Domo-Szene:", e.message); return; }

    var v = document.createElement("video");
    v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = "auto";
    v.setAttribute("muted", ""); v.setAttribute("playsinline", ""); v.setAttribute("aria-hidden", "true");
    v.src = box.getAttribute("data-video");
    var laeuft = false, gezeigt = false;
    function malen() {
      if (v.readyState >= 2) {
        if (leinwand.width !== v.videoWidth) { leinwand.width = v.videoWidth; leinwand.height = v.videoHeight / 2; gl.viewport(0, 0, leinwand.width, leinwand.height); }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, v);
        gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (!gezeigt) { gezeigt = true; leinwand.hidden = false; bild.style.visibility = "hidden"; }
      }
      if (laeuft) requestAnimationFrame(malen);
    }
    function abspielen() {
      try { v.currentTime = 0; } catch (e) {}
      var p = v.play();
      laeuft = true; requestAnimationFrame(malen);
      if (p && p.catch) p.catch(function () { laeuft = false; });
    }
    v.addEventListener("ended", function () { laeuft = false; malen(); });
    box.addEventListener("click", function () { if (!laeuft) abspielen(); });
    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (eintraege) {
        if (eintraege.some(function (x) { return x.isIntersecting; })) { io.disconnect(); setTimeout(abspielen, 400); }
      }, { threshold: 0.6 });
      io.observe(box);
    } else abspielen();
  });
})();
