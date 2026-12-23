/* ══════════════════════════════════════════
   map.js — Leaflet Karte (home-nav → Kartenansicht)
   ══════════════════════════════════════════ */

let _homeMap = null;
let _homeMapActive = false;
let _homeMapMarkers = {};
let _homeMapAccuracyCircles = {};   // type → L.circle (Suchradius)
let _homePlayerMarker = null;
let _windMarkers = {};               // Windpfeil am eigenen Standort je Karte: { home|track: {map, marker, key} }
let _homeShooterMarker = null;      // Schützenstandort beim Anschuss (Diagnose + Feature)
let _homeShotLine = null;           // gestrichelte Linie Schütze → Anschuss

// Pfade zu den Icon-Dateien (extrahiert aus Base64)
const HOCHSITZ_ICON = 'assets/icons/hochsitz.png';
const ANSCHUSS_ICON = 'assets/icons/anschuss.png';
const AUTO_ICON     = 'assets/icons/auto.png';

function toggleHomeMap() {
  _homeMapActive = !_homeMapActive;
  const mapDiv = document.getElementById('home-map');
  const camVid = document.getElementById('vid-home-nav');
  const btn    = document.getElementById('btnToggleMap');

  // Alle AR-Overlays (Pins, Edge-Pfeile, Suchkreise) zentral verwalten.
  const arEls = ['ar-hochsitz', 'ar-auto', 'ar-anschuss', 'ar-pack',
                 'edge-hochsitz', 'edge-auto', 'edge-anschuss', 'edge-pack',
                 'ar-circle-hochsitz', 'ar-circle-auto', 'ar-circle-anschuss', 'ar-circle-pack'];

  if (_homeMapActive) {
    mapDiv.style.display = 'block';
    camVid.style.opacity = '0';
    detachCam('vid-home-nav');   // Strom ab — beim Zurueck frisch anhaengen (iOS-Kleinbild-Bug)
    arEls.forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.style.display = 'none'; el.style.visibility = 'hidden'; }
    });
    btn.classList.add('active');
    initHomeMap();
  } else {
    mapDiv.style.display = 'none';
    camVid.style.opacity = '1';
    // iOS: Kamerabild sitzt nach dem Wiedereinblenden sonst manchmal klein+mittig
    if (typeof fixCamLayout === 'function') fixCamLayout('vid-home-nav');
    // WICHTIG: NICHT auf display:'' setzen (das machte vorher ALLE Pins sichtbar
    // → Overlay über den ganzen Screen, Bug 2). Stattdessen alles ausblenden;
    // der Render-Loop (renderHomeAR) blendet nur das gewählte Ziel wieder ein.
    arEls.forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.style.display = 'none'; el.style.visibility = ''; }
    });
    btn.classList.remove('active');
  }
}

function initHomeMap() {
  if (!S.lat) { toast('Warte auf GPS…', true); return; }

  if (!_homeMap) {
    _homeMap = L.map('home-map', {
      zoomControl:        false,   // +/- laegen sonst ueber dem Back-Button
      attributionControl: false,
    }).setView([S.lat, S.lon], 16);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
    }).addTo(_homeMap);
  } else {
    _homeMap.setView([S.lat, S.lon], 16);
  }

  // Player-Marker (blauer Punkt)
  if (_homePlayerMarker) {
    _homePlayerMarker.setLatLng([S.lat, S.lon]);
  } else {
    const playerIcon = L.divIcon({
      html:       '<div style="width:16px;height:16px;background:#4a90d9;' +
                  'border:2px solid #fff;border-radius:50%;' +
                  'box-shadow:0 0 8px rgba(74,144,217,0.8);"></div>',
      className:  '',
      iconAnchor: [8, 8],
    });
    _homePlayerMarker = L.marker([S.lat, S.lon], { icon: playerIcon }).addTo(_homeMap);
  }

  // Hochsitz + Auto Marker
  ['hochsitz', 'auto'].forEach(type => {
    const t = GLOBAL_TARGETS[type];
    if (!t) return;

    const iconSrc = type === 'hochsitz' ? HOCHSITZ_ICON : AUTO_ICON;
    const label   = type === 'hochsitz' ? 'High seat' : 'Car';
    const pinIcon = createMapPinIcon(iconSrc, label);

    if (_homeMapMarkers[type]) {
      _homeMapMarkers[type].setLatLng([t.lat, t.lon]);
    } else {
      _homeMapMarkers[type] = L.marker([t.lat, t.lon], { icon: pinIcon })
        .addTo(_homeMap)
        .on('click', () => selectHomeTarget(type));
    }
  });

  // Kartenausschnitt so wählen dass alles sichtbar ist
  const points = [[S.lat, S.lon]];
  ['hochsitz', 'auto'].forEach(type => {
    if (HOME_TARGETS[type]) points.push([HOME_TARGETS[type].lat, HOME_TARGETS[type].lon]);
  });
  // Gewähltes Ziel (z. B. Anschuss eines Mitjägers) immer mit ins Bild nehmen
  const navT = _homeTarget ? getNavTarget(_homeTarget) : null;
  if (navT) points.push([navT.lat, navT.lon]);
  // Mitjäger (Wolfpack) ebenfalls ins Bild — man will sehen, wo alle stehen
  if (typeof wpHunterList === 'function') {
    wpHunterList().forEach(h => { if (!h.stale) points.push([h.lat, h.lon]); });
  }
  if (points.length > 1) {
    _homeMap.fitBounds(L.latLngBounds(points), { padding: [60, 60] });
  }

  setTimeout(() => {
    if (_homeMap) {
      _homeMap.invalidateSize();
      updateHomeMapMarkers();
    }
  }, 150);
  updateHomeMapMarkers();
  updateHunterMarkers();
}

