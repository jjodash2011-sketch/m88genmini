/* 유럽 성지순례 2026 — 3D 위성 드론뷰 플라이오버 (MapLibre GL JS) */
(function () {
  'use strict';

  var D = window.PILGRIM_DATA;
  var ERRORS = [];
  window.addEventListener('error', function (e) {
    ERRORS.push(String((e && e.message) || e));
    if (ERRORS.length > 40) ERRORS.shift();
  });

  function $(id) { return document.getElementById(id); }

  if (!D) {
    $('loading').innerHTML = '<p>순례 데이터(data.js)를 불러오지 못했습니다.</p>';
    return;
  }

  var META = D.meta;
  var SPOTS = D.spots;
  var DAYS = D.days;
  var JOURNAL = D.journal || [];
  var LEGS = D.legs;

  var MAPPED = SPOTS.filter(function (s) { return s.onMap; }).sort(function (a, b) { return a.n - b.n; });
  var SPOT_N = {};       // n -> spot
  var SI_BY_N = {};      // n -> index in MAPPED
  var DAY_BY_KEY = {};   // day key -> day
  SPOTS.forEach(function (s) { SPOT_N[s.n] = s; });
  MAPPED.forEach(function (s, i) { SI_BY_N[s.n] = i; });
  DAYS.forEach(function (d) { DAY_BY_KEY[d.key] = d; });

  // ─────────────────────────── 상수 ───────────────────────────
  var DEG = Math.PI / 180;
  var R_EARTH = 6371008.8;

  var ESRI_IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  var ESRI_LABELS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
  var ESRI_TOPO = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}';
  var AWS_DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

  var TERRAIN_EXAG = 1.6;    // 피레네·알프스·칸타브리아 산맥 입체 과장
  var ORBIT_DEG = 20;        // 머무는 동안 천천히 도는 각도

  // 시간 구성(1x 기준)
  var SLIDE_DUR = META.slideSec || 2.3;              // 사진 한 장 머무름 (약 2.3초)
  var STORY_MIN = META.storySecMin || 6;             // 순례기 카드 최소 읽기 시간 (1x)
  var STORY_MAX = META.storySecMax || 14;            // 최대 (1x)
  var STORY_CPC = META.storySecPerChar || 24;        // 글자 수 ÷ 24 초 (6~14초로 클램프)
  var ARRIVE_DUR = 0.5;      // 도착 후 카메라가 멈추는 시간 → 그 뒤 슬라이드가 열림
  var PAUSE_DUR = 0.45;      // 같은 날 권역 안의 짧은 정차
  var FINALE_DUR = 5.6;      // 엔딩 카드 직전 전체 코스 피날레 (1x 기준)
  var FINALE_CAM_MS = 3000;  // 피날레에서 유럽 전체 코스로 부드럽게 줌아웃하는 시간
  var FINALE_PITCH = 12;     // 노선이 한눈에 보이도록 낮춘 시선 각도
  var FINALE_BEARING = -4;

  function spotFile(sp) { return (sp && sp.photo) ? sp.photo : ''; }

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

  LEGS.forEach(function (L) {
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
    var look = Math.max(160, Math.min(2600, L.len * 0.055));
    var d1 = Math.min(L.len, dist + look);
    var a = pointAt(L, dist), b = pointAt(L, d1);
    if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) {
      var d0 = Math.max(0, dist - look);
      a = pointAt(L, d0);
    }
    if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) return null;
    return bearingDeg(a[1], a[0], b[1], b[0]);
  }

  // ─────────────────────────── 하차 그룹 & 타임라인 ───────────────────────────
  // 하차 그룹 = 같은 날(같은 권역). 하차하면 그 날의 사진(최대 10장) 슬라이드 → 신부님 순례기 글 카드 → 다음 날로 이동.
  var GROUPS = [];
  var GROUP_BY_KEY = {};
  (function () {
    var i = 0;
    while (i < MAPPED.length) {
      var d = MAPPED[i].day, j = i;
      while (j + 1 < MAPPED.length && MAPPED[j + 1].day === d) j++;
      var g = { index: GROUPS.length, i0: i, i1: j, key: d, spots: [], slidesStep: -1, storyStep: -1 };
      for (var k = i; k <= j; k++) g.spots.push(k);
      GROUPS.push(g);
      GROUP_BY_KEY[d] = g;
      i = j + 1;
    }
  })();
  var GROUP_OF_SI = [];
  GROUPS.forEach(function (g) {
    g.spots.forEach(function (si, k) { GROUP_OF_SI[si] = g.index; });
    var dd = DAY_BY_KEY[g.key] || {};
    g.day = dd;
    g.photos = (dd.photos && dd.photos.length) ? dd.photos : g.spots.map(function (si) {
      var sp = MAPPED[si];
      return { file: spotFile(sp), time: sp.time, lat: sp.lat, lon: sp.lon, place: sp.place, region: sp.region };
    });
    // 사진이 없는 날(거점)은 빈 슬라이드가 나오지 않도록 걸러낸다 — slides 스텝 길이가 0이 되어 stepAt이 자동으로 건너뛴다
    g.photos = g.photos.filter(function (p) { return p && p.file; });
  });

  function storyDur(g) {
    var s = (g.day && g.day.story) || '';
    return Math.max(STORY_MIN, Math.min(STORY_MAX, s.length / STORY_CPC));
  }

  // 그룹(날짜)의 앵커 스팟 중 좌표가 가장 가까운 인덱스(MAPPED)
  function nearestSpotInGroup(g, p) {
    if (!p || p.lat == null) return g.i0;
    var best = g.i0, bd = Infinity;
    for (var k = 0; k < g.spots.length; k++) {
      var sp = MAPPED[g.spots[k]];
      var d = havM(p.lat, p.lon, sp.lat, sp.lon);
      if (d < bd) { bd = d; best = g.spots[k]; }
    }
    return best;
  }
  // 앵커 스팟 클릭 → 그 스팟에서 가장 가까운 그 날의 사진 순번
  function nearestPhotoIdx(g, sp) {
    var best = 0, bd = Infinity;
    for (var k = 0; k < g.photos.length; k++) {
      var p = g.photos[k];
      var d = (p.lat != null) ? havM(sp.lat, sp.lon, p.lat, p.lon) : Infinity;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  function moveDur(L) {
    if (L.m === 'air') return 8.0;
    if (L.km < 0.5) return 1.8;
    return Math.max(2.5, Math.min(6.5, 2.4 + L.km * 0.012));
  }

  var STEPS = [], STEPS_START = [], TOTAL = 0;
  function pushStep(st, dur) {
    st.dur = dur; st.idx = STEPS.length;
    STEPS.push(st); STEPS_START.push(TOTAL); TOTAL += dur;
    return st;
  }
  GROUPS.forEach(function (g) {
    pushStep({ k: 'arrive', si: g.i0, g: g.index }, ARRIVE_DUR);
    g.slidesStep = pushStep({ k: 'slides', si: g.i0, g: g.index }, g.photos.length * SLIDE_DUR).idx;
    g.storyStep = pushStep({ k: 'story', si: g.i0, g: g.index }, storyDur(g)).idx;
    for (var k = 0; k < g.spots.length - 1; k++) {
      var cur = g.spots[k];
      pushStep({ k: 'move', li: cur }, moveDur(LEGS[cur]));
      pushStep({ k: 'pause', si: cur + 1, g: g.index }, PAUSE_DUR);
    }
    if (g.i1 < MAPPED.length - 1) pushStep({ k: 'move', li: g.i1 }, moveDur(LEGS[g.i1]));
  });
  // 마지막 날 순례기 카드 뒤 → 전체 코스 피날레 → 엔딩(맺음말) 카드
  var FINALE_STEP = pushStep({ k: 'finale' }, FINALE_DUR);

  var KM_TO = [0];
  for (var l0 = 0; l0 < LEGS.length; l0++) KM_TO.push(Math.round((KM_TO[l0] + LEGS[l0].km) * 10) / 10);

  function stepAt(t) {
    var lo = 0, hi = STEPS.length - 1;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (STEPS_START[mid] <= t) lo = mid; else hi = mid - 1; }
    return lo;
  }

  // 머무름 확대 정도 (주변 스팟과의 거리로 도심/외곽 결정)
  var DWELL_ZOOM = MAPPED.map(function (sp, si) {
    var near = Infinity;
    if (si > 0) near = Math.min(near, LEGS[si - 1].km);
    if (si < LEGS.length) near = Math.min(near, LEGS[si].km);
    if (near <= 1.5) return 14.3;
    if (near <= 6) return 13.9;
    if (near <= 25) return 13.3;
    if (near <= 100) return 12.8;
    return 12.4;
  });

  function moveZoom(L) {
    var km = L.km;
    if (L.m === 'air') return 6.3;
    if (km <= 3) return 13.0;
    if (km <= 12) return 12.3;
    if (km <= 40) return 11.3;
    if (km <= 90) return 10.3;
    if (km <= 160) return 9.5;
    if (km <= 240) return 8.8;
    if (km <= 320) return 8.2;
    return 7.7;
  }

  // ─────────────────────────── 사진 모드 ───────────────────────────
  var PHOTO_MODE = META.photoMode === 'local' ? 'local' : 'bundle';
  var localPhotos = {};
  var qs = new URLSearchParams(location.search);
  if (qs.get('local') === '1') PHOTO_MODE = 'local';

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function photoSrc(file) {
    if (!file) return null;
    if (PHOTO_MODE === 'local' && localPhotos[file]) return localPhotos[file];
    return 'photos/' + file;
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
  var elDay = $('hud-day'), elDate = $('hud-date'), elCity = $('hud-city'), elPlace = $('hud-place'), elKm = $('hud-km');
  var btnOverview = $('btnOverview'), btnDays = $('btnDays'), btnMapType = $('btnMapType'), btnList = $('btnList'), btnJournal = $('btnJournal');
  var btnRestart = $('btnRestart'), btnPrev = $('btnPrev'), btnPlay = $('btnPlay'), btnNext = $('btnNext');
  var progressEl = $('progress');
  var speedsEl = $('speeds');
  var backdrop = $('backdrop');
  var sheetDays = $('sheetDays'), sheetList = $('sheetList'), sheetJournal = $('sheetJournal');
  var daysBody = $('daysBody'), listBody = $('listBody'), journalBody = $('journalBody');
  var introEl = $('intro');
  var endingEl = $('ending');
  var finaleEl = $('finale'), finKicker = $('finKicker'), finKm = $('finKm'), finPhotos = $('finPhotos'), finMeta = $('finMeta');
  var lightboxEl = $('lightbox'), lbImg = $('lbImg'), lbTitle = $('lbTitle'), lbSub = $('lbSub'), lbText = $('lbText'), lbClose = $('lbClose');
  var photobar = $('photobar'), photobarText = $('photobarText');
  var dirPick = $('dirPick'), filePick = $('filePick');

  // 슬라이드쇼 오버레이
  var slidesEl = $('slides'), slDay = $('slDay'), slTitle = $('slTitle'), slStage = $('slStage'), slImg = $('slImg');
  var slPlace = $('slPlace'), slMeta = $('slMeta');
  var slDots = $('slDots'), slCount = $('slCount'), slProg = $('slProg');
  var slPrev = $('slPrev'), slPlayBtn = $('slPlayBtn'), slNext = $('slNext'), slClose = $('slClose'), slJr = $('slJr');

  // 순례기 읽기 카드 (2단계)
  var storyEl = $('storyCard'), scMeta = $('scMeta'), scTitle = $('scTitle'), scText = $('scText'), scBody = $('scBody'), scProg = $('scProg');
  var scPrevPhoto = $('scPrevPhoto'), scPlayBtn = $('scPlayBtn'), scNext = $('scNext');

  // TV 전체화면 · 극장(시네마) 모드
  var btnTv = $('btnTv'), cineExit = $('cineExit');
  var slCineDay = $('slCineDay'), slCinePlace = $('slCinePlace'), slCineCount = $('slCineCount');

  if (META.totalKm) $('hud-kmtot').textContent = ' / ' + fmtKm(META.totalKm) + ' km';

  // 피날레 요약 배지 문구 (data.js 값 그대로)
  if (finKicker) finKicker.textContent = (META.daysCount || 14) + '일간의 순례 여정';
  if (finKm) finKm.textContent = '총 ' + fmtKm(META.totalKm) + ' km';
  if (finPhotos) finPhotos.textContent = '사진 ' + (META.photoCount || 0) + '장';
  if (finMeta) finMeta.textContent = (META.daysCount || 14) + '일 · ' + ((META.countries || []).length || 4) + '개국';

  // ─────────────────────────── 지도 ───────────────────────────
  if (!window.maplibregl) {
    elLoading.innerHTML = '<p>MapLibre GL JS 를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.</p>';
    return;
  }

  function emptyFC() { return { type: 'FeatureCollection', features: [] }; }

  var STYLE = {
    version: 8,
    name: 'pilgrimage-3d',
    sources: {
      sat: { type: 'raster', tiles: [ESRI_IMAGERY], tileSize: 256, maxzoom: 19, attribution: 'Esri World Imagery' },
      labels: { type: 'raster', tiles: [ESRI_LABELS], tileSize: 256, maxzoom: 19 },
      topo: { type: 'raster', tiles: [ESRI_TOPO], tileSize: 256, maxzoom: 19 },
      dem: { type: 'raster-dem', tiles: [AWS_DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: 'AWS Terrain Tiles' },
      guide: { type: 'geojson', data: emptyFC() },
      done: { type: 'geojson', data: emptyFC() },
      live: { type: 'geojson', data: emptyFC() }
    },
    sky: {
      'sky-color': '#2f6fa8',
      'sky-horizon-blend': 0.55,
      'horizon-color': '#cfe4f5',
      'horizon-fog-blend': 0.65,
      'fog-color': '#dbe8f2',
      'fog-ground-blend': 0.72,
      'atmosphere-blend': 0.75
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#081320' } },
      { id: 'sat', type: 'raster', source: 'sat' },
      { id: 'topo', type: 'raster', source: 'topo', layout: { visibility: 'none' } },
      { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.9 } },

      // 아직 가지 않은 길 — 반투명 점선 가이드
      { id: 'guide', type: 'line', source: 'guide',
        filter: ['all', ['==', ['get', 'm'], 'road'], ['>=', ['get', 'i'], 0]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-opacity': 0.55, 'line-width': 1.7, 'line-dasharray': [1.6, 1.8] } },
      { id: 'guide-air', type: 'line', source: 'guide',
        filter: ['all', ['==', ['get', 'm'], 'air'], ['>=', ['get', 'i'], 0]],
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
        paint: { 'line-color': '#FFE08A', 'line-width': 3.4, 'line-dasharray': [2, 1.4], 'line-opacity': 1 } },

      // 피날레(전체 코스) 전용 — 28구간 전체를 한눈에 강조 (평소엔 숨김)
      { id: 'fin-glow', type: 'line', source: 'done', filter: ['!=', ['get', 'm'], 'air'],
        layout: { 'visibility': 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ff8a1e', 'line-width': 26, 'line-blur': 16, 'line-opacity': 0.36 } },
      { id: 'fin-core', type: 'line', source: 'done', filter: ['!=', ['get', 'm'], 'air'],
        layout: { 'visibility': 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#FFE08A', 'line-width': 4.4, 'line-opacity': 1 } },
      { id: 'fin-air-glow', type: 'line', source: 'done', filter: ['==', ['get', 'm'], 'air'],
        layout: { 'visibility': 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#6cc4ff', 'line-width': 18, 'line-blur': 12, 'line-opacity': 0.34 } },
      { id: 'fin-air', type: 'line', source: 'done', filter: ['==', ['get', 'm'], 'air'],
        layout: { 'visibility': 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#bfe6ff', 'line-width': 4, 'line-dasharray': [2.2, 1.7], 'line-opacity': 1 } }
    ]
  };

  function overviewZoom() {
    var c = document.getElementById('map');
    var w = c.clientWidth || window.innerWidth;
    var z = Math.log2(Math.max(200, w) * 156543.03 * Math.cos(41.5 * DEG) / (23.4 * 111320)) - 0.32;
    return Math.max(3.3, Math.min(6.6, z));
  }

  var map = new maplibregl.Map({
    container: 'map',
    style: STYLE,
    center: [1.5, 41.6],
    zoom: overviewZoom(),
    pitch: 32,
    bearing: 0,
    maxPitch: 72,
    minZoom: 3,
    maxZoom: 17,
    attributionControl: false,
    fadeDuration: 0,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 2)
  });
  window.__map = map;

  map.on('error', function (e) {
    var m = '';
    try { m = (e && e.error && e.error.message) || String(e.error || e); } catch (x) { m = 'map error'; }
    ERRORS.push('map: ' + m);
    if (ERRORS.length > 40) ERRORS.shift();
  });

  // ─────────────────────────── 마커 ───────────────────────────
  var pins = [];      // { el, mk } per MAPPED index
  var dotEl, dotMk, planeEl, planeInner, planeMk;
  var momentEl, momentMk, momentSi = -1;

  function buildMarkers() {
    var prevCity = null;
    MAPPED.forEach(function (sp, si) {
      var el = document.createElement('button');
      el.type = 'button';
      el.className = 'pin' + (sp.city !== prevCity ? ' haslabel' : '');
      el.setAttribute('aria-label', sp.place);
      el.innerHTML = '<span class="pin-label">' + esc(sp.city) + '</span><span class="pin-dot"></span>';
      el.addEventListener('click', function (ev) { ev.stopPropagation(); goSpot(si); });
      var mk = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([sp.lon, sp.lat]).addTo(map);
      pins.push({ el: el, mk: mk });
      prevCity = sp.city;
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

    momentEl = document.createElement('div');
    momentEl.className = 'moment';
    momentMk = new maplibregl.Marker({ element: momentEl, anchor: 'bottom', offset: [0, -6] });
  }

  // ─────────────────────────── 피날레: 전체 코스 거점 ───────────────────────────
  // 실제 data.js 스팟(n)의 이름과 좌표를 그대로 쓴다. 라벨 방향(pos)은 겹침을 피하려고 정했다.
  var FINALE_HUBS = [
    { n: 2,  label: '로마', pos: 'left' },
    { n: 7,  label: '아시시', pos: 'upleft' },
    { n: 9,  label: '몬세라트 · 바르셀로나', pos: 'down' },
    { n: 14, label: '루르드', pos: 'up' },
    { n: 18, label: '부르고스', pos: 'left' },
    { n: 20, label: '코바동가', pos: 'downright' },
    { n: 21, label: '산티아고', pos: 'up' },
    { n: 25, label: '파티마', pos: 'up' },
    { n: 30, label: '리스본 · 호카곶', pos: 'right' }
  ];
  var finHubs = [];

  function buildFinaleHubs() {
    FINALE_HUBS.forEach(function (h) {
      var sp = SPOT_N[h.n];
      if (!sp) return;
      var el = document.createElement('div');
      el.className = 'fin-hub';
      el.innerHTML = '<span class="fin-ring"></span><span class="fin-dot"></span>' +
        '<span class="fin-label fin-' + h.pos + '">' + esc(h.label) + '</span>';
      var mk = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([sp.lon, sp.lat]).addTo(map);
      finHubs.push(mk);
    });
  }

  // 전체 순례 노선(도로 27 + 항공 1)의 경계
  var FIN_BOUNDS = (function () {
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    LEGS.forEach(function (L) {
      L.coords.forEach(function (c) {
        if (c[0] < b[0]) b[0] = c[0]; if (c[1] < b[1]) b[1] = c[1];
        if (c[0] > b[2]) b[2] = c[0]; if (c[1] > b[3]) b[3] = c[1];
      });
    });
    return [[b[0], b[1]], [b[2], b[3]]];
  })();

  function setPins(visitedUpTo, cur) {
    for (var i = 0; i < pins.length; i++) {
      var el = pins[i].el;
      el.classList.toggle('visited', i <= visitedUpTo);
      el.classList.toggle('current', i === cur);
    }
  }

  function momentHTML(sp) {
    var src = photoSrc(spotFile(sp));
    var img = src
      ? '<img src="' + src + '" alt="' + esc(sp.place) + '">'
      : '<span>사진 없음</span>';
    return '<div class="moment-card">' +
      '<div class="moment-photo' + (src ? '' : ' empty') + '">' + img + '</div>' +
      '<div class="moment-cap">' + esc(sp.place) + '</div>' +
      '<p class="moment-text">' + esc(sp.cap) + '</p>' +
      '<span class="moment-sub">' + sp.monthday + ' ' + sp.wd + ' · ' + sp.time + ' · ' + esc(sp.region) + '</span>' +
      '<div class="moment-btns">' +
        '<button type="button" class="moment-jr" data-jr="' + sp.day + '">📖 순례기</button>' +
        '<button type="button" class="moment-big">⤢ 크게 보기</button>' +
      '</div>' +
      '</div><div class="moment-stem"></div>';
  }

  function showMoment(si) {
    if (momentSi === si) return;
    momentSi = si;
    var sp = MAPPED[si];
    momentEl.innerHTML = momentHTML(sp);
    momentEl.onclick = function (ev) {
      var jb = ev.target && ev.target.closest ? ev.target.closest('.moment-jr') : null;
      if (jb) { ev.stopPropagation(); openJournal(jb.getAttribute('data-jr')); return; }
      var bb = ev.target && ev.target.closest ? ev.target.closest('.moment-big') : null;
      if (bb) { ev.stopPropagation(); setCompact(false); return; }
      openLightbox(sp.n);
    };
    momentMk.setLngLat([sp.lon, sp.lat]).addTo(map);
  }
  function hideMoment() {
    if (momentSi < 0) return;
    momentSi = -1;
    momentMk.remove();
  }

  // ─────────────────────────── 1단계: 큰 슬라이드 오버레이 (사진 최대 10장) ───────────────────────────
  var slideKey = '';

  function showSlides(g, k) {
    var n = g.photos.length;
    if (k < 0) k = 0; if (k > n - 1) k = n - 1;
    var p = g.photos[k];
    var si = nearestSpotInGroup(g, p);
    var sp = MAPPED[si];
    var key = g.index + ':' + k;
    if (slideKey !== key) {
      slideKey = key;
      var src = photoSrc(p.file);
      if (src) {
        slImg.src = src; slImg.alt = p.place || sp.place; slImg.style.display = '';
        slStage.classList.remove('empty');
      } else {
        slImg.removeAttribute('src'); slImg.style.display = 'none';
        slStage.classList.add('empty');
      }
      // Ken Burns 다시 시작
      slImg.style.animation = 'none';
      void slImg.offsetWidth;
      slImg.style.animation = '';

      var day = g.day || {};
      slDay.textContent = 'DAY ' + sp.dayIndex + ' / ' + META.daysCount + ' · ' + sp.monthday + ' ' + sp.wd;
      slTitle.textContent = day.title || sp.city;
      slPlace.textContent = p.place || sp.place;
      slMeta.textContent = sp.monthday + ' ' + sp.wd + ' · ' + (p.time || '') + (p.region ? ' · ' + p.region : '');

      var dh = '';
      for (var i = 0; i < n; i++) dh += '<span class="sl-dot' + (i === k ? ' on' : '') + '"></span>';
      slDots.innerHTML = dh;
      slCount.textContent = (k + 1) + ' / ' + n;
      if (slCineDay) slCineDay.textContent = sp.monthday + ' ' + sp.wd;
      if (slCinePlace) slCinePlace.textContent = p.place || sp.place;
      if (slCineCount) slCineCount.textContent = (k + 1) + '/' + n;

      setPins(si, si);
      updateHudSpot(sp, KM_TO[g.i0]);
    }
    if (!slidesEl.classList.contains('show')) {
      slidesEl.classList.add('show');
      slidesEl.setAttribute('aria-hidden', 'false');
      document.body.classList.add('sl-open');
    }
    updatePlayBtn();
  }

  function hideSlides() {
    if (slideKey === '' && !slidesEl.classList.contains('show')) { document.body.classList.remove('sl-open'); return; }
    slideKey = '';
    slidesEl.classList.remove('show');
    slidesEl.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('sl-open');
  }

  // ─────────────────────────── 2단계: 신부님 순례기 읽기 카드 ───────────────────────────
  var storyKey = '';

  function showStory(g, frac) {
    var day = g.day || {};
    var sp = MAPPED[g.i0];
    var key = 's' + g.index;
    if (storyKey !== key) {
      storyKey = key;
      scMeta.textContent = 'DAY ' + sp.dayIndex + ' / ' + META.daysCount + ' · ' + sp.monthday + ' ' + sp.wd;
      scTitle.textContent = day.placeTitle || day.title || sp.city;
      scText.textContent = day.story || '';
      if (scBody) scBody.scrollTop = 0;
      if (!storyEl.classList.contains('show')) {
        storyEl.classList.add('show');
        storyEl.setAttribute('aria-hidden', 'false');
        document.body.classList.add('st-open');
      }
      updatePlayBtn();
    }
    var w = Math.max(0, Math.min(1, frac)) * 100;
    if (scProg) scProg.style.width = w.toFixed(1) + '%';
  }

  function hideStory() {
    if (storyKey === '' && !storyEl.classList.contains('show')) { document.body.classList.remove('st-open'); return; }
    storyKey = '';
    storyEl.classList.remove('show');
    storyEl.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('st-open');
  }

  // ─────────────────────────── 경로 소스 ───────────────────────────
  var lastDone = -1, lastGuideFrom = -1, lastLiveKey = '';

  function guideFC() {
    return {
      type: 'FeatureCollection',
      features: LEGS.map(function (L) {
        return { type: 'Feature', properties: { i: L.i, m: L.m }, geometry: { type: 'LineString', coordinates: L.coords } };
      })
    };
  }

  function updateDone(n) {
    if (n === lastDone) return;
    if (!map.style) return;
    var src = map.getSource('done');
    if (!src) return;
    lastDone = n;
    var feats = [];
    for (var i = 0; i < n && i < LEGS.length; i++) {
      feats.push({ type: 'Feature', properties: { i: i, m: LEGS[i].m }, geometry: { type: 'LineString', coordinates: LEGS[i].coords } });
    }
    src.setData({ type: 'FeatureCollection', features: feats });
  }

  function setGuideFrom(from) {
    if (from === lastGuideFrom) return;
    if (!map.style) return;
    lastGuideFrom = from;
    map.setFilter('guide', ['all', ['==', ['get', 'm'], 'road'], ['>=', ['get', 'i'], from]]);
    map.setFilter('guide-air', ['all', ['==', ['get', 'm'], 'air'], ['>=', ['get', 'i'], from]]);
  }

  function updateLive(coords, mode) {
    var key = coords ? (mode + ':' + coords.length + ':' + coords[coords.length - 1][0].toFixed(5) + ':' + coords[coords.length - 1][1].toFixed(5)) : '';
    if (key === lastLiveKey) return;
    if (!map.style) return;
    var src = map.getSource('live');
    if (!src) return;
    lastLiveKey = key;
    if (!coords) { src.setData(emptyFC()); return; }
    src.setData({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { m: mode }, geometry: { type: 'LineString', coordinates: coords } }]
    });
  }

  // WebGL 컨텍스트가 잃었다 돌아오면(style.load) 경로 소스를 다시 채운다
  function resyncStyle() {
    try {
      if (!map.style) return;
      var g = map.getSource('guide');
      if (g) g.setData(guideFC());
      lastDone = -1; lastGuideFrom = -1; lastLiveKey = '';
      applyFinaleLayers();
    } catch (e) { ERRORS.push('resync: ' + e); }
  }
  map.on('style.load', resyncStyle);

  // ─────────────────────────── 전체 코스 피날레 ───────────────────────────
  var finaleOn = false;

  function finalePad() {
    var c = map.getContainer();
    var w = c.clientWidth || window.innerWidth, h = c.clientHeight || window.innerHeight;
    if (w >= 900) return { top: Math.round(h * 0.15), bottom: Math.round(h * 0.17), left: Math.round(w * 0.055), right: Math.round(w * 0.055) };
    return { top: Math.round(h * 0.13), bottom: Math.round(h * 0.20), left: 16, right: 16 };
  }

  // MapLibre cameraForBounds는 현재 transform에 걸린 패딩까지 함께 계산하므로,
  // fitBounds와 같은 방식으로 패딩을 0으로 둔 상태에서 여백(pad)만 넘겨 계산한다.
  function finaleTargetCam() {
    var pad = finalePad(), c = null;
    try {
      var cp = map.getPadding();
      if (cp.top || cp.bottom || cp.left || cp.right) map.jumpTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      c = map.cameraForBounds(FIN_BOUNDS, { padding: pad, bearing: FINALE_BEARING, pitch: FINALE_PITCH });
    } catch (e) { c = null; }
    if (!c) c = { center: map.getCenter(), zoom: 4.6 };
    var z = Math.max(3, Math.min(5.8, c.zoom));
    return { center: [c.center.lng, c.center.lat], zoom: z, pitch: FINALE_PITCH, bearing: FINALE_BEARING, pad: pad };
  }

  // snap=true(진행 바 되감기·장면 건너뛰기)면 바로, 평소 재생이면 3초 동안 부드럽게 줌아웃
  function finaleCam(snap) {
    if (!map || !map.style) return;
    var tc = finaleTargetCam();
    cam.zoom = tc.zoom; cam.pitch = tc.pitch; cam.bearing = norm360(tc.bearing); cam.pad = tc.pad.top;
    var o = { center: tc.center, zoom: tc.zoom, pitch: tc.pitch, bearing: tc.bearing, essential: true };
    if (snap) { map.jumpTo(o); return; }
    o.duration = FINALE_CAM_MS;
    o.easing = function (k) { return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
    map.easeTo(o);
  }

  function applyFinaleLayers() {
    if (!map || !map.style) return;
    ['fin-glow', 'fin-core', 'fin-air-glow', 'fin-air'].forEach(function (id) {
      try { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', finaleOn ? 'visible' : 'none'); } catch (e) { }
    });
  }

  function setFinale(on) {
    on = !!on;
    if (on === finaleOn) return;
    finaleOn = on;
    document.body.classList.toggle('finale-on', on);
    if (finaleEl) {
      finaleEl.classList.toggle('show', on);
      finaleEl.setAttribute('aria-hidden', on ? 'false' : 'true');
    }
    applyFinaleLayers();
  }

  // ─────────────────────────── 카메라 상태 ───────────────────────────
  var cam = { zoom: 4.6, pitch: 30, bearing: 0, pad: 0 };
  var orbit0 = MAPPED.map(function () { return null; });
  var t = 0, playing = false, speed = 1, mode = 'intro', curStep = -1, lastTs = 0;
  var needSnap = false, forceSnap = false;
  var lastKm = 0;
  var dragging = false, wasPlayingBeforeDrag = false;
  var slidesCamAcc = 0;

  function zAdj() {
    var w = map.getContainer().clientWidth;
    return Math.max(0, Math.log2(Math.max(300, w) / 460)) * 0.42;
  }
  function padTarget(kind) {
    var h = map.getContainer().clientHeight;
    return kind === 'dwell' ? h * 0.26 : h * 0.215;
  }
  function defaultArrivalBearing(si) {
    if (si <= 0) return -20;
    var b = bearingAt(LEGS[si - 1], LEGS[si - 1].len);
    return b === null ? 0 : b;
  }

  function applyCamera(tc, tz, tp, tb, tpad, snap, dt) {
    if (snap) {
      cam.zoom = tz; cam.pitch = tp; cam.bearing = tb; cam.pad = tpad;
    } else {
      cam.zoom += (tz - cam.zoom) * (1 - Math.exp(-dt / 0.38));
      cam.pitch += (tp - cam.pitch) * (1 - Math.exp(-dt / 0.45));
      cam.bearing = norm360(cam.bearing + angDiff(tb, cam.bearing) * (1 - Math.exp(-dt / 0.55)));
      cam.pad += (tpad - cam.pad) * (1 - Math.exp(-dt / 0.42));
    }
    map.jumpTo({
      center: tc, zoom: cam.zoom, pitch: cam.pitch, bearing: cam.bearing,
      padding: { top: Math.round(cam.pad), bottom: 0, left: 0, right: 0 }
    });
  }

  // ─────────────────────────── 렌더 ───────────────────────────
  function enterStep(idx, step, snap) {
    curStep = idx;
    if (step.k === 'finale') {
      hideMoment(); hideSlides(); hideStory();
      setPins(MAPPED.length - 1, -1);
      updateDone(LEGS.length);
      setGuideFrom(LEGS.length);
      updateLive(null, null);
      dotEl.style.display = 'none';
      planeEl.style.display = 'none';
      setFinale(true);
      finaleCam(snap);
      setText(elDay, '여정 완료');
      setText(elDate, META.period || '4.18 – 5.01');
      setText(elCity, '전체 코스');
      setText(elPlace, (META.daysCount || 14) + '일 · ' + ((META.countries || []).length || 4) + '개국 · 사진 ' + (META.photoCount || 0) + '장');
      setText(elKm, fmtKm(META.totalKm));
      lastKm = META.totalKm;
      return;
    }
    setFinale(false);
    if (step.k === 'move') {
      var li = step.li;
      hideMoment(); hideSlides(); hideStory();
      setPins(li, -1);
      updateDone(li);
      setGuideFrom(li);
      dotEl.style.display = '';
      planeEl.style.display = LEGS[li].m === 'air' ? '' : 'none';
      var p0 = pointAt(LEGS[li], 0);
      dotMk.setLngLat(p0);
      if (LEGS[li].m === 'air') planeMk.setLngLat(p0);
    } else {
      var spi = step.si;
      if (snap) orbit0[spi] = defaultArrivalBearing(spi);
      else if (orbit0[spi] === null) orbit0[spi] = cam.bearing;
      setPins(spi, spi);
      updateDone(spi);
      setGuideFrom(spi);
      updateLive(null, null);
      dotEl.style.display = 'none';
      planeEl.style.display = 'none';
      hideMoment();
      if (step.k === 'slides') hideStory();
      else if (step.k === 'story') hideSlides();
      else { hideSlides(); hideStory(); }
    }
  }

  function renderTimeline(dt) {
    var si = stepAt(t);
    var step = STEPS[si];
    var frac = Math.min(1, Math.max(0, (t - STEPS_START[si]) / step.dur));
    var snap = needSnap || forceSnap;
    if (si !== curStep || snap) enterStep(si, step, snap);
    needSnap = false; forceSnap = false;

    if (step.k === 'finale') {
      // 카메라는 enterStep에서 easeTo/jumpTo로 한 번에 맞춘다 — 전체 코스를 가만히 감상
    } else if (step.k === 'move') {
      var L = LEGS[step.li];
      var p = frac * frac * (3 - 2 * frac);
      var dist = p * L.len;
      var pos = pointAt(L, dist);
      var dip = 0;
      if (L.m === 'air') dip = Math.sin(Math.PI * p) * 0.5;
      else if (L.km > 60) dip = Math.sin(Math.PI * p) * (L.km > 160 ? 0.9 : 0.55);
      var tz2 = moveZoom(L) + zAdj() - dip;
      if (L.m === 'air') tz2 += 2.2 * Math.pow(1 - p, 3);   // 고도에서 천천히 빠졌다가 수평선이 넓어지도록
      var tp2 = L.m === 'air' ? 47 : 60 + (L.km > 60 ? 4 * Math.sin(Math.PI * p) : 0);
      var hd = bearingAt(L, dist);
      var tb2 = hd === null ? cam.bearing : hd;
      applyCamera(pos, tz2, tp2, tb2, padTarget('move'), snap, dt);

      dotMk.setLngLat(pos);
      if (L.m === 'air') {
        planeMk.setLngLat(pos);
        planeInner.style.transform = 'rotate(' + angDiff(tb2, cam.bearing).toFixed(1) + 'deg)';
      }
      updateLive(partialCoords(L, dist), L.m);
      lastKm = KM_TO[step.li] + L.km * p;
      updateHudMove(step, p, lastKm);
    } else if (step.k === 'slides' || step.k === 'story') {
      var g = GROUPS[step.g];
      var sp0 = MAPPED[g.i0];
      if (step.k === 'slides') {
        var n = g.photos.length;
        var k = Math.min(n - 1, Math.floor(frac * n));
        hideMoment();
        hideStory();
        showSlides(g, k);
        var within = frac * n - k;
        if (within < 0) within = 0; if (within > 1) within = 1;
        slProg.style.width = (within * 100).toFixed(1) + '%';
      } else {
        hideSlides();
        showStory(g, frac);
      }
      var tz3 = DWELL_ZOOM[g.i0] + zAdj() * 0.7 + 0.35 * frac;
      var tp3 = 46 - 6 * frac;
      var tb3 = orbit0[g.i0] + ORBIT_DEG * frac;
      // 오버레이가 지도를 덮고 있는 동안은 카메라 갱신을 줄여 배터리·발열을 아낀다
      slidesCamAcc += dt;
      if (snap || slidesCamAcc >= 0.25) {
        slidesCamAcc = 0;
        applyCamera([sp0.lon, sp0.lat], tz3, tp3, tb3, padTarget('dwell'), snap, dt);
      }
      lastKm = KM_TO[g.i0];
      if (step.k === 'story') updateHudSpot(sp0, lastKm);
    } else {   // arrive · pause
      var sp = MAPPED[step.si];
      var tz4 = DWELL_ZOOM[step.si] + zAdj() * 0.7 + 0.3 * frac;
      var tp4 = 46 - 5 * frac;
      var tb4 = orbit0[step.si] + ORBIT_DEG * frac;
      applyCamera([sp.lon, sp.lat], tz4, tp4, tb4, padTarget('dwell'), snap, dt);
      lastKm = KM_TO[step.si];
      updateHudSpot(sp, lastKm);
    }
    updateProgress(t);
  }

  function updateHudSpot(sp, km) {
    setText(elDay, 'DAY ' + sp.dayIndex + ' / ' + META.daysCount);
    setText(elDate, sp.monthday + ' ' + sp.wd);
    setText(elCity, sp.city);
    setText(elPlace, sp.place);
    setText(elKm, fmtKm(km));
  }

  function updateHudMove(step, p, km) {
    var destSi = step.li + 1;
    var L = LEGS[step.li];
    var dest = MAPPED[destSi], src = MAPPED[step.li];
    var cityText, placeText;
    if (L.m === 'air') { cityText = '✈️ 로마 → 바르셀로나'; placeText = '항공 900.3 km · 몬세라트 수도원으로'; }
    else if (src.city === dest.city) { cityText = dest.city; placeText = dest.place; }
    else { cityText = src.city + ' → ' + dest.city; placeText = dest.place; }
    setText(elDay, 'DAY ' + dest.dayIndex + ' / ' + META.daysCount);
    setText(elDate, dest.monthday + ' ' + dest.wd);
    setText(elCity, cityText);
    setText(elPlace, placeText);
    setText(elKm, fmtKm(km));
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

  // ─────────────────────────── 재생 제어 ───────────────────────────
  function resetOrbitFrom(siFrom) {
    for (var i = siFrom; i < orbit0.length; i++) orbit0[i] = null;
  }

  function seek(tNew) {
    t = Math.max(0, Math.min(TOTAL, tNew));
    var si = stepAt(t), step = STEPS[si];
    if (step.k === 'finale') resetOrbitFrom(MAPPED.length);
    else if (step.k === 'move') resetOrbitFrom(step.li + 1);
    else { resetOrbitFrom(step.si); orbit0[step.si] = defaultArrivalBearing(step.si); }
    curStep = -1;
    forceSnap = true;
  }

  function gotoPhoto(g, k) {
    if (!g) return;
    var n = g.photos.length;
    if (k < 0) k = 0;
    if (k > n - 1) k = n - 1;
    hideEnding();
    if (mode === 'overview') { mode = 'timeline'; btnOverview.classList.remove('on'); }
    if (mode === 'intro') return;
    closeSheets();
    seek(STEPS_START[g.slidesStep] + (k + 0.02) * SLIDE_DUR);
  }

  function gotoStory(g) {
    if (!g) return;
    hideEnding();
    if (mode === 'overview') { mode = 'timeline'; btnOverview.classList.remove('on'); }
    if (mode === 'intro') return;
    closeSheets();
    seek(STEPS_START[g.storyStep] + 0.01);
  }

  // 신부님 글 카드가 끝나면 → 3단계: 3D 지도에서 다음 장소로 이동
  function gotoAfterStory(g) {
    if (!g) return;
    if (g.index === GROUPS.length - 1) {
      hideSlides(); hideStory();
      seek(STEPS_START[FINALE_STEP.idx] + 0.01);
      updatePlayBtn();
      return;
    }
    seek(STEPS_START[g.storyStep] + STEPS[g.storyStep].dur + 0.01);
  }

  function goSpot(si) {
    si = Math.max(0, Math.min(MAPPED.length - 1, si));
    var g = GROUPS[GROUP_OF_SI[si]];
    gotoPhoto(g, nearestPhotoIdx(g, MAPPED[si]));
  }

  function curOverlayInfo() {
    var idx = stepAt(t), step = STEPS[idx];
    if (step.k !== 'slides' && step.k !== 'story') return null;
    var g = GROUPS[step.g], n = g.photos.length;
    var frac = (t - STEPS_START[idx]) / step.dur;
    var k = Math.min(n - 1, Math.floor(frac * n));
    return { idx: idx, step: step, g: g, k: k, n: n, kind: step.k };
  }

  function nextSlide() {
    var info = curOverlayInfo();
    if (info) {
      if (info.kind === 'slides') {
        if (info.k < info.n - 1) gotoPhoto(info.g, info.k + 1);
        else gotoStory(info.g);
      } else gotoAfterStory(info.g);
      return;
    }
    var si = stepAt(t), step = STEPS[si];
    if (step.k === 'finale') {
      t = TOTAL; playing = false; updatePlayBtn();
      showEnding();
      return;
    }
    if (step.k === 'move') {
      var destSi = Math.min(MAPPED.length - 1, step.li + 1);
      var gd = GROUPS[GROUP_OF_SI[destSi]];
      if (gd.spots[0] === destSi) gotoPhoto(gd, 0);
      else gotoPhoto(GROUPS[Math.min(GROUPS.length - 1, gd.index + 1)], 0);
      return;
    }
    if (step.k === 'arrive') { gotoPhoto(GROUPS[step.g], 0); return; }
    gotoPhoto(GROUPS[Math.min(GROUPS.length - 1, step.g + 1)], 0);
  }

  function prevSlide() {
    var info = curOverlayInfo();
    if (info) {
      if (info.kind === 'slides') {
        if (info.k > 0) { gotoPhoto(info.g, info.k - 1); return; }
      } else {
        gotoPhoto(info.g, info.n - 1); return;   // 이전 사진 → 그 날 마지막 사진으로
      }
      if (info.g.index > 0) { var pg = GROUPS[info.g.index - 1]; gotoPhoto(pg, pg.photos.length - 1); return; }
      seek(0); return;
    }
    var si = stepAt(t), step = STEPS[si];
    if (step.k === 'finale') { gotoStory(GROUPS[GROUPS.length - 1]); return; }
    var gi;
    if (step.k === 'move') gi = GROUP_OF_SI[Math.min(MAPPED.length - 1, step.li)];
    else gi = step.g;
    if (gi > 0) { var g = GROUPS[gi - 1]; gotoPhoto(g, g.photos.length - 1); }
    else gotoPhoto(GROUPS[0], 0);
  }

  // 🗺 지도로 — 그 날의 사진·글을 건너뛰고 지도(다음 장소 이동)로
  function skipSlides() {
    var info = curOverlayInfo();
    if (!info) { hideSlides(); hideStory(); return; }
    gotoAfterStory(info.g);
  }

  function updatePlayBtn() {
    var on = playing;
    btnPlay.textContent = on ? '⏸' : '▶';
    btnPlay.setAttribute('aria-label', on ? '일시정지' : '재생');
    if (slPlayBtn) slPlayBtn.textContent = on ? '⏸' : '▶';
    if (scPlayBtn) scPlayBtn.textContent = on ? '⏸ 계속' : '▶ 계속';
  }

  function togglePlay() {
    if (mode === 'intro') return;
    hideEnding();
    if (mode === 'overview') {
      mode = 'timeline';
      btnOverview.classList.remove('on');
      needSnap = true;
    }
    if (!playing && t >= TOTAL - 0.01) { t = 0; curStep = -1; needSnap = true; }
    playing = !playing;
    lastTs = 0;
    updatePlayBtn();
    if (playing) bgmPlay(); else bgmStop();   // 클릭·키 핸들러 안에서 곧바로(동기적으로) — rAF 루프를 기다리지 않는다
  }

  function setSpeed(s) {
    speed = s;
    var btns = speedsEl.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', parseFloat(btns[i].getAttribute('data-speed')) === s);
  }

  // ─────────────────────────── 전체 보기 ───────────────────────────
  function showOverview() {
    if (mode === 'intro') return;
    playing = false; updatePlayBtn();
    mode = 'overview';
    setFinale(false);
    hideMoment();
    hideSlides();
    hideStory();
    dotEl.style.display = 'none';
    planeEl.style.display = 'none';
    btnOverview.classList.add('on');
    map.flyTo({
      center: [1.5, 41.6], zoom: overviewZoom(), pitch: 50, bearing: -6,
      padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 1700, essential: true
    });
    setText(elDay, '전체 보기');
    setText(elDate, '4.18 – 5.01');
    setText(elCity, '유럽 성지순례 2026');
    setText(elPlace, '총 ' + fmtKm(META.totalKm) + ' km · 4개국 · ' + (META.photoCount || 0) + '장의 사진');
    setText(elKm, fmtKm(lastKm));
  }

  // ─────────────────────────── 엔딩 ───────────────────────────
  function buildEnding() {
    var hl = (META.highlights || []).map(function (n) {
      var sp = SPOT_N[n];
      if (!sp) return '';
      var src = photoSrc(spotFile(sp));
      return '<button type="button" class="hl" data-n="' + n + '">' +
        (src ? '<img src="' + src + '" alt="" loading="lazy">' : '') +
        '<span>' + esc(sp.city) + '</span></button>';
    }).join('');
    var returnDay = JOURNAL.filter(function (j) { return j.key === '0502'; })[0];
    var photoCount = META.photoCount || 0;
    endingEl.querySelector('.end-card').innerHTML =
      '<p class="end-kicker">여정 완료 · 5.2 귀국</p>' +
      '<h2>유럽 성지순례 2026</h2>' +
      '<p class="end-sub">4.18 – 5.01 · 14일 · 4개국 · 사진 ' + photoCount + '장</p>' +
      '<div class="end-stats">' +
        '<div><b>' + fmtKm(META.totalKm) + '</b><span>총 거리 km</span></div>' +
        '<div><b>' + fmtKm(META.roadKm) + '</b><span>도로 km</span></div>' +
        '<div><b>' + fmtKm(META.airKm) + '</b><span>항공 km</span></div>' +
        '<div><b>' + photoCount + '</b><span>사진</span></div>' +
      '</div>' +
      '<p class="end-note">' + esc(META.airNote || '') + '</p>' +
      '<p class="end-countries">이탈리아 · 프랑스 · 스페인 · 포르투갈</p>' +
      (returnDay
        ? '<div class="end-return"><b>' + returnDay.label + ' ' + returnDay.wd + ' · ' + esc(returnDay.title) + '</b><p>' + esc(returnDay.text) + '</p></div>'
        : '') +
      '<div class="end-high">' + hl + '</div>' +
      '<div class="end-quote"><p>“어디에 하느님이 계시는지, 찾을 필요가 없습니다. 우리 마음 속 아프고 어둡고 병든 자리에 하느님께서 위로하고 치유해주시고자 먼저 와 계실 것입니다.”</p>' +
      '<span>— ' + esc(META.journalSign) + '</span></div>' +
      '<div class="end-btns"><button type="button" id="btnAgain">↻ 다시 보기</button><button type="button" id="btnCloseEnd">닫기</button></div>' +
      '<button type="button" class="end-jr-btn" id="btnEndJournal">📖 순례기 전체 읽기</button>' +
      '<button type="button" class="end-jr-btn end-map-btn" id="btnEndMap">🗺 전체 코스 지도 보기</button>';
  }

  function showEnding() { hideSlides(); hideStory(); endingEl.classList.add('show'); endingEl.setAttribute('aria-hidden', 'false'); document.body.classList.add('end-open'); }
  function hideEnding() { endingEl.classList.remove('show'); endingEl.setAttribute('aria-hidden', 'true'); document.body.classList.remove('end-open'); }

  // 엔딩 카드에서 '전체 코스 지도 보기' — 피날레 장면을 일시정지 상태로 다시 연다
  function showFinaleFromEnding() {
    hideEnding(); closeSheets();
    if (mode === 'intro') return;
    if (mode === 'overview') { mode = 'timeline'; btnOverview.classList.remove('on'); }
    playing = false; updatePlayBtn();
    seek(STEPS_START[FINALE_STEP.idx] + 0.05);
  }

  // ─────────────────────────── 라이트박스 ───────────────────────────
  function openLightbox(n) {
    var sp = SPOT_N[n];
    if (!sp) return;
    var src = photoSrc(spotFile(sp));
    lbImg.setAttribute('data-n', String(n));
    if (src) { lbImg.src = src; lbImg.style.display = ''; }
    else { lbImg.removeAttribute('src'); lbImg.style.display = 'none'; }
    lbTitle.textContent = sp.place;
    lbSub.textContent = sp.monthday + ' ' + sp.wd + ' · ' + sp.time + ' · ' + sp.region;
    lbText.textContent = sp.cap;
    lightboxEl.classList.add('show');
    lightboxEl.setAttribute('aria-hidden', 'false');
  }
  function closeLightbox() {
    lightboxEl.classList.remove('show');
    lightboxEl.setAttribute('aria-hidden', 'true');
  }

  // ─────────────────────────── 시트 ───────────────────────────
  function openSheet(id) {
    closeSheets();
    $(id).classList.add('show');
    backdrop.classList.add('show');
  }
  function closeSheets() {
    [sheetDays, sheetList, sheetJournal].forEach(function (s) { s.classList.remove('show'); });
    backdrop.classList.remove('show');
  }

  function openJournal(dayKey) {
    openSheet('sheetJournal');
    if (dayKey) {
      var el = $('jr-' + dayKey);
      if (el) {
        setTimeout(function () {
          try { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
          catch (e) { journalBody.scrollTop = el.offsetTop; }
        }, 140);
        return;
      }
    }
    journalBody.scrollTop = 0;
  }

  function buildDaysSheet() {
    var html = '';
    DAYS.forEach(function (d) {
      var pc = (d.photos && d.photos.length) ? d.photos.length : 0;
      if (!GROUP_BY_KEY[d.key]) pc = 0;
      html += '<div class="day-card">' +
        '<button type="button" class="day-item" data-day="' + d.key + '">' +
        '<span class="dd">' + d.label + ' ' + d.wd + '</span>' +
        '<span class="dt">' + esc(d.title) + '</span>' +
        '<span class="dn">' + (GROUP_BY_KEY[d.key] ? pc + '장' : '순례기') + '</span></button>' +
        '<p class="day-story" data-jr="' + d.key + '">' + esc(d.story || '') + '</p></div>';
    });
    daysBody.innerHTML = html;
  }

  function buildListSheet() {
    var html = '<button type="button" class="jr-link" data-jr="">📖 김동우 비오로 신부님 순례기 전체 읽기</button>';
    DAYS.forEach(function (d) {
      var g = GROUP_BY_KEY[d.key];
      var photos = (g && g.photos) ? g.photos : [];
      html += '<div class="list-day">' + d.label + ' ' + d.wd + ' · ' + esc(d.title) +
        (photos.length ? '<span class="list-cnt">' + photos.length + '장</span>' : '') + '</div>';
      html += '<p class="day-story" data-jr="' + d.key + '">' + esc(d.story || '') + '</p>';
      if (photos.length) {
        html += '<div class="list-strip">';
        photos.forEach(function (p, k) {
          html += '<button type="button" class="strip-item" data-day="' + d.key + '" data-k="' + k + '" aria-label="' +
            esc((p.place || '') + ' ' + (p.time || '')) + '">' +
            '<img class="th" src="' + photoSrc(p.file) + '" alt="" loading="lazy">' +
            '<span class="st">' + (k + 1) + ' · ' + esc(p.time || '') + '</span></button>';
        });
        html += '</div>';
      }
    });
    listBody.innerHTML = html;
  }

  function buildJournal() {
    var h = '<div class="jr-cover">' +
      '<p class="jr-kicker">순례단 동반 신부 · 김동우 비오로</p>' +
      '<h2>' + esc(META.journalTitle) + '</h2>' +
      '<p class="jr-meta">2026. 4. 18 – 5. 2 · 이탈리아 · 프랑스 · 스페인 · 포르투갈</p></div>';
    JOURNAL.forEach(function (j) {
      h += '<article class="jr-day" id="jr-' + j.key + '">' +
        '<h4><span>' + j.label + ' (' + j.wd + ')</span>' + esc(j.title) + '</h4>' +
        '<p>' + esc(j.text) + '</p></article>';
    });
    h += '<article class="jr-day jr-end" id="jr-closing">' +
      '<h4>맺음말</h4><p>' + esc(META.journalClosing) + '</p>' +
      '<p class="jr-sign">— ' + esc(META.journalSign) + '</p></article>';
    journalBody.innerHTML = h;
  }

  // ─────────────────────────── 사진 (로컬 선택 폴백) ───────────────────────────
  function showPhotoBar(text) {
    if (text) photobarText.textContent = text;
    photobar.classList.add('show');
  }
  function hidePhotoBar() { photobar.classList.remove('show'); }

  var errCount = 0;
  function onImgError(img) {
    if (!img || img.__err) return;
    img.__err = true;
    errCount++;
    if (PHOTO_MODE === 'bundle' && errCount >= 4) {
      PHOTO_MODE = 'local';
      showPhotoBar('사진을 불러오지 못했어요. 기기에서 사진(day01_01.jpg ~ day14_10.jpg)을 골라 주세요.');
      refreshPhotos();
    }
  }
  document.addEventListener('error', function (e) {
    var tgt = e.target;
    if (tgt && tgt.tagName === 'IMG') onImgError(tgt);
  }, true);

  var PHOTO_FILES = {};
  DAYS.forEach(function (d) { (d.photos || []).forEach(function (p) { PHOTO_FILES[p.file] = 1; }); });

  function handlePicked(files) {
    var arr = Array.prototype.slice.call(files || []);
    var imgs = arr.filter(function (f) { return /^image\//i.test(f.type) || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name); });
    if (!imgs.length) return;
    var matched = 0;
    imgs.forEach(function (f) {
      var base = f.name.replace(/\.[^.]+$/, '');
      var key = null;
      if (PHOTO_FILES[f.name]) key = f.name;
      else if (PHOTO_FILES[base + '.jpg']) key = base + '.jpg';
      else {
        var m = /day[_\- ]?(\d{1,2})[_\- ](\d{1,2})/i.exec(base);
        if (m) {
          var k2 = 'day' + pad2(parseInt(m[1], 10)) + '_' + pad2(parseInt(m[2], 10)) + '.jpg';
          if (PHOTO_FILES[k2]) key = k2;
        }
      }
      if (key) { localPhotos[key] = URL.createObjectURL(f); matched++; }
    });
    if (!matched) return;
    PHOTO_MODE = 'local';
    hidePhotoBar();
    refreshPhotos();
  }

  function refreshPhotos() {
    buildDaysSheet();
    buildListSheet();
    buildEnding();
    if (momentSi >= 0) { var si = momentSi; momentSi = -1; showMoment(si); }
    slideKey = ''; storyKey = '';
    if (lightboxEl.classList.contains('show')) {
      var nAttr = lbImg.getAttribute('data-n');
      if (nAttr) {
        var sp = SPOT_N[parseInt(nAttr, 10)];
        var src = sp ? photoSrc(spotFile(sp)) : null;
        if (src) { lbImg.src = src; lbImg.style.display = ''; }
      }
    }
  }

  // ─────────────────────────── 배경음악: 그레고리오 성가 ───────────────────────────
  // 모바일 Chrome/Safari·TV 브라우저는 "사용자 제스처 안에서" 부른 play()만 허용한다.
  // 그래서 재생을 시작하는 모든 클릭·키 핸들러가 rAF 루프를 거치지 않고 bgmPlay()를 곧바로(동기적으로) 부른다.
  var bgmEl = $('bgm'), btnBgm = $('btnBgm');
  var BGM_KEY = 'p3d_grp_bgm_on', BGM_VOL = 0.8, BGM_START_VOL = 0.25, BGM_RAMP_MS = 800, BGM_STOP_MS = 350;
  var bgmOn = true;
  try { bgmOn = localStorage.getItem(BGM_KEY) !== '0'; } catch (e) { }
  var bgmFadeTimer = null, bgmFadeDir = 0, bgmLastPlaying = false, bgmBlocked = false;
  var bgmHintEl = null, bgmHintTimer = null, bgmHintAt = 0;

  function bgmSave() { try { localStorage.setItem(BGM_KEY, bgmOn ? '1' : '0'); } catch (e) { } }
  function bgmSetVol(v) { try { bgmEl.volume = Math.max(0, Math.min(1, v)); } catch (e) { } }
  function bgmSounding() { return !!(bgmEl && !bgmEl.paused && !bgmEl.ended && !bgmEl.muted); }

  // 1줄 토스트 (예: 차단됐을 때 "🔊 화면을 한 번 누르면 성가가 흘러요")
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

  // 버튼 표시는 '의도(bgmOn)'가 아니라 실제 audio 상태(paused·error)에 맞춘다.
  // 소리가 정말 나고 있을 때만 골드 하이라이트(on) — 차단·정지 중에는 절대 켜진 것처럼 보이지 않는다.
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

  function bgmCancelFade() {
    if (bgmFadeTimer) { clearInterval(bgmFadeTimer); bgmFadeTimer = null; }
    bgmFadeDir = 0;
  }
  // dir: +1 페이드인, -1 페이드아웃. 시간 기준(Date.now)이라 타이머가 쓰로틀돼도 늦게라도 목표에 닿는다.
  function bgmFadeTo(target, ms, dir, done) {
    if (!bgmEl) { if (done) done(); return; }
    bgmCancelFade();
    target = Math.max(0, Math.min(1, target));
    if (!ms || ms <= 0) { bgmSetVol(target); if (done) done(); return; }
    var from = bgmEl.volume, t0 = Date.now();
    bgmFadeDir = dir || (target >= from ? 1 : -1);
    bgmFadeTimer = setInterval(function () {
      var p = Math.min(1, (Date.now() - t0) / ms);
      bgmSetVol(from + (target - from) * p);
      if (p >= 1) { clearInterval(bgmFadeTimer); bgmFadeTimer = null; bgmFadeDir = 0; if (done) done(); }
    }, 40);
  }

  // 사용자 제스처(클릭·키·터치) 안에서 '동기적으로' 부른다. 볼륨 0에서 시작하지 않는다!
  function bgmPlay() {
    if (!bgmEl || !bgmOn) return;
    bgmEl.muted = false;
    if (bgmEl.error) { try { bgmEl.load(); } catch (e) { } }        // 이전에 실패했으면 다시 불러온다
    if (bgmEl.paused || bgmEl.ended) {
      if (bgmEl.ended) { try { bgmEl.currentTime = 0; } catch (e) { } }
      if (bgmFadeTimer) bgmCancelFade();
      if (bgmEl.readyState === 0) { try { bgmEl.load(); } catch (e) { } }
      if (!(bgmEl.volume > 0.05)) bgmSetVol(BGM_START_VOL);           // 바로 들리는 0.25에서 시작 → 0.8초 안에 0.8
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
          // 자동재생 차단(NotAllowedError) — 다시 터치하면 bgmGesture가 즉시 재시도한다
          bgmBlocked = true;
          ERRORS.push('bgm blocked: ' + ((err && (err.name || err.message)) || err));
          if (ERRORS.length > 40) ERRORS.shift();
          bgmCancelFade(); bgmSetVol(BGM_START_VOL);
          bgmUpdateBtn(); bgmHint('🔊 화면을 한 번 누르면 성가가 흘러요');
        });
      }
      return;
    }
    // 이미 재생 중 — 페이드아웃 중이었다면 타이머를 즉시 취소하고 볼륨을 되돌린다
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

  // 🔊 성가 버튼: 소리가 나고 있을 때만 끈다. 켜져 있는데 차단돼 조용하면 '끄기'가 아니라 '소리 켜기'를 먼저 한다.
  function bgmToggle() {
    if (bgmOn && bgmSounding()) {
      bgmOn = false; bgmSave(); bgmStop();
    } else {
      if (!bgmOn) { bgmOn = true; bgmSave(); }
      bgmPlay();
    }
    bgmUpdateBtn();
  }
  // 사용자 터치·클릭·키 입력이면 언제든(차단됐던) 성가를 곧바로 다시 재생해 본다.
  function bgmGesture(ev) {
    if (ev && ev.target && ev.target.closest && ev.target.closest('#btnBgm')) return;   // 버튼 자체는 bgmToggle이 처리
    if (!bgmOn || !bgmEl || !playing) return;
    if (bgmEl.paused || bgmEl.volume < BGM_VOL - 0.01) bgmPlay();
  }
  document.addEventListener('pointerdown', bgmGesture, { passive: true });
  document.addEventListener('touchstart', bgmGesture, { passive: true });
  document.addEventListener('click', bgmGesture, { passive: true });
  document.addEventListener('keydown', bgmGesture);
  introEl.addEventListener('click', bgmGesture);
  if (btnBgm) btnBgm.addEventListener('click', function (e) { e.stopPropagation(); bgmToggle(); });
  // 실제 audio 이벤트에 맞춰 버튼 표시를 동기화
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

  // ─────────────────────────── TV 전체화면 · 극장(시네마) 모드 · 컨트롤 자동 숨김 ───────────────────────────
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
        if (pr && pr.catch) pr.catch(function () { });   // iOS Safari 등 미지원·거부돼도 앱 내 극장 모드는 그대로 동작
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

  // ─────────────────────────── 이벤트 연결 ───────────────────────────
  btnPlay.addEventListener('click', togglePlay);
  btnRestart.addEventListener('click', function () {
    hideEnding(); closeSheets();
    if (mode === 'overview') { mode = 'timeline'; btnOverview.classList.remove('on'); }
    if (mode === 'intro') return;
    seek(0); playing = true; lastTs = 0; updatePlayBtn(); bgmPlay();
  });
  btnPrev.addEventListener('click', function () { prevSlide(); });
  btnNext.addEventListener('click', function () { nextSlide(); });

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
    if (mode === 'overview') { mode = 'timeline'; btnOverview.classList.remove('on'); }
    seek(v / 1000 * TOTAL);
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (wasPlayingBeforeDrag && t < TOTAL - 0.01) { playing = true; updatePlayBtn(); bgmPlay(); }
  }
  progressEl.addEventListener('pointerup', endDrag);
  progressEl.addEventListener('pointercancel', endDrag);
  progressEl.addEventListener('change', endDrag);

  btnOverview.addEventListener('click', function () {
    if (mode === 'overview') { togglePlay(); return; }
    showOverview();
  });
  btnDays.addEventListener('click', function () { openSheet('sheetDays'); });
  btnList.addEventListener('click', function () { openSheet('sheetList'); });
  btnJournal.addEventListener('click', function () { openJournal(null); });
  btnMapType.addEventListener('click', function () { setMapMode(mapMode === 'sat' ? 'topo' : 'sat'); });

  backdrop.addEventListener('click', closeSheets);
  document.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', closeSheets); });

  // 슬라이드 오버레이 조작
  slPrev.addEventListener('click', function (e) { e.stopPropagation(); prevSlide(); });
  slNext.addEventListener('click', function (e) { e.stopPropagation(); nextSlide(); });
  slPlayBtn.addEventListener('click', function (e) { e.stopPropagation(); togglePlay(); });
  slClose.addEventListener('click', function (e) { e.stopPropagation(); skipSlides(); });
  slJr.addEventListener('click', function (e) {
    e.stopPropagation();
    var info = curOverlayInfo();
    if (info) gotoStory(info.g);
  });

  // 순례기 읽기 카드 조작
  scPrevPhoto.addEventListener('click', function (e) {
    e.stopPropagation();
    var info = curOverlayInfo();
    if (info) gotoPhoto(info.g, info.n - 1);
  });
  scPlayBtn.addEventListener('click', function (e) { e.stopPropagation(); togglePlay(); });
  scNext.addEventListener('click', function (e) {
    e.stopPropagation();
    var info = curOverlayInfo();
    if (info) gotoAfterStory(info.g);
  });

  daysBody.addEventListener('click', function (e) {
    var jr = e.target.closest ? e.target.closest('[data-jr]') : null;
    if (jr) { openJournal(jr.getAttribute('data-jr')); return; }
    var b = e.target.closest ? e.target.closest('.day-item') : null;
    if (!b) return;
    var g = GROUP_BY_KEY[b.getAttribute('data-day')];
    if (!g) { openJournal(b.getAttribute('data-day')); return; }
    gotoPhoto(g, 0);
  });

  listBody.addEventListener('click', function (e) {
    var jr = e.target.closest ? e.target.closest('[data-jr]') : null;
    if (jr) { openJournal(jr.getAttribute('data-jr') || null); return; }
    var b = e.target.closest ? e.target.closest('.strip-item') : null;
    if (!b) return;
    var g = GROUP_BY_KEY[b.getAttribute('data-day')];
    if (!g) return;
    gotoPhoto(g, parseInt(b.getAttribute('data-k'), 10) || 0);
  });

  endingEl.addEventListener('click', function (e) {
    var hl = e.target.closest ? e.target.closest('.hl') : null;
    if (hl) { openLightbox(parseInt(hl.getAttribute('data-n'), 10)); return; }
    if (e.target.id === 'btnAgain') { hideEnding(); seek(0); playing = true; lastTs = 0; updatePlayBtn(); bgmPlay(); }
    else if (e.target.id === 'btnCloseEnd') { hideEnding(); }
    else if (e.target.id === 'btnEndJournal') { openJournal(null); }
    else if (e.target.id === 'btnEndMap') { showFinaleFromEnding(); }
    else if (e.target === endingEl) { hideEnding(); }
  });

  lbClose.addEventListener('click', closeLightbox);
  lightboxEl.addEventListener('click', function (e) { if (e.target === lightboxEl) closeLightbox(); });
  document.addEventListener('keydown', function (e) {
    var overlayOn = slidesEl.classList.contains('show') || storyEl.classList.contains('show');
    if (e.key === 'Escape') {
      if (document.body.classList.contains('cinema-mode')) { exitCinema(); return; }
      if (lightboxEl.classList.contains('show')) { closeLightbox(); return; }
      if (overlayOn) { skipSlides(); return; }
      closeSheets();
    }
    if (e.key === ' ' && mode === 'timeline' && document.activeElement && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); togglePlay(); }
    if (e.key === 'ArrowRight' && overlayOn) nextSlide();
    if (e.key === 'ArrowLeft' && overlayOn) prevSlide();
  });

  // 사진 로컬 선택
  try { dirPick.setAttribute('webkitdirectory', ''); dirPick.setAttribute('directory', ''); dirPick.multiple = true; } catch (e) { }
  $('btnPickDir').addEventListener('click', function () { dirPick.click(); });
  $('btnPickFiles').addEventListener('click', function () { filePick.click(); });
  dirPick.addEventListener('change', function () { handlePicked(dirPick.files); });
  filePick.addEventListener('change', function () { handlePicked(filePick.files); });
  document.addEventListener('dragover', function (e) { e.preventDefault(); });
  document.addEventListener('drop', function (e) {
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) handlePicked(e.dataTransfer.files);
  });

  // 피날레 도중 화면 크기가 바뀌면(전체화면 전환·회전) 전체 코스가 잘리지 않게 다시 맞춘다
  map.on('resize', function () {
    if (mode === 'timeline' && curStep >= 0 && STEPS[curStep] && STEPS[curStep].k === 'finale') finaleCam(true);
  });

  // 지도 조작하면 재생 일시정지 (jumpTo 로도 발생하는 rotatestart 는 쓰지 않는다)
  map.on('dragstart', pauseByUser);
  map.on('touchzoomstart', pauseByUser);
  window.addEventListener('wheel', pauseByUser, { passive: true });
  function pauseByUser() {
    if (mode === 'timeline' && playing) { playing = false; updatePlayBtn(); }
  }

  // ─────────────────────────── 지도 스타일 전환 ───────────────────────────
  var mapMode = 'sat';
  function setMapMode(m) {
    mapMode = m;
    var topo = m === 'topo';
    try {
      map.setLayoutProperty('sat', 'visibility', topo ? 'none' : 'visible');
      map.setLayoutProperty('labels', 'visibility', topo ? 'none' : 'visible');
      map.setLayoutProperty('topo', 'visibility', topo ? 'visible' : 'none');
    } catch (e) { ERRORS.push('setMapMode: ' + e); }
    var b = btnMapType;
    b.querySelector('.i').textContent = topo ? '🗺️' : '🛰️';
    b.querySelector('.l').textContent = topo ? '지형' : '위성';
    b.classList.toggle('on', topo);
  }

  // ─────────────────────────── 인트로 & 시작 ───────────────────────────
  function flyToFirst() {
    var sp = MAPPED[0];
    var targetZoom = DWELL_ZOOM[0] + zAdj() * 0.7;
    var pad = padTarget('dwell');
    cam.pad = pad;
    map.flyTo({
      center: [sp.lon, sp.lat], zoom: targetZoom, pitch: 46, bearing: -20,
      padding: { top: Math.round(pad), bottom: 0, left: 0, right: 0 },
      duration: 3000, essential: true
    });
    var done = false;
    function arrived() {
      if (done) return; done = true;
      orbit0[0] = -20;
      cam.zoom = targetZoom; cam.pitch = 46; cam.bearing = -20; cam.pad = pad;
      t = 0; mode = 'timeline'; playing = true; lastTs = 0; curStep = -1;
      updatePlayBtn();
      bgmPlay();   // 인트로 뒤 자동 시작 — 사용자 제스처가 없으면 차단될 수 있고, 그때는 첫 터치에 바로 풀린다
    }
    map.once('moveend', arrived);
    setTimeout(arrived, 3600);
  }

  function startIntro() {
    mode = 'intro';
    introEl.classList.add('show');
    introEl.setAttribute('aria-hidden', 'false');
    setTimeout(function () {
      flyToFirst();
      introEl.classList.add('fade');
      setTimeout(function () {
        introEl.classList.remove('show', 'fade');
        introEl.setAttribute('aria-hidden', 'true');
      }, 800);
    }, 1500);
  }

  // ─────────────────────────── 루프 ───────────────────────────
  function loop(ts) {
    requestAnimationFrame(loop);
    if (!lastTs) lastTs = ts;
    var dt = Math.min(0.12, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    if (playing !== bgmLastPlaying) { bgmLastPlaying = playing; bgmSync(); wakeControls(); }
    if (mode !== 'timeline') return;
    if (playing) {
      t += dt * speed;
      if (t >= TOTAL) {
        t = TOTAL; playing = false; updatePlayBtn();
        showEnding();
      }
    }
    try { renderTimeline(dt); } catch (err) { ERRORS.push('render: ' + err); }
  }

  // ─────────────────────────── 부팅 ───────────────────────────
  map.on('load', function () {
    try { map.setTerrain({ source: 'dem', exaggeration: TERRAIN_EXAG }); } catch (e) { ERRORS.push('terrain: ' + e); }
    try {
      map.setSky({
        'sky-color': '#2f6fa8', 'sky-horizon-blend': 0.55, 'horizon-color': '#cfe4f5',
        'horizon-fog-blend': 0.65, 'fog-color': '#dbe8f2', 'fog-ground-blend': 0.72, 'atmosphere-blend': 0.75
      });
    } catch (e2) { ERRORS.push('sky: ' + e2); }

    // 가이드(전체 점선 경로) 채우기
    lastDone = -1; lastGuideFrom = -1; lastLiveKey = '';
    resyncStyle();

    buildMarkers();
    buildFinaleHubs();
    buildDaysSheet();
    buildListSheet();
    buildJournal();
    buildEnding();

    if (PHOTO_MODE === 'local' && !Object.keys(localPhotos).length) {
      showPhotoBar('기기에서 순례 사진(day01_01.jpg ~ day14_10.jpg)을 골라 주세요.');
    }

    setPins(-1, -1);
    elLoading.classList.add('hide');
    setTimeout(function () { elLoading.style.display = 'none'; }, 600);

    setText(elDay, 'DAY 1 / ' + META.daysCount);
    setText(elDate, MAPPED[0].monthday + ' ' + MAPPED[0].wd);
    setText(elCity, MAPPED[0].city);
    setText(elPlace, MAPPED[0].place);

    startIntro();
    requestAnimationFrame(loop);
  });

  // 디버그/검증용 훅
  window.__p3d_grp = {
    state: function () {
      var idx = stepAt(t), stp = STEPS[idx] || {};
      var gcur = (stp.g != null) ? GROUPS[stp.g] : null;
      var st = { mode: mode, playing: playing, t: Math.round(t * 100) / 100, total: Math.round(TOTAL * 100) / 100,
        step: curStep, stepIdx: idx, stepKind: stp.k || '',
        dayKey: gcur ? gcur.key : '', dayTitle: (gcur && gcur.day) ? (gcur.day.placeTitle || gcur.day.title) : '',
        photosInDay: gcur ? gcur.photos.length : 0,
        km: Math.round(lastKm * 10) / 10, zoom: +map.getZoom().toFixed(2), pitch: +map.getPitch().toFixed(1),
        bearing: Math.round(map.getBearing()), center: map.getCenter().toArray().map(function (v) { return +v.toFixed(4); }),
        loaded: map.loaded(), photoMode: PHOTO_MODE,
        slides: slidesEl.classList.contains('show'), slideKey: slideKey, slideCount: slCount.textContent,
        story: storyEl.classList.contains('show'), storyKey: storyKey, storyTitle: scTitle.textContent,
        bgmOn: bgmOn, bgmPaused: bgmEl ? bgmEl.paused : null,
        bgmVolume: bgmEl ? +bgmEl.volume.toFixed(2) : null,
        bgmTime: bgmEl ? +bgmEl.currentTime.toFixed(2) : null,
        bgmSrc: bgmEl ? (bgmEl.currentSrc || bgmEl.getAttribute('src') || '') : '',
        bgmMuted: bgmEl ? bgmEl.muted : null,
        bgmReadyState: bgmEl ? bgmEl.readyState : null,
        bgmBlocked: bgmBlocked,
        bgmError: (bgmEl && bgmEl.error) ? (bgmEl.error.code + ' ' + (bgmEl.error.message || '')) : '',
        finale: finaleOn, finaleShown: finaleEl ? finaleEl.classList.contains('show') : false,
        finaleStepIdx: FINALE_STEP.idx, finaleStart: Math.round(STEPS_START[FINALE_STEP.idx] * 100) / 100, finaleDur: FINALE_DUR,
        finLayers: (function () { try { return map.getLayer('fin-core') ? map.getLayoutProperty('fin-core', 'visibility') : 'missing'; } catch (e) { return 'err'; } })(),
        finHubs: finHubs.length,
        cinema: document.body.classList.contains('cinema-mode'),
        ctrlShow: document.body.classList.contains('ctrl-show'),
        autoHidden: document.body.classList.contains('auto-hidden'),
        cineText: slCineDay ? (slCineDay.textContent + ' · ' + slCinePlace.textContent + ' · ' + slCineCount.textContent) : '',
        errors: ERRORS.slice(-6) };
      try { st.terrain = !!map.getTerrain(); } catch (e) { st.terrain = null; }
      try { st.terrainExag = map.getTerrain() ? map.getTerrain().exaggeration : null; } catch (e2) { }
      return st;
    },
    seek: seek, spot: function (si) { goSpot(si); }, speed: setSpeed,
    play: function () { if (!playing) togglePlay(); }, pause: function () { if (playing) togglePlay(); },
    overview: showOverview, journal: openJournal, lightbox: openLightbox,
    next: nextSlide, prev: prevSlide, skip: skipSlides,
    bgm: bgmToggle, bgmPlay: bgmPlay, bgmStop: bgmStop,
    cinema: enterCinema, exitCinema: exitCinema, wake: wakeControls,
    photo: gotoPhoto, story: gotoStory, afterStory: gotoAfterStory,
    finale: showFinaleFromEnding, finaleStep: FINALE_STEP.idx, finaleAt: STEPS_START[FINALE_STEP.idx], finaleBounds: FIN_BOUNDS,
    hubs: FINALE_HUBS, finHubs: function () { return finHubs; },
    info: curOverlayInfo, groupOf: function (k) { return GROUP_BY_KEY[k]; },
    groups: GROUPS, steps: STEPS, starts: STEPS_START, map: map, data: D
  };
})();
