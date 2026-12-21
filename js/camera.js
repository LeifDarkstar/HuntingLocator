/* ══════════════════════════════════════════
   camera.js — getUserMedia + Pinch-Zoom (Mark-Screen)
   ══════════════════════════════════════════ */

async function getCamStream() {
  if (S.stream) return S.stream;
  try {
    S.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width:      { ideal: 1280 },
        height:     { ideal: 720 },
      },
      audio: false,
    });
    // Continuous Autofocus anfordern, falls vom Browser unterstützt.
    // iOS Safari (neuere Versionen) und Android Chrome unterstützen das in der
    // Regel. Fällt still zurück, wenn nicht.
    try {
      const track = S.stream.getVideoTracks()[0];
      if (track && typeof track.applyConstraints === 'function') {
        await track.applyConstraints({
          advanced: [
            { focusMode: 'continuous' },
            { exposureMode: 'continuous' },
            { whiteBalanceMode: 'continuous' },
          ],
        });
      }
    } catch (e) { /* Browser unterstützt keine Fokus-Steuerung — egal */ }
    return S.stream;
  } catch (e) {
    toast('Kamera verweigert – Einstellungen → Safari → Kamera → Erlauben', true);
    return null;
  }
}

// Alle Video-Elemente, die den (einen, geteilten) Kamerastrom zeigen koennen
const CAM_VIDEO_IDS = ['vid-mark', 'vid-nav', 'vid-home-nav', 'vid-cal'];

const _nextFrame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

async function attachCam(id) {
  const s = await getCamStream();
  if (!s) return;
  const v = document.getElementById(id);
  if (!v) return;

  // iOS: Haengt derselbe Strom noch an einem ANDEREN Video, rendert Safari das
  // neue Bild gern klein/mittig. Darum immer nur EIN Element mit Strom.
  CAM_VIDEO_IDS.forEach(o => { if (o !== id) detachCam(o); });

  // Strom erst anhaengen, wenn der Screen sichtbar und fertig gelayoutet ist
  // (zwei Frames) — sonst uebernimmt iOS die Groesse aus dem ausgeblendeten
  // Zustand. Vorher abhaengen, damit die Medienebene frisch aufgebaut wird.
  v.srcObject = null;
  await _nextFrame();
  if (!v.offsetWidth) return;   // Screen inzwischen wieder verlassen → Kamera aus lassen
  v.srcObject = s;
  try { await v.play(); }
  catch (e) { setTimeout(() => v.play().catch(() => {}), 200); }
}

function detachCam(id) {
  const v = document.getElementById(id);
  if (v) { v.pause(); v.srcObject = null; }
}

/* ══════════════════════════════════════════
   Kamerabild nach dem Ein-/Ausblenden wieder geraderuecken.

   Problem (Leif, Dez 2026): AR -> Karte -> AR, danach lief das Kamerabild
   nur noch klein und mittig statt bildschirmfuellend. In Desktop-Browsern
   nicht reproduzierbar — iOS Safari verliert beim Wiedereinblenden eines
   Videos mit Live-Kamerastrom gelegentlich das Layout und rendert es in
   seiner natuerlichen Groesse.

   Vorgehen:
   1. Alle Inline-Groessenangaben ENTFERNEN (nicht ueberschreiben — ein
      stehengebliebenes max-width haette sonst weiter gewonnen), dann einen
      Reflow erzwingen. Damit greift wieder `.cam-scr video` aus cam.css.
   2. Ist der Screen sichtbar, den Kamerastrom IMMER neu anhaengen (baut die
      Medienebene komplett neu auf). Frueher nur, wenn die Element-Groesse
      falsch war — aber v23-52 hat gezeigt (Feldtest Dez 2026): das Element
      hat die richtige Groesse, nur iOS MALT das Bild darin klein. Das laesst
      sich nicht messen, also nicht mehr darauf warten.

   `transform` wird bewusst NICHT angefasst — darauf sitzt der Pinch-Zoom.
   ══════════════════════════════════════════ */