function updateHomeMapMarkers() {
  if (!_homeMap) return;
  const allTypes = [
    { type: 'hochsitz', iconSrc: HOCHSITZ_ICON, label: 'High seat' },
    { type: 'auto',     iconSrc: AUTO_ICON,     label: 'Car' },
    { type: 'anschuss', iconSrc: ANSCHUSS_ICON, label: 'Shot site' },
    { type: 'pack',     iconSrc: ANSCHUSS_ICON, label: 'Shot site' },   // Ziel eines Mitjägers
  ];
  allTypes.forEach(({ type, iconSrc, label }) => {
    const t = getNavTarget(type);
    if (t && type === 'pack') { label = _mapEsc(t.label); iconSrc = t.icon; }
    // Nur das aktiv gewählte Ziel auf der Karte zeigen (siehe Ziel-Liste).
    if (_homeTarget && type !== _homeTarget) {
      if (_homeMapMarkers[type]) {
        _homeMap.removeLayer(_homeMapMarkers[type]);
        delete _homeMapMarkers[type];
      }
      if (_homeMapAccuracyCircles[type]) {
        _homeMap.removeLayer(_homeMapAccuracyCircles[type]);
        delete _homeMapAccuracyCircles[type];
      }
      return;
    }
    if (!t) {
      if (_homeMapMarkers[type]) {
        _homeMap.removeLayer(_homeMapMarkers[type]);
        delete _homeMapMarkers[type];
      }
      if (_homeMapAccuracyCircles[type]) {
        _homeMap.removeLayer(_homeMapAccuracyCircles[type]);
        delete _homeMapAccuracyCircles[type];
      }
      return;
    }
    const pinIcon = createMapPinIcon(iconSrc, label);
    if (_homeMapMarkers[type]) {
      _homeMapMarkers[type].setLatLng([t.lat, t.lon]).setIcon(pinIcon);
    } else {
      _homeMapMarkers[type] = L.marker([t.lat, t.lon], { icon: pinIcon }).addTo(_homeMap);
    }

    // Suchradius-Kreis: zeigt die GPS-Unsicherheit beim Snap visuell.
    // Zentriert exakt auf t.lat/t.lon → Pin-Spitze ist Kreis-Mittelpunkt.
    // Radius in Metern. Wir clampen auf [2, 25] m, damit
    //   (a) der Kreis bei sehr gutem GPS sichtbar bleibt,
    //   (b) verhauene shooterAcc-Werte nicht zu absurd großen Kreisen führen.
    // Force-recreate bei jedem Update (statt setLatLng/setRadius) — eliminiert
    // alle stale-state-Probleme nach Service-Worker-Refresh.
    const radius = (typeof searchRadiusFor === 'function')
      ? searchRadiusFor(t)
      : ((t.meta && t.meta.shooterAcc) ? Math.max(2, Math.min(25, t.meta.shooterAcc)) : null);
    if (radius != null && radius > 0) {
      if (_homeMapAccuracyCircles[type]) {
        _homeMap.removeLayer(_homeMapAccuracyCircles[type]);
        delete _homeMapAccuracyCircles[type];
      }
      _homeMapAccuracyCircles[type] = L.circle([t.lat, t.lon], {
        radius:      radius,
        color:       '#4a90d9',
        weight:      1.5,
        opacity:     0.8,
        fillColor:   '#4a90d9',
        fillOpacity: 0.20,
        interactive: false,
      }).addTo(_homeMap);

      // Debug-Log: sieht man in Safari → Web-Inspector → Konsole
      console.log('[map-circle]', type,
        '@', t.lat.toFixed(5), t.lon.toFixed(5),
        'r=', radius, 'm (snapDist=', (t.meta && t.meta.snapDist), ')');
    } else if (_homeMapAccuracyCircles[type]) {
      _homeMap.removeLayer(_homeMapAccuracyCircles[type]);
      delete _homeMapAccuracyCircles[type];
    }
  });

  // ── Schützenstandort + Schusslinie (nur Anschuss) ──
  // Zeigt wo der Schuss abgegeben wurde + gerade Linie zum Anschuss-Pin.
  // Diagnose: Länge der Linie = berechnete Distanz Schütze→Anschuss.
  // Stimmt sie nicht mit der gelaserten Entfernung überein, war ein
  // Eingabewert (GPS/Heading/Distanz) beim Markieren falsch.
  const an = GLOBAL_TARGETS['anschuss'];
  if ((!_homeTarget || _homeTarget === 'anschuss') &&
      an && an.meta && an.meta.shooterLat != null && an.meta.shooterLon != null) {
    const sLat = an.meta.shooterLat, sLon = an.meta.shooterLon;

    if (_homeShooterMarker) {
      _homeShooterMarker.setLatLng([sLat, sLon]);
    } else {
      const shooterIcon = L.divIcon({
        html:       '<div style="width:14px;height:14px;background:#c9a227;' +
                    'border:2px solid #fff;border-radius:50%;' +
                    'box-shadow:0 0 6px rgba(201,162,39,0.9);"></div>',
        className:  '',
        iconAnchor: [7, 7],
      });
      _homeShooterMarker = L.marker([sLat, sLon], { icon: shooterIcon, interactive: false })
        .addTo(_homeMap);
    }

    if (_homeShotLine) {
      _homeShotLine.setLatLngs([[sLat, sLon], [an.lat, an.lon]]);
    } else {
      _homeShotLine = L.polyline([[sLat, sLon], [an.lat, an.lon]], {
        color:       '#c9a227',
        weight:      2,
        opacity:     0.7,
        dashArray:   '6 6',
        interactive: false,
      }).addTo(_homeMap);
    }
  } else {
    if (_homeShooterMarker) { _homeMap.removeLayer(_homeShooterMarker); _homeShooterMarker = null; }
    if (_homeShotLine)      { _homeMap.removeLayer(_homeShotLine);      _homeShotLine = null; }
  }
}

