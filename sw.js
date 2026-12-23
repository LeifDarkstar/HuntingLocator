/* ══════════════════════════════════════════
   sw.js — Service Worker für Offline-Support
   Cached bei der Installation alle App-Dateien.
   Beim Update: Version unten hochzählen (vX.Y).
   ══════════════════════════════════════════ */

const VERSION = 'hound-v23-62';   // ⬅ bei jedem Release inkrementieren

const APP_SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',

  // CSS
  'css/base.css',
  'css/splash.css',
  'css/menu.css',
  'css/home.css',
  'css/cam.css',
  'css/track.css',
  'css/wolfpack.css',
  'css/sos.css',
  'css/weather.css',

  // JS
  'js/state.js',
  'js/util.js',
  'js/alarm.js',
  'js/sensors.js',
  'js/camera.js',
  'js/ar.js',
  'js/map.js',
  'js/navigation.js',
  'js/mark.js',
  'js/home.js',
  'js/track.js',
  'js/wolfpack.js',
  'js/sos.js',
  'js/weather.js',
  'js/calibration.js',
  'js/splash.js',
  'js/app.js',

  // Leaflet: wird per CDN geladen und zur Laufzeit gecacht (siehe fetch-Handler unten)

  // Icons
  'assets/icons/pin-generic.png',
  'assets/icons/anschuss.png',
  'assets/icons/hochsitz.png',
  'assets/icons/auto.png',
  'assets/icons/track.png',
  'assets/icons/wolfpack.png',
  'assets/icons/splash-dog.png',
  'assets/icons/wx-weather.png',
  'assets/icons/wx-sunrise.png',
  'assets/icons/wx-sunset.png',
  'assets/icons/wx/sunny.png',
  'assets/icons/wx/partly_cloudy.png',
  'assets/icons/wx/cloudy.png',
  'assets/icons/wx/rain.png',
  'assets/icons/wx/thunderstorm.png',
  'assets/icons/wx/snow.png',
  'assets/icons/wx/fog.png',
  'assets/icons/wx/sleet.png',
  'assets/icons/wx/clear_night.png',
  'assets/icons/wx/partly_cloudy_night.png',

  // Splash-Poster (Standbild bis das Video läuft) — klein, daher in der Shell.
  'assets/splash-poster.jpg',

  // Hauptmenü: Hintergrundfoto + 4 Rubriken-Pins
  'assets/menu-bg.jpg',
  'assets/pins/hochsitz.png',
  'assets/pins/hirsch.png',
  'assets/pins/blood.png',
  'assets/pins/wolf.png',
  'assets/pins/auto.png',
];

// ── Install: App-Shell cachen ───────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION).then(cache => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

// ── Activate: alte Caches aufräumen ─────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ── Fetch: Cache-First für App-Shell,
//    Network-First für Kartenkacheln ────
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // OpenStreetMap Kacheln: Netz first, fallback auf Cache
  // (so werden neu angesehene Kacheln automatisch beim ersten Laden gecacht)
  if (url.hostname.endsWith('tile.openstreetmap.org')) {
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(VERSION + '-tiles').then(c => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Leaflet vom CDN (unpkg): Cache first, Netz als Fallback.
  // Beim ersten Besuch wird die Datei heruntergeladen + gecacht,
  // danach funktioniert die Karte auch offline.
  // Firebase-SDK (gstatic, feste Version): wie Leaflet einmal cachen.
  // Die Datenbank-Verbindung selbst laeuft per WebSocket am SW vorbei.
  if (url.hostname === 'unpkg.com' || url.hostname === 'www.gstatic.com') {
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        const copy = res.clone();
        caches.open(VERSION + '-cdn').then(c => c.put(req, copy));
        return res;
      }))
    );
    return;
  }

  // Splash-Hintergrundvideo (~6,7 MB): NICHT in der App-Shell (sonst lädt jedes
  // Update erneut 6,7 MB, und ein Fehlschlag würde die Installation sprengen).
  // Stattdessen beim ERSTEN Ansehen einmal cachen → danach auch offline verfügbar.
  if (url.pathname.endsWith('splash-bg.mp4')) {
    event.respondWith(
      caches.open(VERSION + '-media').then(cache =>
        cache.match('splash-bg-cached').then(hit =>
          hit || fetch(url.pathname).then(res => {
            cache.put('splash-bg-cached', res.clone());
            return res;
          }).catch(() => hit)
        )
      )
    );
    return;
  }

  // App-Shell: Cache first, Netz als Fallback
  event.respondWith(
    caches.match(req).then(hit => hit || fetch(req).catch(() => {
      // Komplett offline UND nichts im Cache → erstmaliger Offline-Aufruf
      // Minimal-Antwort damit nichts crasht
      if (req.destination === 'document') {
        return caches.match('index.html');
      }
    }))
  );
});
