/* ══════════════════════════════════════════
   weather.js — Wetter + Wind (Figma 85:12)

   Daten: Open-Meteo (kostenlos, ohne Schlüssel). Für Deutschland nimmt
   "best_match" das DWD-Modell ICON-D2 (~2 km Raster, stündlich neu).
   Das ist Modell-Wind für die Gegend, keine Messung am Standort —
   Verwirbelungen am Waldrand, Hangwinde usw. sieht es nicht.

   Abruf: beim ersten GPS-Fix, danach alle 15 min oder nach >3 km
   Ortswechsel. Letzter Stand liegt in localStorage (hound.wx) →
   ohne Netz bleibt er mit Uhrzeit stehen.

   Anzeige:
     #wx-btn         globaler Knopf oben rechts → Wetter-Screen
     #s-wx           Wetter-Screen (Sonne auf/unter, morgens/mittags/abends)
     .wx-wind        Windpfeil NUR auf den Karten (Norden oben) + Thermik-
                     Hinweis bei Flaute. Im Kamerabild bewusst kein Pfeil
                     (Leif: irritiert).
     .wx-warn        Warnung, wenn der Wind vom Jäger zum Ziel weht
                     (home-nav, Kamera und Karte)

   Pfeile zeigen überall dahin, WOHER der Wind kommt (Leif-Vorgabe:
   Wind aus Westen → Pfeil zeigt nach Westen).
   ══════════════════════════════════════════ */

const WX_REFRESH_MS = 15 * 60 * 1000;
const WX_MOVE_M     = 3000;
const WX_BAD_DEG    = 60;    // Wind weht in ±60° Richtung Ziel → Warnung
const WX_BAD_KMH    = 3;     // darunter: Thermik zählt mehr als Wind
const WX_WARN_MIN_M = 25;    // am Ziel selbst ist es egal

let _wx        = loadValue('wx', null);   // letzter Abruf (siehe _wxFetch)
let _wxLoading = false;
let _wxTimer   = null;

// ── Abruf ──
function wxOnGps() {
  if (!S.lat || _wxLoading) return;
  const old = !_wx || Date.now() - _wx.t > WX_REFRESH_MS;
  const moved = _wx && haversine(S.lat, S.lon, _wx.lat, _wx.lon) > WX_MOVE_M;
  if (old || moved) _wxFetch();
}

async function _wxFetch() {
  if (!S.lat || _wxLoading) return;
  _wxLoading = true;
  const url = 'https://api.open-meteo.com/v1/forecast' +
    '?latitude=' + S.lat.toFixed(3) + '&longitude=' + S.lon.toFixed(3) +
    '&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
    '&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,weather_code' +
    '&daily=sunrise,sunset' +
    '&timezone=auto&timeformat=unixtime&forecast_days=2&wind_speed_unit=kmh';
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    _wx = {
      t:   Date.now(),
      lat: S.lat,
      lon: S.lon,
      cur: {
        time:  j.current.time * 1000,
        temp:  j.current.temperature_2m,
        speed: j.current.wind_speed_10m,
        from:  j.current.wind_direction_10m,
        gust:  j.current.wind_gusts_10m,
      },
      hourly: {
        time:  j.hourly.time.map(s => s * 1000),
        temp:  j.hourly.temperature_2m,
        speed: j.hourly.wind_speed_10m,
        from:  j.hourly.wind_direction_10m,
        code:  j.hourly.weather_code,
      },
      daily: {
        sunrise: j.daily.sunrise.map(s => s * 1000),
        sunset:  j.daily.sunset.map(s => s * 1000),
      },
    };
    saveValue('wx', _wx);
  } catch (e) {
    console.warn('[wx] Abruf fehlgeschlagen:', e);
  }
  _wxLoading = false;
  renderWeather();
}

// ── Helfer ──
function _wxNearest(ms) {
  const h = _wx && _wx.hourly;
  if (!h || !h.time.length) return null;
  let best = 0;
  h.time.forEach((t, i) => { if (Math.abs(t - ms) < Math.abs(h.time[best] - ms)) best = i; });
  if (Math.abs(h.time[best] - ms) > 2 * 3600 * 1000) return null;
  return { temp: h.temp[best], speed: h.speed[best], from: h.from[best],
           code: h.code ? h.code[best] : null };
}

// Wind jetzt: der "current"-Wert, solange er frisch ist, sonst die
// Stundenvorhersage für jetzt (z. B. offline mit Daten von heute früh).
function wxWindNow() {
  if (!_wx) return null;
  const now = Date.now();
  if (_wx.cur && now - _wx.cur.time < 60 * 60 * 1000) return _wx.cur;
  return _wxNearest(now);
}