// ── Helfer: Konsistente Pin-Icons für die Karte ────
// Wichtig: iconSize + iconAnchor sauber definieren, sonst springt die Pin-Spitze
// bei verschiedenen Zoomstufen scheinbar weg von der echten Koordinate.
//
// Pin-Bild ist 264×330 px (verhältnis ≈ 0.8). Bei Width 48 → Height 60.
// Pin-Spitze (untere Spitze des Tropfens, wo die Schatten-Ellipse ist) liegt
// bei y ≈ 60 im gerenderten Icon. Genau dort muss der Anker sein.
function createMapPinIcon(iconSrc, label) {
  return L.divIcon({
    html:
      '<div style="width:60px;text-align:center;line-height:0;pointer-events:none;">' +
        '<img src="' + iconSrc + '" style="width:48px;height:60px;display:inline-block;' +
        'filter:drop-shadow(0 2px 6px rgba(0,0,0,0.5));">' +
        '<div style="line-height:1.1;margin-top:3px;background:rgba(25,36,7,0.78);' +
        'color:#fff;font-size:13px;padding:3px 8px;border-radius:5.262px;' +
        'white-space:nowrap;font-family:Arial,Helvetica,sans-serif;' +
        'font-style:italic;display:inline-block;">' +
          label +
        '</div>' +
      '</div>',
    className:  '',
    iconSize:   [60, 80],
    iconAnchor: [30, 60],   // Pin-Spitze auf die echte lat/lon-Position
  });
}

// ── Mitjäger (Wolfpack) als farbige Punkte mit Namen ────
// Grau/halbtransparent, wenn offline oder die Position älter als 3 min ist.
let _hunterMarkers = {};   // uid → L.marker

function updateHunterMarkers() {
  if (!_homeMap) return;
  const list = (typeof wpHunterList === 'function') ? wpHunterList() : [];
  const seen = {};
  list.forEach(h => {
    seen[h.uid] = true;
    const icon = L.divIcon({
      html:
        '<div style="display:flex;flex-direction:column;align-items:center;opacity:' + (h.stale ? 0.45 : 1) + ';">' +
          '<div style="width:18px;height:18px;border-radius:50%;background:' + _mapEsc(h.color) + ';' +
          'border:2px solid #fff;box-shadow:0 0 6px rgba(0,0,0,0.6);"></div>' +
          '<div style="margin-top:3px;background:rgba(25,36,7,0.78);color:#fff;font-size:12px;' +
          'padding:2px 7px;border-radius:5px;white-space:nowrap;font-family:Arial,Helvetica,sans-serif;' +
          'font-style:italic;">' + _mapEsc(h.name) + '</div>' +
        '</div>',
      className:  '',
      iconSize:   [80, 40],
      iconAnchor: [40, 11],   // Punkt-Mitte auf die Position
    });
    if (_hunterMarkers[h.uid]) {
      _hunterMarkers[h.uid].setLatLng([h.lat, h.lon]).setIcon(icon);
    } else {
      _hunterMarkers[h.uid] = L.marker([h.lat, h.lon], { icon: icon, interactive: false, zIndexOffset: 500 })
        .addTo(_homeMap);
    }
  });
  Object.keys(_hunterMarkers).forEach(uid => {
    if (!seen[uid]) { _homeMap.removeLayer(_hunterMarkers[uid]); delete _hunterMarkers[uid]; }
  });
}

