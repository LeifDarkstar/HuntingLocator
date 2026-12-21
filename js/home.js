/* ══════════════════════════════════════════
   home.js — Home-Rubrik (Standort speichern + Nav)
   Nutzt neue Helfer aus state.js (TARGETS-Store).
   ══════════════════════════════════════════ */

let _homeTarget = null;   // aktuell ausgewähltes Ziel beim Home-Nav

// Zustand des home-Screens: null = Landing (empty/saved je nach Daten),
// 'choose' = Auswahl (Deer stand / Car) offen.
let _homeMarkMode = null;

// home-Screen in den richtigen Zustand versetzen + gespeicherte Zeilen füllen.
function renderHome() {
  const scr = document.getElementById('s-home');
  if (!scr) return;
  const hasHoch = !!getFirstByType('hochsitz');
  const hasAuto = !!getFirstByType('auto');

  let st;
  if (_homeMarkMode === 'choose') st = 'choose';
  else if (hasHoch || hasAuto)    st = 'saved';
  else                            st = 'empty';
  scr.setAttribute('data-st', st);

  const eH = document.getElementById('entryHochsitz');
  const eA = document.getElementById('entryAuto');
  const dv = document.getElementById('homeDivider');
  if (eH) eH.style.display = hasHoch ? 'block' : 'none';
  if (eA) eA.style.display = hasAuto ? 'block' : 'none';
  if (dv) dv.style.display = (hasHoch && hasAuto) ? 'block' : 'none';

  // Kompass-Versatz: nur zeigen, wenn schon kalibriert wurde.
  const info   = (typeof getCompassOffsetInfo === 'function') ? getCompassOffsetInfo() : null;
  const hasCal = !!(info && typeof info.degrees === 'number');
  scr.querySelectorAll('.home-cal').forEach(el => {
    el.style.display = hasCal ? 'block' : 'none';
  });
  scr.querySelectorAll('.home-cal-btn').forEach(el => {
    el.classList.toggle('has-body', hasCal);
  });
  if (hasCal) {
    // Deutsches Dezimalkomma wie im Design ("54,2\u00b0")
    const txt = info.degrees.toFixed(1).replace('.', ',') + '\u00b0';
    scr.querySelectorAll('.home-cal-val').forEach(el => { el.textContent = txt; });
  }

  updateSavedDistances();
}

function openMarkChooser() {
  if (!S.lat || !S.lon) { toast('Warte auf GPS…', true); return; }
  _homeMarkMode = 'choose';
  renderHome();
}

function closeMarkChooser() {
  _homeMarkMode = null;
  renderHome();
}

// Aus der Auswahl heraus den aktuellen Standort speichern → zurück zur Liste.
function markLocation(type) {
  if (!S.lat || !S.lon) { toast('Warte auf GPS…', true); return; }
  saveStandort(type);
  _homeMarkMode = null;
  renderHome();
}

function markStandort() {
  if (!S.lat || !S.lon) { toast('Warte auf GPS…', true); return; }
  const picker = document.getElementById('s-type-picker');
  picker.style.display = 'flex';
}

function closeTypePicker() {
  document.getElementById('s-type-picker').style.display = 'none';
}

function saveStandort(type) {
  const label = type === 'hochsitz' ? 'Hochsitz' : 'Auto';
  setSingletonTarget(type, {
    label: label,
    lat:   S.lat,
    lon:   S.lon,
    alt:   S.alt != null ? S.alt : 0,
    meta: {
      shooterAcc: S.acc,   // GPS-Genauigkeit beim Speichern, für den Suchradius-Kreis
    },
  });

  updateHomeMapPlayer();
  updateNavButton();
  toast('\u2713 ' + label + ' gespeichert!');
}

function deleteStandort(type) {
  deleteTargetsByType(type);
  updateNavButton();
  renderHome();
}