const WX_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
function _wxDirName(from) {
  return WX_DIRS[Math.round(((from % 360) + 360) % 360 / 45) % 8];
}

function _wxTime(ms) {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function _wxTemp(v) {
  if (v == null || isNaN(v)) return '–';
  const r = Math.round(v);
  return (r > 0 ? '+' : '') + r + '°C';
}

// Pfeil-SVG zeigt nach links (Figma Group 4) = 270°. Er soll dahin zeigen,
// WOHER der Wind kommt (from) → CSS-Drehung = from − 270 (Norden oben).
// Eingerastet auf die 8 Richtungen wie der Text daneben ("W" = genau links),
// sonst steht der Pfeil bei z. B. 262° leicht schräg (Leif-Feldtest v23-59).
function _wxArrowDeg(from) {
  const snapped = Math.round(((from % 360) + 360) % 360 / 45) % 8 * 45;
  return snapped + 90;
}

// WMO-Wettercode (Open-Meteo) → Icon aus der Figma-Reihe + Text
function _wxCond(code, night) {
  const c = Number(code);
  if (c <= 1)  return night ? ['clear_night', 'clear'] : ['sunny', 'sunny'];
  if (c === 2) return night ? ['partly_cloudy_night', 'partly cloudy'] : ['partly_cloudy', 'partly cloudy'];
  if (c === 3) return ['cloudy', 'cloudy'];
  if (c === 45 || c === 48) return ['fog', 'foggy'];
  if (c >= 51 && c <= 55) return ['rain', 'drizzle'];
  if (c === 56 || c === 57 || c === 66 || c === 67) return ['sleet', 'freezing rain'];
  if (c === 61 || c === 63) return ['rain', 'rain'];
  if (c === 65) return ['rain', 'heavy rain'];
  if (c === 80 || c === 81) return ['rain', 'showers'];
  if (c === 82) return ['rain', 'heavy showers'];
  if (c === 75 || c === 86) return ['snow', 'heavy snow'];
  if (c >= 71 && c <= 86) return ['snow', 'snow'];
  if (c >= 95) return ['thunderstorm', 'thunderstorm'];
  return ['cloudy', '–'];
}

// Thermik (vereinfacht): tagsüber steigt die Luft hangaufwärts,
// morgens/abends/nachts fällt sie talwärts.
function _wxThermal() {
  const d = _wx && _wx.daily;
  if (!d) return null;
  const now = Date.now();
  const i = d.sunrise.findIndex(t => new Date(t).toDateString() === new Date(now).toDateString());
  if (i < 0) return null;
  const up = now > d.sunrise[i] + 2 * 3600 * 1000 && now < d.sunset[i] - 3600 * 1000;
  return up ? 'thermals ↑ uphill' : 'thermals ↓ downhill';
}

// ── Wetter-Screen ──
function toggleWeather() {
  const scr = document.getElementById('s-wx');
  if (scr.classList.contains('on')) { closeWeather(); return; }
  scr.classList.add('on');
  renderWeather();
  if (!_wx || Date.now() - _wx.t > 10 * 60 * 1000) _wxFetch();
}

function closeWeather() {
  document.getElementById('s-wx').classList.remove('on');
}

function renderWeather() {
  const scr = document.getElementById('s-wx');
  if (!scr || !scr.classList.contains('on')) return;
  const set = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };

  const st = document.getElementById('wxStatus');
  if (!_wx || !_wx.daily) {
    scr.setAttribute('data-st', 'empty');
    if (st) st.textContent = _wxLoading ? 'loading weather…' : (S.lat ? 'no weather data – offline?' : 'waiting for GPS…');
    return;
  }
  scr.setAttribute('data-st', 'ok');

  // Heute — oder morgen, wenn der Abend schon vorbei ist
  const now = Date.now();
  const d   = _wx.daily;
  let day = 0;
  if (d.sunset[0] && now > d.sunset[0] + 3600 * 1000 && d.sunset[1]) day = 1;
  set('wxHead', day === 1 ? 'Forecast · tomorrow' : 'Forecast');
  set('wxSunrise', _wxTime(d.sunrise[day]));
  set('wxSunset',  _wxTime(d.sunset[day]));

  // morning = Stunde des Sonnenaufgangs, noon = 12 Uhr, evening = Sonnenuntergang
  const noon = new Date(d.sunrise[day]); noon.setHours(12, 0, 0, 0);
  const slots = { Morning: d.sunrise[day], Noon: noon.getTime(), Evening: d.sunset[day] };
  Object.keys(slots).forEach(k => {
    const v = _wxNearest(slots[k]);
    set('wxT' + k, v ? _wxTemp(v.temp) : '–');
    set('wxW' + k, v ? Math.round(v.speed) + ' km/h ' + _wxDirName(v.from) : '–');
    const arrow = document.getElementById('wxA' + k);
    if (arrow) {
      arrow.style.visibility = v ? 'visible' : 'hidden';
      if (v) arrow.style.transform = 'rotate(' + _wxArrowDeg(v.from) + 'deg)';
    }
    const ok = v && v.code != null;
    const night = slots[k] < d.sunrise[day] || slots[k] > d.sunset[day];
    const cond = ok ? _wxCond(v.code, night) : null;
    const ico = document.getElementById('wxI' + k);
    if (ico) {
      ico.style.visibility = cond ? 'visible' : 'hidden';
      if (cond) ico.src = 'assets/icons/wx/' + cond[0] + '.png';
    }
    set('wxC' + k, cond ? cond[1] : '');
  });

  if (st) {
    const age = now - _wx.t > WX_REFRESH_MS * 2 ? ' · offline' : '';
    st.textContent = 'updated ' + _wxTime(_wx.t) + age + ' · open-meteo.com';
  }
}

