/* ══════════════════════════════════════════
   mark.js — Anschuss markieren (2-Schritt-Prozess)
   Schritt 1: Ziel einrahmen → snapAim (GPS/Kompass/Tilt einfrieren)
   Schritt 2: Entfernung + Schießposition → doMark (Ziel berechnen + speichern)
   ══════════════════════════════════════════ */

// Aktuell ausgewählte Schießposition – wird im UI per Segment-Buttons gesetzt.
// Default = letzte Auswahl, initial 'pirsch'.
let _shotPosition = 'pirsch';   // 'pirsch' | 'bodensitz' | 'hochsitz'

function setShotPosition(pos) {
  if (!['pirsch', 'bodensitz', 'hochsitz'].includes(pos)) return;
  _shotPosition = pos;
  // UI: aktiven Button markieren
  ['pirsch', 'bodensitz', 'hochsitz'].forEach(p => {
    const btn = document.getElementById('posBtn-' + p);
    if (btn) btn.classList.toggle('active', p === pos);
  });
}

/* ══════════════════════════════════════════
   Turm-Entfernung (Rifleman's Rule)
   Der Laser misst die schraege Linie zum Stueck (Hypotenuse). Die
   Schwerkraft zieht das Geschoss aber nur auf der WAAGERECHTEN Strecke
   nach unten — und genau die wird am Ballistikturm eingestellt:

       einstellen = gelasert x cos(Winkel)

   Bergauf und bergab gilt dasselbe: beide Male ist der einzustellende
   Wert kuerzer. Darum rechnen wir mit |tilt|.
   ══════════════════════════════════════════ */

const TURRET_STEPS = [1, 10, 25, 50];   // Markierungs-Abstand am Turm (1 = genau)
let _turretStep = loadValue('turretStep', 25);
if (!TURRET_STEPS.includes(_turretStep)) _turretStep = 25;

function setTurretStep(step) {
  if (!TURRET_STEPS.includes(step)) return;
  _turretStep = step;
  saveValue('turretStep', step);
  TURRET_STEPS.forEach(s => {
    const b = document.getElementById('turStep-' + s);
    if (b) b.classList.toggle('active', s === step);
  });
  updateTurret();
}

function showTurretInfo() {
  toast('Hat dein Entfernungsmesser schon einen Winkelmodus (EHR/ABC), zeigt er die korrigierte Entfernung bereits an — dann nicht noch einmal umrechnen.');
}

function updateTurret() {
  const box = document.getElementById('markTurret');
  if (!box) return;
  const elV = document.getElementById('turVal');
  const elS = document.getElementById('turSub');
  const elN = document.getElementById('turNext');

  const inp  = document.getElementById('distInp');
  const dist = inp ? parseFloat(inp.value) : NaN;

  if (!dist || dist <= 0) {
    box.classList.remove('live');
    if (elV) elV.textContent = '—';
    if (elS) elS.textContent = 'Laser distance first';
    if (elN) elN.textContent = '';
    return;
  }

  const ang  = Math.abs((S.snap && typeof S.snap.tilt === 'number') ? S.snap.tilt : 0);
  const hor  = dist * Math.cos(ang * Math.PI / 180);
  const diff = dist - hor;

  // Unter ~3 Grad liegt der Unterschied unter 0,15 % — nicht hervorheben.
  const relevant = ang >= 3 && diff >= 1;
  box.classList.toggle('live', relevant);

  if (elV) elV.textContent = Math.round(hor) + ' m';

  if (elS) {
    if (relevant) {
      const dir = (S.snap.tilt > 0 ? '▲' : '▼');   // bergauf / bergab
      elS.textContent = dir + ' ' + ang + '° · −' + Math.round(diff) + ' m vs. lasered';
    } else {
      elS.textContent = 'Flat shot — use the lasered distance';
    }
  }

  if (elN) {
    elN.textContent = (relevant && _turretStep > 1)
      ? 'next mark ' + (Math.round(hor / _turretStep) * _turretStep) + ' m'
      : '';
  }

  // Einmaliger Hinweis: Entfernungsmesser mit Winkelmodus nicht doppelt rechnen.
  if (relevant && !loadValue('turretHintSeen', false)) {
    saveValue('turretHintSeen', true);
    showTurretInfo();
  }
}