// Fremde Namen (Wolfpack) landen im Pin-HTML → vorher entschärfen
function _mapEsc(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function updateHomeMapPlayer() {
  if (!_homeMapActive || !_homeMap || !S.lat) return;
  if (_homePlayerMarker) _homePlayerMarker.setLatLng([S.lat, S.lon]);
}

// ── Windpfeil am eigenen Standort (home-nav- und Track-Karte) ──
// Zeigt, WOHIN der Wind weht (Wind aus SW → Pfeil nach NO), daneben die
// Geschwindigkeit. Wird von weather.js (_wxTick) alle 100 ms aufgerufen;
// w = null → ausblenden. Die Karte ist immer Norden oben (Leaflet dreht
// nicht) → Bildschirmwinkel = geografischer Winkel minus Kartendrehung.
const WIND_MAP_ROTATION = 0;   // falls die Karte je gedreht wird: hier Grad eintragen
const WIND_R0 = 14;            // Pfeil beginnt knapp außerhalb des blauen Punkts (Radius ~10)
const WIND_R1 = 48;            // Pfeilspitze (konstante Länge 34 px)

function updateHomeWindMarker(w) {
  updateWindMarker('home', _homeMap, _homeMapActive ? w : null);
}

function updateWindMarker(slot, map, w) {
  let st = _windMarkers[slot];
  // Karte neu angelegt → alten Marker vergessen
  if (st && st.map !== map) { st = null; delete _windMarkers[slot]; }
  if (!map) return;
  const ok = w && S.lat && typeof w.from === 'number' && !isNaN(w.from);
  if (!ok) {
    if (st) { map.removeLayer(st.marker); delete _windMarkers[slot]; }
    return;
  }

  const to  = ((w.from + 180 - WIND_MAP_ROTATION) % 360 + 360) % 360;
  const spd = Math.round(w.speed);
  if (!st) {
    st = _windMarkers[slot] = {
      map: map,
      key: '',
      marker: L.marker([S.lat, S.lon], {
        icon: L.divIcon({ html: '', className: 'wx-map-wind', iconSize: [0, 0], iconAnchor: [0, 0] }),
        interactive: false,
        keyboard: false,
        zIndexOffset: -1000,     // blauer Punkt bleibt obenauf
      }).addTo(map),
    };
  } else {
    st.marker.setLatLng([S.lat, S.lon]);
  }

  const key = Math.round(to) + '|' + spd;
  if (key === st.key) return;
  st.key = key;

  // Pfeil zeigt im SVG nach oben und wird um die Mitte (60,60) gedreht.
  // Darunter dieselbe Form dunkel und breiter = dezente Kontur.
  const c = 60, y0 = c - WIND_R0, y1 = c - WIND_R1;
  const shape =
    'M' + c + ' ' + y0 + 'L' + c + ' ' + (y1 + 1) +
    'M' + (c - 8) + ' ' + (y1 + 9) + 'L' + c + ' ' + y1 + 'L' + (c + 8) + ' ' + (y1 + 9);
  const svg =
    '<svg viewBox="0 0 120 120"><g transform="rotate(' + to.toFixed(1) + ' 60 60)" fill="none" ' +
    'stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="' + shape + '" stroke="rgba(0,0,0,0.5)" stroke-width="5.5"/>' +
    '<path d="' + shape + '" stroke="#47e8f4" stroke-width="3"/></g></svg>';

  // Schrift knapp hinter der Spitze, immer waagrecht; je nach Richtung so
  // verschoben, dass sie außen liegt und Pfeil/Punkt nicht überdeckt.
  const rad = to * Math.PI / 180, sx = Math.sin(rad), sy = -Math.cos(rad);
  const r = WIND_R1 + 7;
  const lbl =
    '<div class="wx-map-spd" style="left:' + (r * sx).toFixed(1) + 'px;top:' + (r * sy).toFixed(1) + 'px;' +
    'transform:translate(' + (-50 + 50 * sx).toFixed(0) + '%,' + (-50 + 50 * sy).toFixed(0) + '%)">' +
    spd + ' km/h</div>';

  st.marker.getElement().innerHTML = svg + lbl;
}