// ── Windpfeil in Kamera + Karte ──
// Welcher Screen ist offen? arrow = Pfeil zeigen (nur Karten, Norden oben)
function _wxView() {
  const on = id => { const el = document.getElementById(id); return el && el.classList.contains('on'); };
  if (on('s-home-nav')) {
    const map = typeof _homeMapActive !== 'undefined' && _homeMapActive;
    const t = (typeof _homeTarget !== 'undefined' && _homeTarget) ? getNavTarget(_homeTarget) : null;
    // Auto-Ziel: Wind egal, keine Warnung
    const warnT = t && t.type !== 'auto' && _homeTarget !== 'auto' ? t : null;
    return { key: 'home', arrow: map, target: warnT };
  }
  if (on('s-track')) return { key: 'track', arrow: true, target: null };
  return null;
}

function _wxTick() {
  const v = _wxView();
  const w = wxWindNow();

  // Karten: Pfeil + km/h direkt am eigenen Standort (map.js)
  if (typeof updateHomeWindMarker === 'function') {
    updateHomeWindMarker(v && v.key === 'home' && v.arrow ? w : null);
    if (typeof _trackMap !== 'undefined') {
      updateWindMarker('track', _trackMap, v && v.key === 'track' ? w : null);
    }
  }
  if (!v) return;

  const box  = document.querySelector('.wx-wind[data-wx="' + v.key + '"]');
  const warn = document.querySelector('.wx-warn[data-wx="' + v.key + '"]');
  if (!w) {
    if (box)  box.style.display  = 'none';
    if (warn) warn.style.display = 'none';
    return;
  }

  // Windkasten (alt; aktuell auf keinem Screen mehr im HTML)
  if (box) {
    box.style.display = v.arrow ? 'flex' : 'none';
    box.querySelector('.wx-arrow').style.transform = 'rotate(' + _wxArrowDeg(w.from) + 'deg)';
    box.querySelector('.wx-spd').textContent  = Math.round(w.speed) + ' km/h';
    box.querySelector('.wx-from').textContent = 'from ' + _wxDirName(w.from);
    const th = box.querySelector('.wx-therm');
    const therm = w.speed < WX_BAD_KMH * 2 ? _wxThermal() : null;
    th.textContent   = therm || '';
    th.style.display = therm ? 'block' : 'none';
  }

  // Warnung: weht der Wind von mir zum Ziel, bekommt das Wild Wind von mir
  if (warn) {
    let bad = false;
    const t = v.target;
    if (t && S.lat && w.speed >= WX_BAD_KMH &&
        haversine(S.lat, S.lon, t.lat, t.lon) > WX_WARN_MIN_M) {
      const toT = calcBearing(S.lat, S.lon, t.lat, t.lon);
      const blowsTo = (w.from + 180) % 360;
      const dAng = Math.abs(((blowsTo - toT) % 360 + 540) % 360 - 180);
      bad = dAng < WX_BAD_DEG;
    }
    warn.style.display = bad ? 'block' : 'none';
  }
}

function startWeather() {
  clearInterval(_wxTimer);
  _wxTimer = setInterval(_wxTick, 100);
  // App kommt aus dem Hintergrund → ggf. neu laden
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') wxOnGps();
  });
  setInterval(wxOnGps, 60 * 1000);
  wxOnGps();
}
