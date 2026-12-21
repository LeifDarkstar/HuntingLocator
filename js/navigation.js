/* ══════════════════════════════════════════
   navigation.js — Bildschirm-Wechsel zwischen Rubriken
   + zentraler Nav-Button (goGlobalNav)
   + leaveSplash (Splash → Hauptmenü)
   ══════════════════════════════════════════ */

function leaveSplash() {
  const splash = document.getElementById('s-splash');
  // Sofort ausblenden – keine Animation die blockieren könnte
  splash.style.display = 'none';
  splash.classList.remove('on');

  const main = document.getElementById('s-main');
  main.classList.add('on');
  main.style.display = 'flex';

  const btn = document.getElementById('btn-central-nav');
  if (btn) btn.classList.add('visible');
  if (typeof updateNavButton === 'function') updateNavButton();
}

async function goMark() {
  await requestOri();
  document.getElementById('s-home').classList.remove('on');
  document.getElementById('s-mark-menu').classList.remove('on');
  document.getElementById('s-nav').classList.remove('on');
  detachCam('vid-nav');
  if (typeof stopAutoContrast === 'function') stopAutoContrast();
  S.pinchZoom = 1;
  showMarkStep(1);
  document.getElementById('s-mark').classList.add('on');
  await attachCam('vid-mark');
  if (typeof startAutoContrast === 'function') startAutoContrast('vid-mark', '#s-mark .hm-gps');
  initPinch('vid-mark');
}

async function goNav() {
  if (!getActiveAnschuss()) { toast('Zuerst einen Anschuss markieren!', true); return; }
  await requestOri();
  document.getElementById('s-home').classList.remove('on');
  document.getElementById('s-mark').classList.remove('on');
  detachCam('vid-mark');

  // Arrived-State zurücksetzen damit Alarm + Pin + Meldung frisch triggern
  S.wasArrived = false;
  _alarmDismissed = false;
  stopAlarm();
  document.getElementById('arrivedMsg').classList.remove('show');
  const ackBtn = document.getElementById('btn-ack');
  if (ackBtn) ackBtn.style.display = 'none';
  document.getElementById('ar-dot').style.display = 'none';

  document.getElementById('s-nav').classList.add('on');
  await attachCam('vid-nav');
  if (typeof startAutoContrast === 'function') startAutoContrast('vid-nav', '#s-nav .hm-gps');
  renderAR();
  startARLoop();
}

// goHome = zurück ins Hauptmenü (resettet Target-Markierung + stoppt Alarm/Loop)
function goHome() {
  document.getElementById('s-mark').classList.remove('on');
  document.getElementById('s-nav').classList.remove('on');
  document.getElementById('s-mark-menu').classList.remove('on');
  detachCam('vid-mark');
  detachCam('vid-nav');
  if (typeof stopAutoContrast === 'function') stopAutoContrast();

  const vm = document.getElementById('vid-mark');
  if (vm) vm.style.transform = 'scale(1)';
  S.pinchZoom = 1;

  stopAlarm();
  stopARLoop();

  document.getElementById('s-main').classList.add('on');
  updateNavButton();
}

function goMainMenu() {
  // Nur classList – niemals mit style.display auf Screen-Elementen mischen
  ['s-home', 's-mark', 's-nav', 's-mark-menu', 's-home-nav', 's-target-list', 's-track', 's-wolfpack'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.remove('on');
  });

  // Type-Picker ist ein Modal – hier style.display ok
  const picker = document.getElementById('s-type-picker');
  if (picker) picker.style.display = 'none';

  // Kamera-Streams stoppen
  detachCam('vid-mark');
  detachCam('vid-nav');
  if (typeof stopAutoContrast === 'function') stopAutoContrast();
  detachCam('vid-home-nav');
  if (typeof stopAutoContrast === 'function') stopAutoContrast();

  // Alarme + Loops stoppen
  stopAlarm();
  stopHomeAlarm();
  stopARLoop();
  stopHomeARLoop();

  // Karten-State zurücksetzen
  _homeMapActive = false;
  const mapDiv = document.getElementById('home-map');
  if (mapDiv) mapDiv.style.display = 'none';
  const vid = document.getElementById('vid-home-nav');
  if (vid) vid.style.opacity = '1';
  if (typeof fixCamLayout === 'function') fixCamLayout('vid-home-nav');
  const btn = document.getElementById('btnToggleMap');
  if (btn) btn.classList.remove('active');

  document.getElementById('s-main').classList.add('on');
  updateNavButton();
}

