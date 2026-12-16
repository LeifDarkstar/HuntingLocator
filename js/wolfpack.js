/* ══════════════════════════════════════════
   wolfpack.js — Wolfpack-Rubrik, Stufe 1 / Schritt 1: das Rudel

   Ziel dieses Schritts (bewusst klein gehalten):
   - Einmalig Name + Farbe festlegen (bleibt auf dem Handy gespeichert)
   - Rudel gründen → 6-stelliger Code
   - Rudel per Code beitreten
   - Mitgliederliste live (online / offline)
   - Rudel verlassen bzw. als Gründer "Jagd beenden" (löscht alles)

   Server: Firebase Realtime Database (kostenloser Spark-Tarif), anonyme
   Anmeldung — kein Passwort, keine E-Mail. Das Firebase-SDK wird erst
   beim Öffnen der Rubrik nachgeladen, damit der App-Start nicht leidet.

   Datenstruktur:
     packs/{code}/meta              { owner, createdAt, expiresAt }
     packs/{code}/members/{uid}     { name, color, joinedAt, online }

   NOCH NICHT in diesem Schritt: Positionen, geteilte Ziele, QR-Code.
   ══════════════════════════════════════════ */

// Öffentliche Projekt-Konfiguration (kein Geheimnis — der Schutz der Daten
// liegt in den Datenbank-Regeln, siehe CLAUDE.md Abschnitt 13).
const WP_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBg10Dxj4X7C9TdNWBI1Ps8Bp_lFTe_8hc',
  authDomain: 'hound-wolfpack.firebaseapp.com',
  databaseURL: 'https://hound-wolfpack-default-rtdb.europe-west1.firebasedatabase.app',
  projectId: 'hound-wolfpack',
  storageBucket: 'hound-wolfpack.firebasestorage.app',
  messagingSenderId: '47934356581',
  appId: '1:47934356581:web:5fa6c824ff985b5c4f9a8c'
};
const WP_SDK_BASE = 'https://www.gstatic.com/firebasejs/10.12.2/';
const WP_SDK_FILES = ['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-database-compat.js'];

const WP_PACK_TTL_MS = 24 * 60 * 60 * 1000;   // Rudel verfällt nach 24 h
// Ohne leicht verwechselbare Zeichen (0/O, 1/I/L) — draussen gut abzutippen
const WP_CODE_CHARS  = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const WP_COLORS      = ['#F4C247', '#E5533D', '#4FA3E0', '#7BC74D', '#B57EDC', '#FF8C2B'];

// ── Zustand ──
let _wpReady       = null;   // Promise → firebase-User, sobald SDK + Anmeldung stehen
let _wpUid         = null;
let _wpCode        = null;   // aktuelles Rudel (oder null)
let _wpOwner       = false;  // bin ich der Gründer?
let _wpMembersRef  = null;
let _wpMetaRef     = null;
let _wpConnRef     = null;
let _wpPickedColor = null;
let _wpOnline      = 0;      // wie viele ANDERE gerade online sind (für SOS)

// ══════════════════════════════════════════
//  Firebase nachladen + anonym anmelden
// ══════════════════════════════════════════
function _wpLoadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Laden fehlgeschlagen: ' + src));
    document.head.appendChild(s);
  });
}

function wpEnsureFirebase() {
  if (_wpReady) return _wpReady;
  _wpReady = (async () => {
    // Reihenfolge wichtig: app zuerst, dann auth + database
    for (const f of WP_SDK_FILES) await _wpLoadScript(WP_SDK_BASE + f);
    if (!firebase.apps.length) firebase.initializeApp(WP_FIREBASE_CONFIG);
    const auth = firebase.auth();
    if (!auth.currentUser) await auth.signInAnonymously();
    _wpUid = auth.currentUser.uid;
    console.log('[wolfpack] angemeldet, uid=' + _wpUid);
    return auth.currentUser;
  })();
  // Fehlschlag (z. B. offline) → beim nächsten Versuch neu starten
  _wpReady.catch(e => { console.warn('[wolfpack] Firebase-Start fehlgeschlagen', e); _wpReady = null; });
  return _wpReady;
}

// ══════════════════════════════════════════
//  Profil (Name + Farbe) — nur lokal gespeichert
// ══════════════════════════════════════════
function wpGetProfile() {
  return loadValue('wolfpackProfile', null);
}

function wpSaveProfile() {
  const name = document.getElementById('wpNameInput').value.trim().slice(0, 24);
  if (!name) { toast('Bitte einen Namen eingeben.', true); return; }
  const color = _wpPickedColor || WP_COLORS[0];
  saveValue('wolfpackProfile', { name, color });
  // Notfallkontakt für SOS (nur auf dem Handy, CLAUDE.md Abschnitt 14)
  sosSaveContact(document.getElementById('wpSosName').value,
                 document.getElementById('wpSosPhone').value);
  // Steckt man schon in einem Rudel, Namen/Farbe dort mitziehen
  if (_wpCode && _wpUid) {
    firebase.database().ref(`packs/${_wpCode}/members/${_wpUid}`).update({ name, color }).catch(() => {});
  }
  renderWolfpack();
  sosAfterProfileSave();
}

