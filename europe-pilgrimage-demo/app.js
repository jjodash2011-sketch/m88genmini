/* 유럽 성지순례 2026 · 하이라이트 데모 — 3D 위성 드론뷰 (MapLibre GL JS) */
(function () {
  'use strict';

  var D = window.PILGRIM_DEMO;
  var ERRORS = [];
  window.addEventListener('error', function (e) {
    ERRORS.push(String((e && e.message) || e));
    if (ERRORS.length > 40) ERRORS.shift();
  });
  function $(id) { return document.getElementById(id); }

  if (!D) { $('loading').innerHTML = '<p>데이터(data.js)를 불러오지 못했습니다.</p>'; return; }

  var META = D.meta;
  var COURSES = D.courses;
  var LEGS = D.legs;
  var LEG_KM = D.legKmStart;

  // ─────────────────────────── 상수 ───────────────────────────
  var DEG = Math.PI / 180;
  var R_EARTH = 6371008.8;

  var ESRI_IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  var ESRI_LABELS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
  var AWS_DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

  var TERRAIN_EXAG = 1.6;
  var ORBIT_DEG = 14;        // 도착 후 천천히 도는 각도

  // 시간 구성 (1x 기준) — 약 50초 하이라이트
  var SLIDE_DUR = 2.0;       // 사진 한 장 머무름 (장당 2초)
  var ARRIVE_DUR = 0.5;      // 도착 후 3D 지도에 머무는 시간
  var FINALE_DUR = 2.4;      // 마지막 전체 조망 → 엔딩 카드
  var FLY0_DUR = 2.8;        // 첫 도시(로마)로 날아가는 인트로 비행

  // ─────────────────────────── 지오메트리 ───────────────────────────
  function havM(lat1, lon1, lat2, lon2) {
    var p1 = lat1 * DEG, p2 = lat2 * DEG;
    var s1 = Math.sin((p2 - p1) / 2), s2 = Math.sin((lon2 - lon1) * DEG / 2);
    var a = s1 * s1 + Math.cos(p1) * Math.cos(p2) * s2 * s2;
    return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  function bearingDeg(lat1, lon1, lat2, lon2) {
    var p1 = lat1 * DEG, p2 = lat2 * DEG, dl = (lon2 - lon1) * DEG;
    var y = Math.sin(dl) * Math.cos(p2);
    var x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) / DEG + 360) % 360;
  }
  function norm360(a) { return ((a % 360) + 360) % 360; }
  function angDiff(a, b) { return norm360(a - b + 180) - 180; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function smooth(p) { p = clamp(p, 0, 1); return p * p * (3 - 2 * p); }

  var LEG_BY_I = {};
  LEGS.forEach(function (L) {
    LEG_BY_I[L.i] = L;
    var c = L.coords, cum = new Float64Array(c.length), d = 0;
    for (var k = 1; k < c.length; k++) {
      d += havM(c[k - 1][1], c[k - 1][0], c[k][1], c[k][0]);
      cum[k] = d;
    }
    L.cum = cum;
    L.len = d || 1e-6;
  });

  function pointAt(L, dist) {
    var cum = L.cum, n = cum.length;
    if (dist <= 0) return L.coords[0];
    if (dist >= L.len) return L.coords[n - 1];
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (cum[mid] <= dist) lo = mid; else hi = mid; }
    var t = (dist - cum[lo]) / Math.max(1e-9, cum[hi] - cum[lo]);
    return [L.coords[lo][0] + (L.coords[hi][0] - L.coords[lo][0]) * t,
            L.coords[lo][1] + (L.coords[hi][1] - L.coords[lo][1]) * t];
  }

  function partialCoords(L, dist) {
    var cum = L.cum, out = [], k;
    for (k = 0; k < cum.length; k++) { if (cum[k] <= dist) out.push(L.coords[k]); else break; }
    var p = pointAt(L, dist), last = out[out.length - 1];
    if (!last) { out.push(p, L.coords[1] || p); return out; }
    if (last[0] !== p[0] || last[1] !== p[1]) out.push(p);
    if (out.length < 2) out.push(L.coords[Math.min(1, L.coords.length - 1)]);
    return out;
  }

  function bearingAt(L, dist) {
    var look = Math.max(160, Math.min(4200, L.len * 0.055));
    var d1 = Math.min(L.len, dist + look);
    var a = pointAt(L, dist), b = pointAt(L, d1);
    if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) {
      var d0 = Math.max(0, dist - look);
      a = pointAt(L, d0);
    }
    if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) return null;
    return bearingDeg(a[1], a[0], b[1], b[0]);
  }

  // 코스별 이동 경로(이전 앵커 → 이번 앵커, 도로 + 항공)
  COURSES.forEach(function (c) {
    var rl = c.legs.map(function (i) { return LEG_BY_I[i]; });
    var total = 0, starts = [];
    rl.forEach(function (L) { starts.push(total); total += L.len; });
    c.routeLegs = rl;
    c.route = { legs: rl, starts: starts, total: total };
    // 머무름 확대 정도 (인접 구간 거리로 도심/외곽 결정)
    var near = Infinity;
    if (LEG_BY_I[c.anchorSi - 1]) near = Math.min(near, LEG_BY_I[c.anchorSi - 1].km);
    if (LEG_BY_I[c.anchorSi]) near = Math.min(near, LEG_BY_I[c.anchorSi].km);
    c.dwellZoom = near <= 1.5 ? 14.3 : near <= 6 ? 13.9 : near <= 25 ? 13.3 : near <= 100 ? 12.8 : 12.4;
    // 도착 시 카메라 방위 — 들어온 길의 끝 방향
    if (c.num === 1) c.arriveBearing = -20;
    else {
      var L = LEG_BY_I[c.anchorSi - 1];
      var b = bearingAt(L, L.len);
      c.arriveBearing = b === null ? 0 : b;
    }
    c.moveDur = c.num === 1 ? FLY0_DUR : (c.hasAir ? 2.9 : clamp(2.4 + c.km / 350 * 0.6, 2.4, 2.9));
    c.moveZoom = c.hasAir ? 6.5 : (c.km <= 50 ? 11.2 : c.km <= 200 ? 9.3 : c.km <= 450 ? 8.2 : c.km <= 800 ? 7.4 : 6.6);
  });

  function routeAt(c, d) {
    var r = c.route, ls = r.legs;
    if (!ls.length) return null;
    d = clamp(d, 0, r.total - 1e-6);
    var k = 0;
    while (k < ls.length - 1 && d >= r.starts[k + 1]) k++;
    var L = ls[k], local = d - r.starts[k];
    return { leg: L, local: local, frac: local / L.len, pos: pointAt(L, local), bearing: bearingAt(L, local), m: L.m };
  }

  // ─────────────────────────── 타임라인 ───────────────────────────
  var STEPS = [], STARTS = [], TOTAL = 0;
  var MOVE_STEP = [], ARRIVE_STEP = [], SLIDES_STEP = [];
  function pushStep(st, dur) {
    st.dur = dur; st.idx = STEPS.length;
    STEPS.push(st); STARTS.push(TOTAL); TOTAL += dur;
    return st.idx;
  }
  COURSES.forEach(function (c, ci) {
    MOVE_STEP[ci] = pushStep({ k: 'move', ci: ci }, c.moveDur);
    ARRIVE_STEP[ci] = pushStep({ k: 'arrive', ci: ci }, ARRIVE_DUR);
    SLIDES_STEP[ci] = pushStep({ k: 'slides', ci: ci }, c.photos.length * SLIDE_DUR);
  });
  var FINALE_STEP = pushStep({ k: 'finale' }, FINALE_DUR);

  function stepAt(t) {
    var lo = 0, hi = STEPS.length - 1;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (STARTS[mid] <= t) lo = mid; else hi = mid - 1; }
    return lo;
  }

  function durLabel(sec) {
    var s = Math.max(5, Math.round(sec / 5) * 5);
    var m = Math.floor(s / 60), r = s % 60;
    if (m <= 0) return '약 ' + r + '초';
    return '약 ' + m + '분' + (r ? ' ' + r + '초' : '');
  }

  // ─────────────────────────── 유틸 ───────────────────────────
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtKm(x) {
    var s = (Math.round(x * 10) / 10).toFixed(1);
    var p = s.split('.');
    p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return p.join('.');
  }
  function setText(el, s) { if (el && el.__t !== s) { el.textContent = s; el.__t = s; } }

  // ─────────────────────────── DOM ───────────────────────────
  var elLoading = $('loading');
  var elStep = $('hud-step'), elDate = $('hud-date'), elCity = $('hud-city'), elPlace = $('hud-place'), elKm = $('hud-km');
  var btnRestart = $('btnRestart'), btnPrev = $('btnPrev'), btnPlay = $('btnPlay'), btnNext = $('btnNext');
  var progressEl = $('progress'), speedsEl = $('speeds');
  var introEl = $('intro'), btnStart = $('btnStart');
  var endingEl = $('ending');
  var slidesEl = $('slides'), slNum = $('slNum'), slCity = $('slCity'), slDate = $('slDate');
  var slStage = $('slStage'), slImg = $('slImg'), slTitle = $('slTitle'), slCaption = $('slCaption');
  var slDots = $('slDots'), slCount = $('slCount'), slProg = $('slProg');
  var btnTv = $('btnTv'), cineExit = $('cineExit');

  $('hud-kmtot').textContent = ' / ' + fmtKm(META.totalKm) + ' km';
  btnStart.textContent = '▶ 데모 시작 (' + durLabel(TOTAL) + ')';

  // ─────────────────────────── 지도 ───────────────────────────
  if (!window.maplibregl) {
    elLoading.innerHTML = '<p>MapLibre GL JS 를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.</p>';
    return;
  }
  function emptyFC() { return { type: 'FeatureCollection', features: [] }; }

  var STYLE = {
    version: 8,
    name: 'pilgrimage-demo',
    sources: {
      sat: { type: 'raster', tiles: [ESRI_IMAGERY], tileSize: 256, maxzoom: 19, attribution: 'Esri World Imagery' },
      labels: { type: 'raster', tiles: [ESRI_LABELS], tileSize: 256, maxzoom: 19 },
      dem: { type: 'raster-dem', tiles: [AWS_DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: 'AWS Terrain Tiles' },
      guide: { type: 'geojson', data: emptyFC() },
      done: { type: 'geojson', data: emptyFC() },
      live: { type: 'geojson', data: emptyFC() }
    },
    sky: {
      'sky-color': '#2f6fa8', 'sky-horizon-blend': 0.55, 'horizon-color': '#cfe4f5',
      'horizon-fog-blend': 0.65, 'fog-color': '#dbe8f2', 'fog-ground-blend': 0.72, 'atmosphere-blend': 0.75
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#081320' } },
      { id: 'sat', type: 'raster', source: 'sat' },
      { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.9 } },
      // 아직 가지 않은 길 — 반투명 점선 가이드
      { id: 'guide', type: 'line', source: 'guide', filter: ['all', ['==', ['get', 'm'], 'road'], ['>=', ['get', 'i'], 0]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-opacity': 0.5, 'line-width': 1.7, 'line-dasharray': [1.6, 1.8] } },
      { id: 'guide-air', type: 'line', source: 'guide', filter: ['all', ['==', ['get', 'm'], 'air'], ['>=', ['get', 'i'], 0]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#a8dcff', 'line-opacity': 0.8, 'line-width': 2.2, 'line-dasharray': [1.3, 1.9] } },
      // 간 길(도로) — 금빛 발광
      { id: 'done-glow', type: 'line', source: 'done', filter: ['!=', ['get', 'm'], 'air'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ff8a1e', 'line-width': 22, 'line-blur': 14, 'line-opacity': 0.32 } },
      { id: 'done-mid', type: 'line', source: 'done', filter: ['!=', ['get', 'm'], 'air'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffb02e', 'line-width': 9, 'line-blur': 3, 'line-opacity': 0.55 } },
      { id: 'done-core', type: 'line', source: 'done', filter: ['!=', ['get', 'm'], 'air'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#FFD166', 'line-width': 3.4, 'line-opacity': 1 } },
      // 간 길(항공) — 점선 아크
      { id: 'done-air-glow', type: 'line', source: 'done', filter: ['==', ['get', 'm'], 'air'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffb02e', 'line-width': 16, 'line-blur': 10, 'line-opacity': 0.3 } },
      { id: 'done-air', type: 'line', source: 'done', filter: ['==', ['get', 'm'], 'air'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#FFD166', 'line-width': 3.2, 'line-dasharray': [2, 1.6], 'line-opacity': 1 } },
      // 지금 가는 길 — 실시간
      { id: 'live-glow', type: 'line', source: 'live', filter: ['!=', ['get', 'm'], 'air'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ff8a1e', 'line-width': 24, 'line-blur': 14, 'line-opacity': 0.36 } },
      { id: 'live-mid', type: 'line', source: 'live', filter: ['!=', ['get', 'm'], 'air'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffb02e', 'line-width': 10, 'line-blur': 3, 'line-opacity': 0.6 } },
      { id: 'live-core', type: 'line', source: 'live', filter: ['!=', ['get', 'm'], 'air'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#FFE08A', 'line-width': 3.8, 'line-opacity': 1 } },
      { id: 'live-air', type: 'line', source: 'live', filter: ['==', ['get', 'm'], 'air'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#FFE08A', 'line-width': 3.4, 'line-dasharray': [2, 1.4], 'line-opacity': 1 } }
    ]
  };

  var OV_BOUNDS = [[-11.2, 37.4], [14.3, 44.3]];
  var OV_PITCH = 30;
  function overviewCam(pitch) {
    var el = $('map');
    var w = el.clientWidth || window.innerWidth, h = el.clientHeight || window.innerHeight;
    var pad = { top: Math.round(h * 0.17), bottom: Math.round(h * 0.16), left: 24, right: 90 };
    try {
      var c = map.cameraForBounds(OV_BOUNDS, { padding: pad, bearing: 0, pitch: pitch == null ? OV_PITCH : pitch });
      if (c && c.center && isFinite(c.zoom)) return { center: [c.center.lng, c.center.lat], zoom: c.zoom };
    } catch (e) { }
    var dx = (OV_BOUNDS[1][0] - OV_BOUNDS[0][0]) / 360;
    var zx = Math.log2((0.78 * w) / (dx * 256));
    return { center: [1.5, 41.0], zoom: Math.max(3.2, Math.min(6.4, zx)) };
  }

  var ov = { center: [1.5, 41.0], zoom: 4.9 };
  var map = new maplibregl.Map({
    container: 'map', style: STYLE,
    center: ov.center, zoom: ov.zoom, pitch: OV_PITCH, bearing: -6,
    maxPitch: 72, minZoom: 3, maxZoom: 16.5,
    attributionControl: false, fadeDuration: 0,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 2)
  });
  window.__map = map;

  var CTX_LOST = 0;
  map.on('webglcontextlost', function () { CTX_LOST++; });
  map.on('error', function (e) {
    var m = '';
    try { m = (e && e.error && e.error.message) || String(e.error || e); } catch (x) { m = 'map error'; }
    ERRORS.push('map: ' + m);
    if (ERRORS.length > 40) ERRORS.shift();
  });

  // ─────────────────────────── 마커 ───────────────────────────
  var pins = [], dotEl, dotMk, planeEl, planeInner, planeMk;

  function buildMarkers() {
    COURSES.forEach(function (c, ci) {
      var el = document.createElement('button');
      el.type = 'button';
      el.className = 'pin future';
      el.setAttribute('aria-label', '코스 ' + c.num + ' ' + c.city);
      el.innerHTML = '<span class="pin-label">' + esc(c.short || c.city) + '</span><span class="pin-dot">' + c.num + '</span>';
      el.addEventListener('click', function (ev) { ev.stopPropagation(); gotoCourse(ci); });
      var mk = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(c.anchor).addTo(map);
      pins.push({ el: el, mk: mk });
    });
    dotEl = document.createElement('div');
    dotEl.className = 'dot';
    dotEl.style.display = 'none';
    dotMk = new maplibregl.Marker({ element: dotEl, anchor: 'center' }).setLngLat([0, 0]).addTo(map);

    planeEl = document.createElement('div');
    planeEl.className = 'plane';
    planeEl.innerHTML = '<span>✈️</span>';
    planeEl.style.display = 'none';
    planeInner = planeEl.firstChild;
    planeMk = new maplibregl.Marker({ element: planeEl, anchor: 'center' }).setLngLat([0, 0]).addTo(map);
  }

  function setPins(visitedUpTo, cur) {
    for (var i = 0; i < pins.length; i++) {
      var el = pins[i].el;
      el.classList.toggle('visited', i <= visitedUpTo);
      el.classList.toggle('current', i === cur);
      el.classList.toggle('future', i > visitedUpTo && i !== cur);
    }
  }

  // ─────────────────────────── 경로 소스 ───────────────────────────
  var lastDoneCount = -1, lastGuideFrom = -1, lastLiveKey = '';

  function updateRoute(doneCount) {
    if (doneCount === lastDoneCount) return;
    if (!map.style) return;
    if (!map.getSource('done') || !map.getSource('guide')) return;
    lastDoneCount = doneCount;
    var doneF = [], guideF = [];
    LEGS.forEach(function (L, k) {
      var f = { type: 'Feature', properties: { i: L.i, m: L.m }, geometry: { type: 'LineString', coordinates: L.coords } };
      if (k < doneCount) doneF.push(f); else guideF.push(f);
    });
    map.getSource('done').setData({ type: 'FeatureCollection', features: doneF });
    map.getSource('guide').setData({ type: 'FeatureCollection', features: guideF });
  }

  function liveFeatures(c, d) {
    var r = c.route, feats = [], acc = 0;
    for (var k = 0; k < r.legs.length; k++) {
      var L = r.legs[k];
      if (acc >= d) break;
      var local = Math.min(d - acc, L.len);
      var coords = local >= L.len - 0.01 ? L.coords : partialCoords(L, local);
      if (coords && coords.length >= 2) {
        feats.push({ type: 'Feature', properties: { m: L.m }, geometry: { type: 'LineString', coordinates: coords } });
      }
      acc += L.len;
    }
    return feats;
  }
  function updateLive(c, d) {
    if (!map.style) return;
    if (!map.getSource('live')) return;
    var feats = (c && d != null) ? liveFeatures(c, d) : [];
    var key = feats.map(function (f) {
      var cc = f.geometry.coordinates, last = cc[cc.length - 1];
      return f.properties.m + ':' + cc.length + ':' + last[0].toFixed(5) + ':' + last[1].toFixed(5);
    }).join('|');
    if (key === lastLiveKey) return;
    lastLiveKey = key;
    map.getSource('live').setData({ type: 'FeatureCollection', features: feats });
  }

  function resyncStyle() {
    try {
      if (!map.style) return;
      lastDoneCount = -1; lastLiveKey = '';
      if (map.getSource('done')) {
        var doneF = LEGS.map(function (L) {
          return { type: 'Feature', properties: { i: L.i, m: L.m }, geometry: { type: 'LineString', coordinates: L.coords } };
        });
        map.getSource('guide').setData({ type: 'FeatureCollection', features: doneF });
        map.getSource('done').setData(emptyFC());
        lastDoneCount = 0;
        curStep = -1;   // 다음 프레임에서 현재 단계를 다시 그려 경로(완료/가이드/실시간)를 복원한다
      }
    } catch (e) { ERRORS.push('resync: ' + e); }
  }
  map.on('style.load', resyncStyle);

  // ─────────────────────────── 카메라 ───────────────────────────
  var cam = { zoom: ov.zoom, pitch: 34, bearing: -6, padT: 0, padB: 0 };
  var t = 0, playing = false, speed = 1, mode = 'intro', curStep = -1, lastTs = 0;
  var needSnap = true, lastKm = 0;
  var dragging = false, wasPlayingBeforeDrag = false;

  function zAdj() {
    var w = map.getContainer().clientWidth;
    return Math.max(0, Math.log2(Math.max(300, w) / 460)) * 0.42;
  }
  function pads(kind) {
    var h = map.getContainer().clientHeight;
    return kind === 'dwell' ? { t: h * 0.05, b: h * 0.14 } : { t: h * 0.06, b: h * 0.16 };
  }

  function applyCam(center, tz, tp, tb, pad, snap, dt) {
    if (snap) {
      cam.zoom = tz; cam.pitch = tp; cam.bearing = tb; cam.padT = pad.t; cam.padB = pad.b;
    } else {
      cam.zoom += (tz - cam.zoom) * (1 - Math.exp(-dt / 0.45));
      cam.pitch += (tp - cam.pitch) * (1 - Math.exp(-dt / 0.5));
      cam.bearing = norm360(cam.bearing + angDiff(tb, cam.bearing) * (1 - Math.exp(-dt / 0.6)));
      cam.padT += (pad.t - cam.padT) * (1 - Math.exp(-dt / 0.45));
      cam.padB += (pad.b - cam.padB) * (1 - Math.exp(-dt / 0.45));
    }
    map.jumpTo({
      center: center, zoom: cam.zoom, pitch: cam.pitch, bearing: cam.bearing,
      padding: { top: Math.round(cam.padT), bottom: Math.round(cam.padB), left: 0, right: 0 }
    });
  }

  // ─────────────────────────── 슬라이드 ───────────────────────────
  var slideKey = '';
  function showSlide(c, k) {
    var p = c.photos[k], n = c.photos.length;
    var key = c.key + ':' + k;
    if (slideKey !== key) {
      slideKey = key;
      slImg.src = 'photos/' + p.file;
      slImg.alt = p.title;
      slImg.classList.remove('kb-in', 'kb-out');
      void slImg.offsetWidth;
      slImg.classList.add(k % 2 === 0 ? 'kb-in' : 'kb-out');
      slNum.textContent = '코스 ' + c.num + ' / ' + COURSES.length;
      slCity.textContent = c.city;
      slDate.textContent = c.dates;
      slTitle.textContent = p.title;
      slCaption.textContent = p.caption;
      var dh = '';
      for (var i = 0; i < n; i++) dh += '<span class="sl-dot' + (i === k ? ' on' : '') + '"></span>';
      slDots.innerHTML = dh;
      slCount.textContent = (k + 1) + ' / ' + n;
    }
    if (!slidesEl.classList.contains('show')) {
      slidesEl.classList.add('show');
      slidesEl.setAttribute('aria-hidden', 'false');
      document.body.classList.add('sl-open');
    }
  }
  function hideSlides() {
    if (!slidesEl.classList.contains('show')) { document.body.classList.remove('sl-open'); return; }
    slideKey = '';
    slidesEl.classList.remove('show');
    slidesEl.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('sl-open');
  }

  // ─────────────────────────── HUD ───────────────────────────
  function hudSpot(c) {
    setText(elStep, '코스 ' + c.num + ' / ' + COURSES.length);
    setText(elDate, c.dates);
    setText(elCity, c.city);
    setText(elPlace, c.anchorPlace);
    setText(elKm, fmtKm(c.kmAt));
  }
  function hudMove(c, km) {
    setText(elStep, '코스 ' + c.num + ' / ' + COURSES.length);
    setText(elDate, c.dates);
    if (c.num === 1) {
      setText(elCity, c.city);
      setText(elPlace, c.anchorPlace);
    } else {
      var prev = COURSES[c.num - 2];
      setText(elCity, (c.hasAir ? '✈️ ' : '') + prev.anchorCity + ' → ' + c.anchorCity);
      setText(elPlace, c.anchorPlace);
    }
    setText(elKm, fmtKm(km));
  }
  function hudFinale() {
    setText(elStep, '완주 · ' + COURSES.length + '개 코스');
    setText(elDate, '4.18 – 5.01');
    setText(elCity, '유럽 성지순례 2026');
    setText(elPlace, '총 ' + fmtKm(META.totalKm) + ' km · 4개국 · 사진 ' + META.photoCount + '장');
    setText(elKm, fmtKm(META.totalKm));
  }

  function updateProgress(tt) {
    if (dragging) return;
    var v = Math.round(tt / TOTAL * 1000);
    if (progressEl.__v !== v) {
      progressEl.__v = v;
      progressEl.value = String(v);
      progressEl.style.setProperty('--p', (v / 10) + '%');
    }
  }

  // ─────────────────────────── 렌더 ───────────────────────────
  function enterStep(idx, st, snap) {
    curStep = idx;
    if (st.k === 'move') {
      hideSlides(); hideEnding();
      var c = COURSES[st.ci];
      setPins(st.ci - 1, -1);
      updateRoute(c.legFrom);
      updateLive(null);
      planeEl.style.display = 'none';
      if (c.num === 1) {
        dotEl.style.display = 'none';
      } else {
        dotEl.style.display = '';
        var r0 = routeAt(c, 0);
        dotMk.setLngLat(r0.pos);
      }
    } else if (st.k === 'arrive' || st.k === 'slides') {
      var cc = COURSES[st.ci];
      setPins(st.ci, st.ci);
      updateRoute(cc.legTo);
      updateLive(null);
      dotEl.style.display = 'none';
      planeEl.style.display = 'none';
      if (st.k === 'slides') {
        // 슬라이드 중에는 지도 카메라를 앵커에 고정
        applyCam(cc.anchor, cc.dwellZoom + zAdj() * 0.6, 46,
          cc.arriveBearing + ORBIT_DEG, pads('dwell'), true, 0.016);
      } else {
        hideSlides();
      }
    } else if (st.k === 'finale') {
      hideSlides();
      updateRoute(LEGS.length);
      updateLive(null);
      dotEl.style.display = 'none';
      planeEl.style.display = 'none';
      setPins(COURSES.length - 1, -1);
    }
  }

  function renderTimeline(dt) {
    var si = stepAt(t);
    var st = STEPS[si];
    var frac = clamp((t - STARTS[si]) / st.dur, 0, 1);
    var snap = needSnap;
    if (si !== curStep || snap) enterStep(si, st, snap);
    needSnap = false;

    if (st.k === 'move') {
      var c = COURSES[st.ci];
      var padM = pads('move');
      if (c.num === 1) {
        // 로마 상공으로 내려앉는 도착 비행 (인트로가 걷히며 3D 지도에 착지)
        var e = smooth(frac);
        var z0 = c.dwellZoom - 2.8 + zAdj() * 0.25;
        var z1 = c.dwellZoom + zAdj() * 0.6;
        applyCam(c.anchor, z0 + (z1 - z0) * e, 30 + 22 * e, c.arriveBearing - 34 + 34 * e, padM, snap, dt);
        lastKm = c.kmAt;
        hudMove(c, lastKm);
      } else {
        var p = smooth(frac);
        var d = p * c.route.total;
        var rp = routeAt(c, d);
        var dip = 0;
        if (rp.m === 'air') dip = Math.sin(Math.PI * p) * 0.5;
        else if (c.km > 60) dip = Math.sin(Math.PI * p) * (c.km > 160 ? 0.9 : 0.55);
        var tz = c.moveZoom + zAdj() - dip;
        if (c.hasAir) tz += 1.0 * Math.pow(1 - p, 3);
        var tp = rp.m === 'air' ? 48 : 60 + (c.km > 60 ? 4 * Math.sin(Math.PI * p) : 0);
        var tb = rp.bearing === null ? cam.bearing : rp.bearing;
        applyCam(rp.pos, tz, tp, tb, padM, snap, dt);
        dotMk.setLngLat(rp.pos);
        if (rp.m === 'air') {
          planeEl.style.display = '';
          planeMk.setLngLat(rp.pos);
          planeInner.style.transform = 'rotate(' + angDiff(tb, cam.bearing).toFixed(1) + 'deg)';
        } else {
          planeEl.style.display = 'none';
        }
        updateLive(c, d);
        lastKm = LEG_KM[rp.leg.i] + rp.leg.km * rp.frac;
        hudMove(c, lastKm);
      }
    } else if (st.k === 'arrive') {
      var ca = COURSES[st.ci];
      var pz = ca.dwellZoom + zAdj() * 0.6 + 0.25 * frac;
      var pt = 52 - 6 * frac;
      var pb = ca.arriveBearing + ORBIT_DEG * frac;
      applyCam(ca.anchor, pz, pt, pb, pads('dwell'), snap, dt);
      lastKm = ca.kmAt;
      hudSpot(ca);
    } else if (st.k === 'slides') {
      var cs = COURSES[st.ci];
      var n = cs.photos.length;
      var k = Math.min(n - 1, Math.floor(frac * n));
      var within = frac * n - k;
      showSlide(cs, k);
      slProg.style.width = (clamp(within, 0, 1) * 100).toFixed(1) + '%';
      lastKm = cs.kmAt;
      if (st.ci === COURSES.length - 1 && frac >= 0.999) hideSlides();
      hudSpot(cs);
    } else { // finale — 전체 경로 조망으로 빠르게 물러난 뒤 골든 루트를 잠시 비춘다
      var p2 = clamp(frac / 0.62, 0, 1);
      var e2 = 1 - Math.pow(1 - p2, 3);
      var o2 = overviewCam(OV_PITCH);
      var last = COURSES[COURSES.length - 1];
      var zA = last.dwellZoom + zAdj() * 0.6;
      var tz2 = zA + (o2.zoom - zA) * e2;
      var center2 = [last.anchor[0] + (o2.center[0] - last.anchor[0]) * e2, last.anchor[1] + (o2.center[1] - last.anchor[1]) * e2];
      applyCam(center2, tz2, 46 + (OV_PITCH - 46) * e2, (last.arriveBearing + 40) + angDiff(-6, last.arriveBearing + 40) * e2, { t: 0, b: 0 }, snap, dt);
      hudFinale();
    }
    updateProgress(t);
  }

  // ─────────────────────────── 재생 제어 ───────────────────────────
  function seek(tNew) {
    t = clamp(tNew, 0, TOTAL - 0.02);
    curStep = -1;
    needSnap = true;
  }

  function currentCourse() {
    var si = stepAt(t), st = STEPS[si];
    if (st.k === 'finale') return COURSES.length;
    return st.ci;
  }

  function gotoCourse(ci) {
    if (mode === 'intro') return;
    hideEnding();
    if (ci < 0) { seek(0); return; }
    if (ci >= COURSES.length) {
      t = TOTAL; playing = false; updatePlayBtn(); hideSlides();
      buildEnding(); showEnding();
      return;
    }
    seek(STARTS[MOVE_STEP[ci]] + 0.001);
  }

  function updatePlayBtn() {
    btnPlay.textContent = playing ? '⏸' : '▶';
    btnPlay.setAttribute('aria-label', playing ? '일시정지' : '재생');
  }

  function togglePlay() {
    if (mode !== 'timeline') return;
    hideEnding();
    if (!playing && t >= TOTAL - 0.02) { t = 0; curStep = -1; needSnap = true; }
    playing = !playing;
    lastTs = 0;
    updatePlayBtn();
    if (playing) bgmPlay(); else bgmStop();
  }

  function setSpeed(s) {
    speed = s;
    var btns = speedsEl.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', parseFloat(btns[i].getAttribute('data-speed')) === s);
  }

  // ─────────────────────────── 엔딩 ───────────────────────────
  function buildEnding() {
    var rows = COURSES.map(function (c) {
      return '<div><span class="n">' + c.num + '</span><span class="d">' + esc(c.dates) + '</span><span class="c">' + esc(c.city) + '</span></div>';
    }).join('');
    endingEl.querySelector('.end-card').innerHTML =
      '<p class="end-kicker">여정 완료 · 5.2 귀국</p>' +
      '<h2>유럽 성지순례 2026</h2>' +
      '<p class="end-sub">4.18 – 5.01 · 14일 · 4개국 · ' + COURSES.length + '개 코스 · 사진 ' + META.photoCount + '장</p>' +
      '<div class="end-stats">' +
        '<div><b>' + fmtKm(META.totalKm) + '</b><span>총 거리 km</span></div>' +
        '<div><b>' + fmtKm(META.roadKm) + '</b><span>도로 km</span></div>' +
        '<div><b>' + fmtKm(META.airKm) + '</b><span>항공 km</span></div>' +
        '<div><b>' + META.photoCount + '</b><span>사진</span></div>' +
      '</div>' +
      '<div class="end-route">' + rows + '</div>' +
      '<p class="end-note">' + esc(META.airNote || '') + '</p>' +
      '<div class="end-btns"><button type="button" id="btnAgain">🔄 다시 보기</button><button type="button" id="btnClose">닫기</button></div>' +
      '<a class="end-full" href="../europe-pilgrimage-3d/">전체 버전 (3D 위성 지도 · 순례기) 보기 ›</a>';
  }
  function showEnding() { hideSlides(); endingEl.classList.add('show'); endingEl.setAttribute('aria-hidden', 'false'); }
  function hideEnding() { endingEl.classList.remove('show'); endingEl.setAttribute('aria-hidden', 'true'); }

  // ─────────────────────────── 배경음악: 그레고리오 성가 ───────────────────────────
  // 사용자 제스처(클릭·키) 핸들러 안에서 audio.play()를 동기적으로 부른다.
  var bgmEl = $('bgm'), btnBgm = $('btnBgm');
  var BGM_KEY = 'pdemo_bgm_on', BGM_VOL = 0.8, BGM_START_VOL = 0.25, BGM_RAMP_MS = 800, BGM_STOP_MS = 350;
  var bgmOn = true;
  try { bgmOn = localStorage.getItem(BGM_KEY) !== '0'; } catch (e) { }
  var bgmFadeTimer = null, bgmFadeDir = 0, bgmLastPlaying = false, bgmBlocked = false;
  var bgmHintEl = null, bgmHintTimer = null, bgmHintAt = 0;

  function bgmSave() { try { localStorage.setItem(BGM_KEY, bgmOn ? '1' : '0'); } catch (e) { } }
  function bgmSetVol(v) { try { bgmEl.volume = clamp(v, 0, 1); } catch (e) { } }
  function bgmSounding() { return !!(bgmEl && !bgmEl.paused && !bgmEl.ended && !bgmEl.muted); }

  function bgmHint(text, force) {
    var now = Date.now();
    if (!force && now - bgmHintAt < 4000) return;
    bgmHintAt = now;
    if (!bgmHintEl) {
      bgmHintEl = document.createElement('div');
      bgmHintEl.id = 'bgmHint';
      bgmHintEl.setAttribute('role', 'status');
      bgmHintEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(bgmHintEl);
    }
    bgmHintEl.textContent = text;
    bgmHintEl.classList.add('show');
    if (bgmHintTimer) clearTimeout(bgmHintTimer);
    bgmHintTimer = setTimeout(function () { bgmHintEl.classList.remove('show'); bgmHintTimer = null; }, 3600);
  }

  function bgmUpdateBtn() {
    if (!btnBgm) return;
    var sounding = bgmOn && bgmSounding();
    var err = !!(bgmEl && bgmEl.error);
    btnBgm.classList.toggle('on', sounding);
    btnBgm.classList.toggle('wait', bgmOn && !sounding && !err);
    btnBgm.classList.toggle('err', bgmOn && err);
    btnBgm.setAttribute('aria-pressed', sounding ? 'true' : 'false');
    btnBgm.setAttribute('aria-label', sounding ? '그레고리오 성가 끄기' : (bgmOn ? '그레고리오 성가 다시 재생' : '그레고리오 성가 켜기'));
    var i = btnBgm.querySelector('.i'), l = btnBgm.querySelector('.l');
    if (i) i.textContent = sounding ? '🔊' : (bgmOn && err ? '⚠️' : '🔇');
    if (l) l.textContent = '성가';
  }

  function bgmCancelFade() { if (bgmFadeTimer) { clearInterval(bgmFadeTimer); bgmFadeTimer = null; } bgmFadeDir = 0; }
  function bgmFadeTo(target, ms, dir, done) {
    if (!bgmEl) { if (done) done(); return; }
    bgmCancelFade();
    target = clamp(target, 0, 1);
    if (!ms || ms <= 0) { bgmSetVol(target); if (done) done(); return; }
    var from = bgmEl.volume, t0 = Date.now();
    bgmFadeDir = dir || (target >= from ? 1 : -1);
    bgmFadeTimer = setInterval(function () {
      var p = Math.min(1, (Date.now() - t0) / ms);
      bgmSetVol(from + (target - from) * p);
      if (p >= 1) { clearInterval(bgmFadeTimer); bgmFadeTimer = null; bgmFadeDir = 0; if (done) done(); }
    }, 40);
  }

  function bgmPlay() {
    if (!bgmEl || !bgmOn) return;
    bgmEl.muted = false;
    if (bgmEl.error) { try { bgmEl.load(); } catch (e) { } }
    if (bgmEl.paused || bgmEl.ended) {
      if (bgmEl.ended) { try { bgmEl.currentTime = 0; } catch (e) { } }
      if (bgmFadeTimer) bgmCancelFade();
      if (bgmEl.readyState === 0) { try { bgmEl.load(); } catch (e) { } }
      if (!(bgmEl.volume > 0.05)) bgmSetVol(BGM_START_VOL);
      var p = null;
      try { p = bgmEl.play(); } catch (e) {
        bgmBlocked = true; ERRORS.push('bgm play: ' + e);
        bgmUpdateBtn(); bgmHint('🔊 화면을 한 번 누르면 성가가 흘러요'); return;
      }
      bgmUpdateBtn();
      bgmFadeTo(BGM_VOL, BGM_RAMP_MS, 1);
      if (p && typeof p.then === 'function') {
        p.then(function () {
          bgmBlocked = false; bgmUpdateBtn();
          if (!bgmEl.paused && bgmEl.volume < BGM_VOL - 0.01) bgmFadeTo(BGM_VOL, 200, 1);
        }).catch(function (err) {
          bgmBlocked = true;
          ERRORS.push('bgm blocked: ' + ((err && (err.name || err.message)) || err));
          if (ERRORS.length > 40) ERRORS.shift();
          bgmCancelFade(); bgmSetVol(BGM_START_VOL);
          bgmUpdateBtn(); bgmHint('🔊 화면을 한 번 누르면 성가가 흘러요');
        });
      }
      return;
    }
    bgmBlocked = false;
    if (bgmFadeDir < 0) { bgmCancelFade(); bgmSetVol(BGM_VOL); }
    else if (bgmEl.volume < BGM_VOL - 0.01) bgmFadeTo(BGM_VOL, 500, 1);
    bgmUpdateBtn();
  }
  function bgmStop() {
    if (!bgmEl) return;
    if (bgmEl.paused) { bgmCancelFade(); bgmUpdateBtn(); return; }
    bgmFadeTo(0, BGM_STOP_MS, -1, function () { try { bgmEl.pause(); } catch (e) { } bgmUpdateBtn(); });
  }
  function bgmSync() { if (bgmOn && playing) bgmPlay(); else bgmStop(); }

  function bgmToggle() {
    if (bgmOn && bgmSounding()) {
      bgmOn = false; bgmSave(); bgmStop();
    } else {
      if (!bgmOn) { bgmOn = true; bgmSave(); }
      bgmPlay();
    }
    bgmUpdateBtn();
  }
  function bgmGesture(ev) {
    if (ev && ev.target && ev.target.closest && ev.target.closest('#btnBgm')) return;
    if (!bgmOn || !bgmEl || !playing) return;
    if (bgmEl.paused || bgmEl.volume < BGM_VOL - 0.01) bgmPlay();
  }
  document.addEventListener('pointerdown', bgmGesture, { passive: true });
  document.addEventListener('touchstart', bgmGesture, { passive: true });
  document.addEventListener('click', bgmGesture, { passive: true });
  document.addEventListener('keydown', bgmGesture);
  if (btnBgm) btnBgm.addEventListener('click', function (e) { e.stopPropagation(); bgmToggle(); });
  if (bgmEl) {
    ['play', 'playing', 'pause', 'ended', 'emptied', 'loadeddata', 'canplay', 'stalled'].forEach(function (ev) {
      bgmEl.addEventListener(ev, function () { bgmUpdateBtn(); });
    });
    bgmEl.addEventListener('error', function () {
      var er = bgmEl.error;
      ERRORS.push('bgm error: ' + (er ? (er.code + ' ' + (er.message || '')) : 'unknown'));
      if (ERRORS.length > 40) ERRORS.shift();
      bgmBlocked = false; bgmCancelFade();
      bgmUpdateBtn(); bgmHint('⚠️ 성가 음원을 불러오지 못했어요', true);
    });
  }
  bgmUpdateBtn();

  // ─────────────────────────── TV 전체화면 · 극장 모드 · 컨트롤 자동 숨김 ───────────────────────────
  var idleTimer = null, lastWake = 0;
  function isCinema() { return document.body.classList.contains('cinema-mode'); }
  function scheduleIdleHide() {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (isCinema()) {
      idleTimer = setTimeout(function () { document.body.classList.remove('ctrl-show'); idleTimer = null; }, 3500);
    } else if (mode === 'timeline' && playing) {
      idleTimer = setTimeout(function () { document.body.classList.add('auto-hidden'); idleTimer = null; }, 4000);
    }
  }
  function wakeControls() {
    document.body.classList.add('ctrl-show');
    document.body.classList.remove('auto-hidden');
    scheduleIdleHide();
  }
  function enterCinema() {
    document.body.classList.add('cinema-mode');
    document.body.classList.remove('auto-hidden');
    try {
      var de = document.documentElement;
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        var pr = de.requestFullscreen ? de.requestFullscreen({ navigationUI: 'hide' }) : (de.webkitRequestFullscreen ? de.webkitRequestFullscreen() : null);
        if (pr && pr.catch) pr.catch(function () { });
      }
    } catch (e) { }
    wakeControls();
  }
  function exitCinema() {
    document.body.classList.remove('cinema-mode', 'ctrl-show');
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        var pr = document.exitFullscreen(); if (pr && pr.catch) pr.catch(function () { });
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch (e) { }
    wakeControls();
  }
  function onFsChange() {
    if (!document.fullscreenElement && !document.webkitFullscreenElement && isCinema()) exitCinema();
  }
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  if (btnTv) btnTv.addEventListener('click', function (e) { e.stopPropagation(); if (isCinema()) exitCinema(); else enterCinema(); });
  if (cineExit) cineExit.addEventListener('click', function (e) { e.stopPropagation(); exitCinema(); });
  document.addEventListener('pointerdown', wakeControls, { passive: true });
  document.addEventListener('touchstart', wakeControls, { passive: true });
  document.addEventListener('mousemove', function () {
    var now = Date.now();
    if (now - lastWake < 250) return;
    lastWake = now;
    wakeControls();
  }, { passive: true });
  document.addEventListener('keydown', wakeControls);

  // ─────────────────────────── 시작 · 이벤트 연결 ───────────────────────────
  function startDemo() {
    if (mode !== 'intro') return;
    mode = 'timeline';
    document.body.classList.remove('in-intro');
    introEl.classList.add('fade');
    introEl.classList.remove('show');
    introEl.setAttribute('aria-hidden', 'true');
    setTimeout(function () { introEl.style.display = 'none'; }, 700);
    t = 0; curStep = -1; needSnap = true; playing = true; lastTs = 0;
    updatePlayBtn();
    bgmPlay();   // 사용자 클릭 핸들러 안에서 곧바로(동기적으로) 호출
    wakeControls();
  }
  btnStart.addEventListener('click', startDemo);

  btnPlay.addEventListener('click', togglePlay);
  btnRestart.addEventListener('click', function () {
    hideEnding();
    if (mode === 'intro') return;
    seek(0); playing = true; lastTs = 0; updatePlayBtn(); bgmPlay();
  });
  btnPrev.addEventListener('click', function () { gotoCourse(currentCourse() - 1); });
  btnNext.addEventListener('click', function () { gotoCourse(currentCourse() + 1); });

  speedsEl.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-speed]') : null;
    if (b) setSpeed(parseFloat(b.getAttribute('data-speed')));
  });

  progressEl.addEventListener('pointerdown', function () {
    dragging = true; wasPlayingBeforeDrag = playing;
    if (playing) { playing = false; updatePlayBtn(); }
  });
  progressEl.addEventListener('input', function () {
    var v = parseInt(progressEl.value, 10);
    progressEl.style.setProperty('--p', (v / 10) + '%');
    hideEnding();
    seek(v / 1000 * TOTAL);
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (wasPlayingBeforeDrag && t < TOTAL - 0.02) { playing = true; updatePlayBtn(); bgmPlay(); }
  }
  progressEl.addEventListener('pointerup', endDrag);
  progressEl.addEventListener('pointercancel', endDrag);
  progressEl.addEventListener('change', endDrag);

  endingEl.addEventListener('click', function (e) {
    if (e.target.id === 'btnAgain') {
      hideEnding(); t = 0; curStep = -1; needSnap = true; playing = true; lastTs = 0; updatePlayBtn(); bgmPlay();
    } else if (e.target.id === 'btnClose') {
      hideEnding();
    } else if (e.target === endingEl) {
      hideEnding();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (mode === 'intro' && (e.key === ' ' || e.key === 'Enter') && document.activeElement !== btnStart) { e.preventDefault(); startDemo(); return; }
    if (e.key === 'Escape') {
      if (document.body.classList.contains('cinema-mode')) { exitCinema(); return; }
      if (endingEl.classList.contains('show')) { hideEnding(); return; }
    }
    if (e.key === ' ' && mode === 'timeline' && document.activeElement && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'BUTTON') { e.preventDefault(); togglePlay(); }
    if (e.key === 'ArrowRight' && mode === 'timeline') gotoCourse(currentCourse() + 1);
    if (e.key === 'ArrowLeft' && mode === 'timeline') gotoCourse(currentCourse() - 1);
  });

  // 지도 조작하면 재생 일시정지
  map.on('dragstart', pauseByUser);
  map.on('touchzoomstart', pauseByUser);
  function pauseByUser() {
    if (mode === 'timeline' && playing) { playing = false; updatePlayBtn(); }
  }

  // ─────────────────────────── 인트로 · 부팅 ───────────────────────────
  var introPhase = 0;

  function loop(ts) {
    requestAnimationFrame(loop);
    if (!lastTs) lastTs = ts;
    var dt = Math.min(0.2, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    if (playing !== bgmLastPlaying) { bgmLastPlaying = playing; bgmSync(); wakeControls(); }
    if (mode === 'intro') {
      // 인트로 화면 뒤로 전체 경로 조망이 천천히 좌우로 흔들린다
      if (map.style) {
        try {
          introPhase += dt * 0.12;
          var o = overviewCam(OV_PITCH);
          map.jumpTo({ center: o.center, zoom: o.zoom, pitch: OV_PITCH, bearing: -6 + 9 * Math.sin(introPhase) });
        } catch (e) { }
      }
      return;
    }
    if (mode !== 'timeline') return;
    if (playing) {
      t += dt * speed;
      if (t >= TOTAL) {
        t = TOTAL; playing = false; updatePlayBtn();
        buildEnding(); showEnding();
      }
    }
    try { renderTimeline(dt); } catch (err) { ERRORS.push('render: ' + err); }
  }

  map.on('load', function () {
    try { map.setTerrain({ source: 'dem', exaggeration: TERRAIN_EXAG }); } catch (e) { ERRORS.push('terrain: ' + e); }
    try {
      map.setSky({
        'sky-color': '#2f6fa8', 'sky-horizon-blend': 0.55, 'horizon-color': '#cfe4f5',
        'horizon-fog-blend': 0.65, 'fog-color': '#dbe8f2', 'fog-ground-blend': 0.72, 'atmosphere-blend': 0.75
      });
    } catch (e2) { ERRORS.push('sky: ' + e2); }

    resyncStyle();
    buildMarkers();
    buildEnding();
    setPins(-1, -1);

    // 사진 미리 불러오기 (슬라이드 전환 끊김 방지)
    COURSES.forEach(function (c) { c.photos.forEach(function (p) { var im = new Image(); im.src = 'photos/' + p.file; }); });

    elLoading.classList.add('hide');
    setTimeout(function () { elLoading.style.display = 'none'; }, 600);

    cam.zoom = overviewCam(OV_PITCH).zoom; cam.pitch = OV_PITCH; cam.bearing = -6;
    setText(elStep, '코스 1 / ' + COURSES.length);
    setText(elDate, COURSES[0].dates);
    setText(elCity, COURSES[0].city);
    setText(elPlace, COURSES[0].anchorPlace);
    setText(elKm, fmtKm(COURSES[0].kmAt));

    mode = 'intro';
    document.body.classList.add('in-intro');
    introEl.classList.add('show');
    introEl.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(loop);
  });

  // 디버그/검증용 훅
  window.__pdemo = {
    state: function () {
      var idx = stepAt(t), stp = STEPS[idx] || {};
      var c = (stp.ci != null) ? COURSES[stp.ci] : null;
      var st = {
        mode: mode, playing: playing, t: Math.round(t * 100) / 100, total: Math.round(TOTAL * 100) / 100,
        speed: speed, step: curStep, stepIdx: idx, stepKind: stp.k || '',
        course: c ? c.num : 0, courseCity: c ? c.city : '',
        km: Math.round(lastKm * 10) / 10,
        zoom: +map.getZoom().toFixed(2), pitch: +map.getPitch().toFixed(1), bearing: Math.round(map.getBearing()),
        center: map.getCenter().toArray().map(function (v) { return +v.toFixed(4); }),
        loaded: map.loaded(),
        slides: slidesEl.classList.contains('show'), slideKey: slideKey, slideCount: slCount.textContent, slideTitle: slTitle.textContent,
        slideSrc: slImg.getAttribute('src') || '',
        hudStep: elStep.textContent, hudCity: elCity.textContent, hudKm: elKm.textContent,
        bgmOn: bgmOn, bgmPaused: bgmEl ? bgmEl.paused : null, bgmVolume: bgmEl ? +bgmEl.volume.toFixed(2) : null,
        bgmTime: bgmEl ? +bgmEl.currentTime.toFixed(2) : null, bgmBlocked: bgmBlocked,
        bgmError: (bgmEl && bgmEl.error) ? (bgmEl.error.code + ' ' + (bgmEl.error.message || '')) : '',
        cinema: document.body.classList.contains('cinema-mode'), ctrlShow: document.body.classList.contains('ctrl-show'),
        autoHidden: document.body.classList.contains('auto-hidden'),
        intro: introEl.classList.contains('show'), ending: endingEl.classList.contains('show'),
        btnBgm: btnBgm.querySelector('.i').textContent, ctxLost: CTX_LOST,
        errors: ERRORS.slice(-8)
      };
      try { st.terrain = !!map.getTerrain(); st.terrainExag = map.getTerrain() ? map.getTerrain().exaggeration : null; } catch (e) { }
      return st;
    },
    start: startDemo, seek: seek, play: function () { if (!playing) togglePlay(); }, pause: function () { if (playing) togglePlay(); },
    speed: setSpeed, next: function () { gotoCourse(currentCourse() + 1); }, prev: function () { gotoCourse(currentCourse() - 1); },
    course: gotoCourse, bgm: bgmToggle, cinema: enterCinema, exitCinema: exitCinema, wake: wakeControls,
    steps: STEPS, starts: STARTS, courses: COURSES, legs: LEGS, map: map, data: D,
    durLabel: durLabel(TOTAL)
  };
})();