function refreshHomeMenu() {
  // Sync saved-items mit dem aktuellen TARGETS-Stand
  const hochEl = document.getElementById('savedHochsitz');
  const autoEl = document.getElementById('savedAuto');
  const navBtn = document.getElementById('cardHomeNav');
  const hasHoch = !!getFirstByType('hochsitz');
  const hasAuto = !!getFirstByType('auto');
  if (hochEl) hochEl.style.display = hasHoch ? 'flex' : 'none';
  if (autoEl) autoEl.style.display = hasAuto ? 'flex' : 'none';
  if (navBtn) navBtn.style.opacity = (hasHoch || hasAuto) ? '1' : '0.4';
}

function updateSavedDistances() {
  if (!S.lat) return;
  ['hochsitz', 'auto'].forEach(type => {
    const t  = getFirstByType(type);
    const el = document.getElementById('dist' + (type === 'hochsitz' ? 'Hochsitz' : 'Auto'));
    if (t && el) {
      const d = haversine(S.lat, S.lon, t.lat, t.lon);
      el.textContent = d < 1000 ? Math.round(d) + ' m' : (d / 1000).toFixed(2) + ' km';
    }
  });
}

async function goHomeNav() {
  if (!getFirstByType('hochsitz') && !getFirstByType('auto')) {
    toast('Erst Standort markieren!', true);
    return;
  }
  await requestOri();

  // Alle anderen Screens sauber ausblenden (defensiv gegen Überlagerungen)
  ['s-main', 's-home', 's-mark', 's-nav', 's-mark-menu'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.remove('on');
  });
  detachCam('vid-mark');
  detachCam('vid-nav');
  if (typeof stopAutoContrast === 'function') stopAutoContrast();
  stopAlarm();
  if (typeof stopARLoop === 'function') stopARLoop();

  const nav = document.getElementById('s-home-nav');
  nav.classList.add('on');
  await attachCam('vid-home-nav');
  if (typeof startAutoContrast === 'function') startAutoContrast('vid-home-nav', '#s-home-nav .hm-gps');

  _homeTarget = null;
  document.getElementById('homeNavStats').style.display = 'none';
  document.getElementById('homeNavTitle').textContent = 'pick a target';
  startHomeARLoop();
}

function goHomeBack() {
  const nav = document.getElementById('s-home-nav');
  nav.classList.remove('on');
  detachCam('vid-home-nav');
  if (typeof stopAutoContrast === 'function') stopAutoContrast();
  stopHomeAlarm();
  stopHomeARLoop();

  _homeMapActive = false;
  const mapDiv = document.getElementById('home-map');
  if (mapDiv) mapDiv.style.display = 'none';
  const vid = document.getElementById('vid-home-nav');
  if (vid) vid.style.opacity = '1';
  if (typeof fixCamLayout === 'function') fixCamLayout('vid-home-nav');
  const btn = document.getElementById('btnToggleMap');
  if (btn) btn.classList.remove('active');

  // Zurück zur Ziel-Liste (nicht ins Hauptmenü) → der Nutzer kann direkt ein
  // anderes Ziel wählen. Wenn keine Ziele mehr existieren, ins Hauptmenü.
  S.headingReady = false;
  _homeTarget = null;
  updateNavButton();
  if (navTargetTotal() > 0) {
    document.getElementById('s-target-list').classList.add('on');
    renderTargetList();
  } else {
    document.getElementById('s-main').classList.add('on');
  }
}

// ── Ziel-Übersichtsliste (zentrales Zielsuchmenü) ──
function targetDistText(t) {
  if (!S.lat || t.lat == null) return '—';
  const d = haversine(S.lat, S.lon, t.lat, t.lon);
  return d < 1000 ? Math.round(d) + ' m' : (d / 1000).toFixed(2) + ' km';
}

// Nur die Distanz-Texte aktualisieren (kein Rebuild → keine verlorenen Taps).
function updateTargetListDistances() {
  document.querySelectorAll('#targetListBody .tl-dist[data-dist-type]').forEach(el => {
    const t = getFirstByType(el.getAttribute('data-dist-type'));
    if (t) el.textContent = targetDistText(t);
  });
  document.querySelectorAll('#targetListBody .tl-dist[data-dist-pack]').forEach(el => {
    const t = (typeof wpTargetByUid === 'function') ? wpTargetByUid(el.getAttribute('data-dist-pack')) : null;
    if (t) el.textContent = targetDistText(t);
  });
}