function wpEditProfile() {
  const p = wpGetProfile();
  document.getElementById('wpNameInput').value = p ? p.name : '';
  const c = sosGetContact();
  document.getElementById('wpSosName').value  = c ? c.name  : '';
  document.getElementById('wpSosPhone').value = c ? c.phone : '';
  _wpPickedColor = p ? p.color : WP_COLORS[0];
  _wpRenderSwatches();
  _wpSetState('profile');
}

function wpPickColor(c) {
  _wpPickedColor = c;
  _wpRenderSwatches();
}

function _wpRenderSwatches() {
  const box = document.getElementById('wpSwatches');
  box.innerHTML = '';
  WP_COLORS.forEach(c => {
    const b = document.createElement('button');
    b.className = 'wp-swatch' + (c === _wpPickedColor ? ' on' : '');
    b.style.background = c;
    b.setAttribute('aria-label', 'Farbe ' + c);
    b.onclick = () => wpPickColor(c);
    box.appendChild(b);
  });
}

// ══════════════════════════════════════════
//  Screen öffnen / Zustände
// ══════════════════════════════════════════
function openWolfpack() {
  document.getElementById('s-main').classList.remove('on');
  document.getElementById('s-wolfpack').classList.add('on');
  renderWolfpack();

  // Gespeichertes Rudel (App war zu) → automatisch wieder rein
  const saved = loadValue('wolfpackCode', null);
  if (saved && !_wpCode && wpGetProfile()) _wpEnter(saved, false);
}

function _wpSetState(st) {
  document.getElementById('s-wolfpack').dataset.st = st;
}

function renderWolfpack() {
  const p = wpGetProfile();
  if (!p) { wpEditProfile(); return; }

  const me = document.getElementById('wpMe');
  me.textContent = p.name;
  me.style.setProperty('--wp-c', p.color);

  if (_wpCode) {
    document.getElementById('wpCodeShow').textContent = _wpFmtCode(_wpCode);
    document.getElementById('wpLeaveBtn').textContent = _wpOwner ? 'end hunt' : 'leave pack';
    _wpSetState('pack');
  } else {
    _wpSetState('lobby');
  }
}

function _wpFmtCode(code) {
  return code.slice(0, 3) + '-' + code.slice(3);
}

function _wpNormCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

function wpCodeInput(el) {
  el.value = _wpNormCode(el.value);
}

// ══════════════════════════════════════════
//  Rudel gründen / beitreten / verlassen
// ══════════════════════════════════════════
async function wpCreatePack() {
  _wpBusy(true);
  try {
    await wpEnsureFirebase();
    const db = firebase.database();
    // Code würfeln; existiert er schon, verweigern die Regeln das Schreiben → neu würfeln
    for (let tries = 0; tries < 5; tries++) {
      let code = '';
      for (let i = 0; i < 6; i++) code += WP_CODE_CHARS[Math.floor(Math.random() * WP_CODE_CHARS.length)];
      const now = Date.now();
      try {
        await db.ref(`packs/${code}/meta`).set({ owner: _wpUid, createdAt: now, expiresAt: now + WP_PACK_TTL_MS });
      } catch (e) {
        console.warn('[wolfpack] Code belegt oder Schreibfehler', code, e);
        continue;
      }
      console.log('[wolfpack] Rudel gegründet', code);
      await _wpEnter(code, true);
      return;
    }
    toast('Rudel konnte nicht angelegt werden.', true);
  } catch (e) {
    toast('Keine Verbindung zum Server – Netz prüfen.', true);
  } finally {
    _wpBusy(false);
  }
}

async function wpJoinPack() {
  const code = _wpNormCode(document.getElementById('wpCodeInput').value);
  if (code.length !== 6) { toast('Der Code hat 6 Zeichen.', true); return; }
  _wpBusy(true);
  try {
    await _wpEnter(code, true);
  } finally {
    _wpBusy(false);
  }
}

