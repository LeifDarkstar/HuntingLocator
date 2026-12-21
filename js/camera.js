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
  console.log('[cam] ' + id + ' durch neues Element ersetzen + Strom anhaengen');
  _camFixCount++;
  _replaceVideoEl(id);
  attachCam(id);
}

// v23-55: Nur den Strom neu anhaengen hat nicht gereicht (Doppeltipp half
// nicht) — die kaputte Medienebene haengt am ELEMENT. Darum ein komplett
// neues <video> mit denselben Attributen an dieselbe Stelle setzen.
function _replaceVideoEl(id) {
  const old = document.getElementById(id);
  if (!old || !old.parentNode) return;
  old.pause();
  old.srcObject = null;
  const fresh = old.cloneNode(false);      // id, class, autoplay, playsinline, style …
  fresh.muted = true;                      // iOS-Autoplay braucht die Eigenschaft
  old.parentNode.replaceChild(fresh, old);
  _bindCamResize(fresh, id);
}

/* ── Kleinbild-Bug, Runde 3 (v23-54) ──
   v23-53 (immer neu anhaengen beim Oeffnen/Karte-zurueck) hat im Feldtest
   NICHT gereicht. Darum jetzt:
   1. Diagnose im Debug-Fenster (siehe camDebugLine) — zeigt, ob das
      Video-ELEMENT klein ist oder nur das BILD darin.
   2. Neu anhaengen auch dann, wenn sich die Fenstergroesse aendert (Safari-
      Leiste ein/aus, Drehen) oder der Kamerastrom seine Aufloesung wechselt.
   3. Doppeltipp aufs Kamerabild = Kamera von Hand neu aufbauen. Hilft das,
      wissen wir sicher, dass Neu-Anhaengen das Problem loest. */
let _camFixCount = 0;
let _camLastFixAt = 0;

function _visibleCamId() {
  return CAM_VIDEO_IDS.find(id => {
    const v = document.getElementById(id);
    return v && v.srcObject && v.offsetWidth;
  }) || null;
}

// gedrosselt: hoechstens alle 1,5 s, sonst Endlosschleife ueber das resize-Event
function _camAutoFix(reason) {
  const id = _visibleCamId();
  if (!id) return;
  const now = Date.now();
  if (now - _camLastFixAt < 1500) return;
  _camLastFixAt = now;
  console.log('[cam] Auto-Neuaufbau (' + reason + ')');
  fixCamLayout(id);
}

let _camResizeT = null;
function _camOnViewportChange() {
  clearTimeout(_camResizeT);
  _camResizeT = setTimeout(() => _camAutoFix('Fenstergroesse'), 300);
}
window.addEventListener('resize', _camOnViewportChange);
window.addEventListener('orientationchange', _camOnViewportChange);
if (window.visualViewport) window.visualViewport.addEventListener('resize', _camOnViewportChange);

// Aufloesungswechsel des Stroms: nur reagieren, wenn sich eine schon bekannte
// Groesse AENDERT (nicht beim ersten Bild nach dem Anhaengen)
const _camLastDims = {};
function _bindCamResize(v, id) {
  v.addEventListener('resize', () => {
    const dims = v.videoWidth + 'x' + v.videoHeight;
    const prev = _camLastDims[id];
    _camLastDims[id] = dims;
    if (prev && prev !== dims && v.videoWidth) _camAutoFix('Strom ' + prev + '→' + dims);
  });
}
document.addEventListener('DOMContentLoaded', () => {
  CAM_VIDEO_IDS.forEach(id => {
    const v = document.getElementById(id);
    if (v) _bindCamResize(v, id);
  });
});

// Doppeltipp aufs Kamerabild (nicht auf Pins/Knoepfe — die liegen darueber)
let _camLastTap = 0;
document.addEventListener('touchend', e => {
  if (!e.target || e.target.tagName !== 'VIDEO') return;
  const now = Date.now();
  if (now - _camLastTap < 350) {
    _camLastFixAt = 0;
    _camAutoFix('Doppeltipp');
    if (typeof toast === 'function') toast('Kamera neu aufgebaut');
    _camLastTap = 0;
  } else {
    _camLastTap = now;
  }
}, { passive: true });

// Eine Zeile fuers Debug-Fenster
function camDebugLine() {
  const id = _visibleCamId();
  if (!id) return 'cam: aus';
  const v = document.getElementById(id);
  const r = v.getBoundingClientRect();
  return 'cam ' + id.replace('vid-', '') +
    ' box=' + v.offsetWidth + 'x' + v.offsetHeight +
    ' rect=' + Math.round(r.width) + 'x' + Math.round(r.height) + '@' + Math.round(r.left) + ',' + Math.round(r.top) +
    ' strom=' + v.videoWidth + 'x' + v.videoHeight +
    ' fenster=' + innerWidth + 'x' + innerHeight +
    ' neu=' + _camFixCount;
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
// v23-55: VORERST AUS. Verdacht: das regelmaessige drawImage() aus dem
// Kamera-Video bringt iOS dazu, das Bild nur noch in Originalpixeln (klein,
// mittig) zu malen — Diagnose v23-54: Element 428x781 korrekt, Strom
// 720x1280, gemalt ~240x427 = 720/3 Geraete-Pixel. Der Bug tauchte auf,
// nachdem Auto-Kontrast in v23-47 auf alle Kamera-Screens kam.
// Solange aus: GPS-Schrift fest weiss mit Schatten (.on-dark).
const AUTO_CONTRAST_ENABLED = false;

let _acTimer    = null;
let _acCanvas   = null;
let _acIsDark   = null;
let _acSelector = null;

function startAutoContrast(videoId, selector) {
  stopAutoContrast();
  _acSelector = selector;
  if (!AUTO_CONTRAST_ENABLED) {
    document.querySelectorAll(selector).forEach(el => el.classList.add('on-dark'));
    return;
  }
  if (!document.getElementById(videoId)) return;

  if (!_acCanvas) {
    _acCanvas = document.createElement('canvas');
    _acCanvas.width  = 8;
    _acCanvas.height = 8;
  }
  const ctx = _acCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  _acTimer = setInterval(() => {
    // jedes Mal frisch holen — das Element kann beim Neuaufbau ersetzt werden
    const video = document.getElementById(videoId);
    if (!video || !video.videoWidth || video.readyState < 2) return;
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
