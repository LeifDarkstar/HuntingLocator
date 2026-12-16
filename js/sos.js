/* ══════════════════════════════════════════
   sos.js — SOS-Screen (Figma 77:12), Konzept: CLAUDE.md Abschnitt 14

   Tipp auf den SOS-Knopf öffnet NUR diesen Screen. Hier wählt man aus,
   wen man verständigen will (weiß = neutral, rot = ausgewählt):
     contact  → Notfallkontakt per SMS (Nachrichten-App, Leif drückt Senden)
     pack     → Alarm ans ganze Rudel (Firebase)
     officials→ Notruf 112 (iPhone fragt vor dem Anruf nach)
     All      → alle verfügbaren

   TESTVERSION: der send-Knopf ist bewusst TOT (Leif-Vorgabe) — es wird
   nichts gesendet und nichts angerufen. Er zeigt nur, was rausginge, und
   schreibt die fertige Nachricht in die Konsole.

   Notfallkontakt (Name + Nummer) liegt nur auf dem Handy:
   localStorage hound.sosContact = { name, phone }.
   Eingetragen wird er im Profil (vorerst im Wolfpack-Profil).
   ══════════════════════════════════════════ */

const SOS_KEYS = ['contact', 'pack', 'officials'];
const SOS_SEND_LIVE = false;   // ⬅ erst auf true, wenn Leif es freigibt

let _sosSel   = { contact: false, pack: false, officials: false };
let _sosTimer = null;
let _sosReturnFromProfile = false;   // nach "Kontakt speichern" zurück zu SOS

function sosPressed() {
  openSos();
}

function openSos() {
  _sosSel = { contact: false, pack: false, officials: false };
  document.getElementById('s-sos').classList.add('on');
  renderSos();
  // Position live halten, solange der Screen offen ist
  clearInterval(_sosTimer);
  _sosTimer = setInterval(_sosRenderPos, 1000);
}

function closeSos() {
  document.getElementById('s-sos').classList.remove('on');
  clearInterval(_sosTimer);
  _sosTimer = null;
}

// ── Notfallkontakt ──
function sosGetContact() {
  const c = loadValue('sosContact', null);
  return c && c.phone ? c : null;
}

function sosSaveContact(name, phone) {
  phone = String(phone || '').replace(/[^\d+]/g, '');
  if (!phone) { deleteValue('sosContact'); return; }
  saveValue('sosContact', { name: String(name || '').trim().slice(0, 32), phone });
}

// Ist die Zeile gerade nutzbar?
function _sosAvailable(key) {
  if (key === 'contact') return !!sosGetContact();
  if (key === 'pack')    return typeof _wpCode !== 'undefined' && !!_wpCode;
  return true;   // officials (112) geht immer
}

// ── Antippen ──
function sosToggle(key) {
  if (!_sosAvailable(key)) {
    if (key === 'contact') {
      // Kein Kontakt → ins Profil, danach automatisch zurück
      _sosReturnFromProfile = true;
      closeSos();
      goMainMenu();
      openWolfpack();
      wpEditProfile();
    } else if (key === 'pack') {
      toast('Join a pack first (wolfpack).', true);
    }
    return;
  }
  _sosSel[key] = !_sosSel[key];
  renderSos();
}

function sosToggleAll() {
  const avail = SOS_KEYS.filter(_sosAvailable);
  const allOn = avail.every(k => _sosSel[k]);
  avail.forEach(k => { _sosSel[k] = !allOn; });
  renderSos();
}

// Wird aus wpSaveProfile() gerufen
function sosAfterProfileSave() {
  if (!_sosReturnFromProfile) return;
  _sosReturnFromProfile = false;
  openSos();
}

// ── Anzeige ──
function renderSos() {
  SOS_KEYS.forEach(k => {
    const row = document.getElementById('sosRow-' + k);
    const ok = _sosAvailable(k);
    if (!ok) _sosSel[k] = false;
    row.classList.toggle('off', !ok);
    row.classList.toggle('on', ok && _sosSel[k]);
  });
  const avail = SOS_KEYS.filter(_sosAvailable);
  document.getElementById('sosRow-all').classList.toggle('on',
    avail.length > 0 && avail.every(k => _sosSel[k]));

  const c = sosGetContact();
  document.getElementById('sosHint-contact').textContent = c ? (c.name || c.phone) : 'add contact';

  let packHint = 'no active pack';
  if (_sosAvailable('pack')) {
    const n = typeof wpOnlineOthers === 'function' ? wpOnlineOthers() : 0;
    packHint = n + ' online';
  }
  document.getElementById('sosHint-pack').textContent = packHint;

  _sosRenderPos();
}

function _sosRenderPos() {
  const el = document.getElementById('sosPos');
  if (S.lat == null || S.lon == null) { el.textContent = 'waiting for GPS…'; return; }
  let txt = S.lat.toFixed(5) + ', ' + S.lon.toFixed(5);
  if (S.alt != null) txt += ' · ' + Math.round(S.alt) + ' m';
  el.textContent = txt;
}

// Fertiger Nachrichtentext (für SMS und Konsole)
function sosMessage() {
  const p = typeof wpGetProfile === 'function' ? wpGetProfile() : null;
  const who = p && p.name ? p.name : 'h.o.u.n.d.';
  if (S.lat == null || S.lon == null) return 'SOS von ' + who + ' · Position unbekannt (kein GPS)';
  const lat = S.lat.toFixed(5), lon = S.lon.toFixed(5);
  const extra = [];
  if (S.acc != null) extra.push('±' + Math.round(S.acc) + ' m');
  if (S.alt != null) extra.push(Math.round(S.alt) + ' m ü. NN');
  const time = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return 'SOS von ' + who + ' · ' + lat + ', ' + lon +
    (extra.length ? ' (' + extra.join(', ') + ')' : '') +
    ' · ' + time + ' · https://maps.google.com/?q=' + lat + ',' + lon;
}

// ── send ──
function sosSend() {
  const picked = SOS_KEYS.filter(k => _sosSel[k]);
  if (!picked.length) { toast('Choose who to notify.', true); return; }

  console.log('[sos] Auswahl:', picked.join(', '));
  console.log('[sos] Nachricht:', sosMessage());

  if (!SOS_SEND_LIVE) {
    toast('Test version – nothing was sent.');
    return;
  }
  // Echtes Senden folgt in den nächsten Schritten (SMS, Rudel, 112).
}