// Betritt das Rudel und hängt die Live-Listener an.
// loud=false → stiller Wiedereintritt nach App-Neustart (keine Fehler-Toasts).
async function _wpEnter(code, loud) {
  const p = wpGetProfile();
  try {
    await wpEnsureFirebase();
    const db = firebase.database();

    const metaSnap = await db.ref(`packs/${code}/meta`).once('value');
    const meta = metaSnap.val();
    if (!meta) {
      if (loud) toast('Rudel nicht gefunden – Code prüfen.', true);
      _wpForget();
      return;
    }
    if (meta.expiresAt < Date.now()) {
      if (loud) toast('Dieses Rudel ist abgelaufen.', true);
      _wpForget();
      return;
    }

    const meRef = db.ref(`packs/${code}/members/${_wpUid}`);
    await meRef.update({ name: p.name, color: p.color, joinedAt: Date.now(), online: true });

    _wpCode  = code;
    _wpOwner = meta.owner === _wpUid;
    saveValue('wolfpackCode', code);
    console.log('[wolfpack] im Rudel', code, _wpOwner ? '(Gründer)' : '');

    // Online-Status: beim Verbindungsabbruch setzt der SERVER "offline",
    // bei Wiederverbindung setzen wir uns selbst wieder "online".
    _wpConnRef = db.ref('.info/connected');
    _wpConnRef.on('value', s => {
      if (s.val() !== true || !_wpCode) return;
      meRef.onDisconnect().update({ online: false });
      meRef.update({ online: true }).catch(() => {});
    });

    _wpMembersRef = db.ref(`packs/${code}/members`);
    _wpMembersRef.on('value',
      s => _wpRenderMembers(s.val() || {}),
      e => console.warn('[wolfpack] Mitglieder-Listener beendet', e));

    // Gründer beendet die Jagd → meta verschwindet → alle raus
    _wpMetaRef = db.ref(`packs/${code}/meta`);
    _wpMetaRef.on('value', s => {
      if (!s.exists() && _wpCode === code) {
        toast('Die Jagd wurde beendet.');
        _wpDetach();
        _wpForget();
        renderWolfpack();
      }
    });

    renderWolfpack();
  } catch (e) {
    console.warn('[wolfpack] Beitritt fehlgeschlagen', e);
    if (loud) toast('Keine Verbindung zum Server – Netz prüfen.', true);
  }
}

async function wpLeavePack() {
  if (!_wpCode) return;
  const code = _wpCode;
  const db = firebase.database();
  if (_wpOwner) {
    if (!confirm('Jagd für ALLE beenden? Das Rudel wird gelöscht.')) return;
    _wpDetach();
    try { await db.ref(`packs/${code}`).remove(); } catch (e) { console.warn('[wolfpack] Löschen fehlgeschlagen', e); }
  } else {
    if (!confirm('Rudel verlassen?')) return;
    const meRef = db.ref(`packs/${code}/members/${_wpUid}`);
    _wpDetach();
    try {
      await meRef.onDisconnect().cancel();
      await meRef.remove();
    } catch (e) { console.warn('[wolfpack] Austritt fehlgeschlagen', e); }
  }
  _wpForget();
  renderWolfpack();
}

function wpOnlineOthers() {
  return _wpCode ? _wpOnline : 0;
}

function _wpDetach() {
  if (_wpMembersRef) _wpMembersRef.off();
  if (_wpMetaRef)    _wpMetaRef.off();
  if (_wpConnRef)    _wpConnRef.off();
  _wpMembersRef = _wpMetaRef = _wpConnRef = null;
}

function _wpForget() {
  _wpCode  = null;
  _wpOwner = false;
  deleteValue('wolfpackCode');
}

function _wpBusy(on) {
  document.querySelectorAll('#s-wolfpack .wp-act').forEach(b => { b.disabled = on; });
}

// ══════════════════════════════════════════
//  Mitgliederliste
// ══════════════════════════════════════════
function _wpRenderMembers(members) {
  const body = document.getElementById('wpMembers');
  body.innerHTML = '';
  const list = Object.keys(members).map(uid => Object.assign({ uid }, members[uid]));
  // ich zuerst, dann online vor offline, dann alphabetisch
  list.sort((a, b) =>
    (b.uid === _wpUid) - (a.uid === _wpUid) ||
    (b.online === true) - (a.online === true) ||
    String(a.name).localeCompare(String(b.name)));

  list.forEach(m => {
    const row = document.createElement('div');
    row.className = 'tl-row wp-row' + (m.online ? '' : ' off');

    const dot = document.createElement('span');
    dot.className = 'wp-dot';
    dot.style.background = m.color || '#fff';

    // Namen anderer Jäger NIE als HTML einsetzen — nur als Text
    const name = document.createElement('span');
    name.className = 'tl-name';
    name.textContent = (m.name || '?') + (m.uid === _wpUid ? ' (you)' : '');

    const st = document.createElement('span');
    st.className = 'tl-dist';
    st.textContent = m.online ? 'online' : 'offline';

    row.append(dot, name, st);
    body.appendChild(row);
  });
  _wpOnline = list.filter(m => m.online && m.uid !== _wpUid).length;
  document.getElementById('wpCount').textContent = list.length + (list.length === 1 ? ' hunter' : ' hunters');
}