function fixCamLayout(id) {
  const v = document.getElementById(id);
  if (!v) return;

  ['width', 'height', 'max-width', 'max-height', 'min-width', 'min-height',
   'object-fit', 'inset', 'left', 'top', 'right', 'bottom', 'margin']
    .forEach(p => v.style.removeProperty(p));
  void v.offsetHeight;                      // Reflow erzwingen

  const p = v.parentElement;
  if (!p || !p.clientWidth || !p.clientHeight) return;   // Screen ausgeblendet → nichts anhaengen
  console.log('[cam] ' + id + ' neu anhaengen (Layout-Reset)');
  attachCam(id);
}

// ── PINCH ZOOM (nur auf Mark-Screen aktiv) ──
function initPinch(videoId) {
  const el = document.getElementById('s-mark');
  let startDist = 0;
  let startZoom = 1;

  el.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      startDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      startZoom = S.pinchZoom;
    }
  }, { passive: true });

  el.addEventListener('touchmove', e => {
    if (e.touches.length === 2) {
      e.preventDefault();
      const d = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      S.pinchZoom = Math.min(5, Math.max(1, startZoom * (d / startDist)));
      const vid = document.getElementById(videoId);
      // Nur das Video skalieren – Overlays bleiben
      vid.style.transform = 'scale(' + S.pinchZoom + ')';
    }
  }, { passive: false });
}

/* ══════════════════════════════════════════
   Automatischer Kontrast für Overlay-Texte über dem Kamerabild.

   Problem: Die GPS-Anzeige ist laut Design schwarz. Über einem hellen
   Himmel ist das perfekt lesbar — über dunklem Wald aber unsichtbar.

   Lösung: Wir messen ~2×/Sekunde die Helligkeit des Kamerabild-Ausschnitts
   GENAU DORT, wo die Anzeige sitzt (oben rechts), und schalten die Schrift
   zwischen Schwarz (heller Grund) und Weiß (dunkler Grund) um.
   Hysterese (125/155) verhindert Flackern an der Schwelle.
   ══════════════════════════════════════════ */
let _acTimer    = null;
let _acCanvas   = null;
let _acIsDark   = null;
let _acSelector = null;

function startAutoContrast(videoId, selector) {
  stopAutoContrast();
  const video = document.getElementById(videoId);
  if (!video) return;
  _acSelector = selector;

  if (!_acCanvas) {
    _acCanvas = document.createElement('canvas');
    _acCanvas.width  = 8;
    _acCanvas.height = 8;
  }
  const ctx = _acCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  _acTimer = setInterval(() => {
    if (!video.videoWidth || video.readyState < 2) return;
    const vw = video.videoWidth, vh = video.videoHeight;

    // Ausschnitt oben rechts — dort sitzt die GPS-Anzeige.
    const sx = Math.floor(vw * 0.62);
    const sw = Math.max(1, Math.floor(vw * 0.38));
    const sh = Math.max(1, Math.floor(vh * 0.14));

    let lum;
    try {
      ctx.drawImage(video, sx, 0, sw, sh, 0, 0, 8, 8);
      const d = ctx.getImageData(0, 0, 8, 8).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) {
        sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      }
      lum = sum / (d.length / 4);
    } catch (e) {
      return;   // z.B. noch kein Frame — einfach nächsten Durchlauf abwarten
    }

    let dark = _acIsDark;
    if      (lum < 125) dark = true;    // dunkler Grund → weiße Schrift
    else if (lum > 155) dark = false;   // heller Grund  → schwarze Schrift
    if (dark === _acIsDark) return;

    _acIsDark = dark;
    document.querySelectorAll(selector).forEach(el => {
      el.classList.toggle('on-dark', !!dark);
    });
  }, 400);
}

function stopAutoContrast() {
  if (_acTimer) { clearInterval(_acTimer); _acTimer = null; }
  // Farbe sauber auf den Ausgangszustand (schwarz) zurücksetzen
  if (_acSelector) {
    document.querySelectorAll(_acSelector).forEach(el => el.classList.remove('on-dark'));
    _acSelector = null;
  }
  _acIsDark = null;
}