function snapAim() {
  if (!S.lat || !S.lon) { toast('Warte auf GPS…', true); return; }

  // Snap-Gate: GPS UND Kompass müssen passen.
  const gpsStatus     = (typeof getGpsStatus     === 'function') ? getGpsStatus()     : 'ready';
  const compassStatus = (typeof getCompassStatus === 'function') ? getCompassStatus() : 'ready';

  if (gpsStatus === 'bad') {
    toast('GPS zu schlecht für einen sauberen Snap. Standort wechseln.', true);
    return;
  }
  if (compassStatus === 'bad') {
    toast('Kompass unkalibriert — Telefon einmal in einer 8 schwenken, dann erneut.', true);
    return;
  }
  if (compassStatus === 'wait') {
    toast('Kompass mäßig — kurz in einer 8 schwenken, dann nochmal snappen.', true);
    return;
  }
  if (gpsStatus === 'wait') {
    toast('GPS sammelt sich noch — kurz warten, dann erneut snappen.', true);
    return;
  }

  // Beste Einzelmessung im Buffer nehmen (nicht den Durchschnitt)
  const best = (typeof getBestRecentGPS === 'function') ? getBestRecentGPS() : null;
  const snapLat = best ? best.lat : S.lat;
  const snapLon = best ? best.lon : S.lon;
  const snapAlt = best ? best.alt : S.alt;
  const snapAcc = best ? best.acc : S.acc;

  // Robuster Snap-Heading: zirkulärer Mittelwert der letzten N Samples.
  // Glättet einzelne Glitch-Frames raus (Magnetometer wirft selten mal einen
  // Ausreißer, der bei "nimm den letzten Wert" voll durchschlägt).
  const rawSnapHeading = circularMeanHeading(S.headingBuf, S.heading);
  // Kompass-Versatz anwenden (Geräte-spezifische Kalibrierung)
  const snapHeading = applyCompassOffset(rawSnapHeading);

  S.snap = {
    tilt:           S.tilt,
    heading:        snapHeading,        // mit Offset korrigiert
    headingRaw:     rawSnapHeading,     // ohne Offset (für Doku/Debug)
    headingAcc:     S.headingAcc,
    compassOffset:  getCompassOffset(),
    lat:            snapLat,
    lon:            snapLon,
    alt:            snapAlt,
    acc:            snapAcc,
  };

  // Eingefrorene Snap-Werte in Schritt 2 anzeigen (Tilt / Direction / GPS)
  const elT = document.getElementById('snapTilt');
  const elD = document.getElementById('snapHead');
  const elG = document.getElementById('snapAcc');
  if (elT) elT.textContent = (S.snap.tilt > 0 ? '+' : '') + S.snap.tilt;
  if (elD) elD.textContent = Math.round(S.snap.heading) + '\u00b0';
  if (elG) elG.textContent = (S.snap.acc != null ? Math.round(S.snap.acc) : '\u2014') + ' m';
  const di = document.getElementById('distInp');
  if (di) di.value = '';

  // Segment-Buttons auf zuletzt benutzten Wert setzen
  setShotPosition(_shotPosition);
  // Turm-Anzeige zuruecksetzen (rendert auch die Schritt-Knoepfe)
  setTurretStep(_turretStep);

  // Foto-Flash
  const fl = document.createElement('div');
  fl.className = 'flash';
  document.body.appendChild(fl);
  setTimeout(() => fl.remove(), 350);

  showMarkStep(2);
}

function redoAim() {
  showMarkStep(1);
}

function doMark() {
  if (!S.snap) { toast('Zuerst Ziel einrahmen!', true); return; }

  const dist = parseFloat(document.getElementById('distInp').value);
  if (!dist || dist <= 0) { toast('Entfernung vom Laser eingeben!', true); return; }

  // Verwende die GESNAPTE Position (nicht die aktuelle gedriftete)
  const tR = (S.snap.tilt    * Math.PI) / 180;
  const hR = (S.snap.heading * Math.PI) / 180;
  const hD = dist * Math.cos(tR);        // horizontale Distanz
  const vD = dist * Math.sin(tR);        // vertikale Distanz (Höhendiff)
  const R  = 6371000;
  const dLat = (hD * Math.cos(hR)) / R;
  const dLon = (hD * Math.sin(hR)) / (R * Math.cos(S.snap.lat * Math.PI / 180));

  const tgtLat = S.snap.lat + dLat * 180 / Math.PI;
  const tgtLon = S.snap.lon + dLon * 180 / Math.PI;
  const tgtAlt = (S.snap.alt != null ? S.snap.alt : 0) + vD;

  // Anschuss als Singleton speichern (ersetzt vorherigen)
  setSingletonTarget('anschuss', {
    label: 'Anschuss',
    lat:   tgtLat,
    lon:   tgtLon,
    alt:   tgtAlt,
    meta: {
      snapDist:        dist,
      turretDist:      Math.round(hD),       // waagerechte Entfernung = Turm-Einstellung
      snapHeading:     S.snap.heading,
      snapHeadingRaw:  S.snap.headingRaw,    // ohne Kompass-Offset
      snapHeadingAcc:  S.snap.headingAcc,    // Kompass-Genauigkeit beim Snap, in Grad (iOS)
      compassOffset:   S.snap.compassOffset, // welche Offset-Korrektur galt
      snapTilt:        S.snap.tilt,
      shooterLat:      S.snap.lat,
      shooterLon:      S.snap.lon,
      shooterAlt:      S.snap.alt,
      shooterAcc:      S.snap.acc,           // GPS-Genauigkeit beim Snap, in Metern
      position:        _shotPosition,        // 'pirsch' | 'bodensitz' | 'hochsitz'
    },
  });

  // Visuelles Feedback
  const fl = document.createElement('div');
  fl.className = 'flash';
  document.body.appendChild(fl);
  setTimeout(() => fl.remove(), 350);

  const mb = document.getElementById('markedBadge');
  if (mb) mb.style.display = 'block';

  const mb2 = document.getElementById('markBadgeMain');
  if (mb2) mb2.textContent = '\u2713 Anschuss gespeichert';

  toast('\u2713 Anschuss gespeichert!');
  setTimeout(() => goHome(), 700);
}