function goRubrik(name) {
  document.getElementById('s-main').classList.remove('on');
  if (name === 'home') {
    document.getElementById('s-home').classList.add('on');
    closeMarkChooser();       // Landing-Zustand (empty/saved) + Distanzen füllen
    updateHomeMapPlayer();
  } else if (name === 'mark') {
    document.getElementById('s-mark-menu').classList.add('on');
  } else if (name === 'track') {
    openTrack();
  } else if (name === 'wolfpack') {
    openWolfpack();
  } else {
    document.getElementById('s-main').classList.add('on');
    toast('Coming soon – wird in einer späteren Version verfügbar sein.');
  }
}

function showMarkStep(n) {
  const s1 = document.getElementById('mark-step1');
  const s2 = document.getElementById('mark-step2');
  if (s1) s1.style.display = n === 1 ? 'block' : 'none';
  if (s2) s2.style.display = n === 2 ? 'block' : 'none';
  // Titel bleibt im neuen Design immer "mark" (kein Umschalten mehr).
}

// ── Zentraler Navigations-Button ──────────
function updateNavButton() {
  const btn = document.getElementById('btn-central-nav');
  const cnt = document.getElementById('navBtnCount');
  if (!btn) return;
  const n = navTargetTotal();
  if (n > 0) {
    btn.classList.add('visible', 'has-targets');
    if (cnt) cnt.textContent = n;          // nur die Anzahl (Figma)
  } else {
    btn.classList.add('visible');
    btn.classList.remove('has-targets');
    if (cnt) cnt.textContent = '–';        // nichts markiert → Strich
  }
}

// Zentraler Nav-Button → zeigt jetzt die Ziel-Übersichtsliste (statt direkt
// alle Pins gleichzeitig im AR). Von dort wählt der Nutzer EIN Ziel zum Führen.
function goGlobalNav() {
  if (navTargetTotal() === 0) {
    toast('Noch keine Ziele gespeichert!', true);
    return;
  }
  document.getElementById('s-main').classList.remove('on');
  document.getElementById('s-target-list').classList.add('on');
  if (typeof renderTargetList === 'function') renderTargetList();
}

// Führt zu GENAU EINEM Ziel (type = 'anschuss' | 'hochsitz' | 'auto' | 'pack').
// 'pack' = Ziel eines Mitjägers; welches, steht in wolfpack.js (wpSetNavTarget).
// Der Home-Nav-AR-Loop rendert dann nur dieses eine Ziel → kein Overlay-Chaos.
async function navToTarget(type) {
  if (!getNavTarget(type)) { toast('Ziel nicht gefunden.', true); return; }
  await requestOri();

  // Alle anderen Screens sauber ausblenden + Kamera/Loops stoppen
  ['s-main', 's-home', 's-mark', 's-nav', 's-mark-menu', 's-target-list'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.remove('on');
  });
  detachCam('vid-mark');
  detachCam('vid-nav');
  if (typeof stopAutoContrast === 'function') stopAutoContrast();
  stopAlarm();
  stopARLoop();

  const nav = document.getElementById('s-home-nav');
  nav.classList.add('on');
  await attachCam('vid-home-nav');
  if (typeof startAutoContrast === 'function') startAutoContrast('vid-home-nav', '#s-home-nav .hm-gps');

  // Gewähltes Ziel setzen + frischer Alarm-Zustand
  _homeTarget = type;
  _homeAlarmDismissed = false;
  if (typeof selectHomeTarget === 'function') selectHomeTarget(type);

  // Karten-Modus zurück auf AR
  _homeMapActive = false;
  S.headingReady = true;
  const mapDiv2 = document.getElementById('home-map');
  if (mapDiv2) mapDiv2.style.display = 'none';
  const vid2 = document.getElementById('vid-home-nav');
  if (vid2) vid2.style.opacity = '1';
  if (typeof fixCamLayout === 'function') fixCamLayout('vid-home-nav');
  const btnMap = document.getElementById('btnToggleMap');
  if (btnMap) btnMap.classList.remove('active');

  // Alle AR-Pins sauber zurücksetzen
  ['ar-hochsitz', 'ar-auto', 'ar-anschuss', 'ar-pack',
   'edge-hochsitz', 'edge-auto', 'edge-anschuss', 'edge-pack'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.style.display = 'none'; el.style.visibility = ''; el.style.opacity = '1'; }
  });

  setTimeout(() => startHomeARLoop(), 150);
}