function renderTargetList() {
  const body  = document.getElementById('targetListBody');
  const empty = document.getElementById('targetListEmpty');
  if (!body) return;

  const defs = [
    { type: 'anschuss', icon: 'assets/icons/anschuss.png', label: 'Shot site' },
    { type: 'hochsitz', icon: 'assets/icons/hochsitz.png', label: 'High seat' },
    { type: 'auto',     icon: 'assets/icons/auto.png',     label: 'Car' },
  ];

  body.innerHTML = '';
  let count = 0;
  defs.forEach(({ type, icon, label }) => {
    const t = getFirstByType(type);
    if (!t) return;
    count++;

    // Ganze Zeile = hinführen, X = löschen (wie im home-Screen).
    const item = document.createElement('div');
    item.className = 'tl-row';
    item.innerHTML =
      '<img class="tl-pin" src="' + icon + '" alt="">' +
      '<div class="tl-name">' + label + '</div>' +
      '<div class="tl-dist" data-dist-type="' + type + '">' + targetDistText(t) + '</div>' +
      '<button class="tl-x" type="button" aria-label="Delete">' +
        '<svg viewBox="0 0 18 18" width="14" height="14" fill="none">' +
          '<line x1="1.5" y1="1.5" x2="16.5" y2="16.5" stroke="#192407" stroke-width="2.6" stroke-linecap="round"/>' +
          '<line x1="16.5" y1="1.5" x2="1.5" y2="16.5" stroke="#192407" stroke-width="2.6" stroke-linecap="round"/>' +
        '</svg>' +
      '</button>';
    item.onclick = () => navToTarget(type);
    item.querySelector('.tl-x').onclick = (e) => {
      e.stopPropagation();                 // sonst feuert auch das Hinführen
      deleteTargetFromList(type);
    };
    body.appendChild(item);
  });

  // Ziele der Mitjäger (Wolfpack): ganze Zeile = hinführen, kein Löschen
  // (gehört dem anderen Jäger). Name nur als Text einsetzen, nie als HTML.
  const packTargets = (typeof wpTargetList === 'function') ? wpTargetList() : [];
  packTargets.forEach(pt => {
    count++;
    const item = document.createElement('div');
    item.className = 'tl-row tl-pack';
    item.innerHTML =
      '<img class="tl-pin" src="assets/icons/anschuss.png" alt="">' +
      '<div class="tl-name"></div>' +
      '<div class="tl-dist" data-dist-pack="' + pt.uid + '">' + targetDistText(pt) + '</div>';
    const nm = item.querySelector('.tl-name');
    nm.textContent = 'Shot site · ' + pt.name;
    nm.style.setProperty('--wp-c', pt.color);
    item.onclick = () => {
      wpSetNavTarget(pt.uid);
      navToTarget('pack');
    };
    body.appendChild(item);
  });

  if (empty) empty.style.display = count === 0 ? 'block' : 'none';
}

function deleteTargetFromList(type) {
  deleteTargetsByType(type);
  // Home-Submenü-Einträge (Hochsitz/Auto) mit synchronisieren
  if (type === 'hochsitz' || type === 'auto') {
    const el = document.getElementById('saved' + (type === 'hochsitz' ? 'Hochsitz' : 'Auto'));
    if (el) el.style.display = 'none';
  }
  updateNavButton();
  renderTargetList();
  toast('Ziel gelöscht.');
}

function selectHomeTarget(type) {
  _homeTarget = type;
  const labels = { hochsitz: 'high seat', auto: 'car', anschuss: 'shot site' };
  const pt = (type === 'pack') ? getNavTarget('pack') : null;
  document.getElementById('homeNavTitle').textContent =
    pt ? 'shot site · ' + pt.ownerName : (labels[type] || type);
  // Info-Kärtchen (Entfernung/Kurs/Höhe) in der Bildmitte bewusst AUS —
  // die Entfernung steht bereits am Marker, mehr braucht die Navigation nicht.
  document.getElementById('homeNavStats').style.display = 'none';
}
