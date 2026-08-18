(() => {
  const FOV_DEG = 82;
  const MAX_RENDER_DISTANCE_M = Number(window.MARKER_RADIUS_METERS || 1200);
  const DEMO_POSITION = { lat: 35.448977, lng: 139.564211, accuracy: 3 };
  // Some WebView / wearable environments report DeviceOrientation alpha in the opposite
  // direction from a compass heading. Keep the third-person map on the raw heading
  // because it has been verified, but invert only the first-person HUD projection by default.
  const FIRST_PERSON_HEADING_INVERTED = window.FIRST_PERSON_HEADING_INVERTED !== false;
  // Ray-Ban DeviceOrientation has shown the same sign issue in the 3rd-person map as the 1st-person HUD.
  // Keep these tunable from config.js so it can be flipped without editing app.js.
  const THIRD_PERSON_HEADING_INVERTED = window.THIRD_PERSON_HEADING_INVERTED !== false;
  // 3人称は顔の向きだけで方向を示す。左右入力による手動回転は使わない。

  const state = {
    position: null,
    usingDemoPosition: false,
    heading: 0,
    selectedIndex: 0,
    firstSelectedIndex: 0,
    thirdSelectedIndex: 0,
    detailOpen: false,
    reviewChoice: 'checked',
    detailFocus: 'checked',
    busy: false,
    imuStarted: false,
    appStarted: false,
    appStarting: false,
    selectionPulseTimer: null,
    markers: Array.isArray(window.MARKERS) ? [...window.MARKERS] : [],
    markerMetrics: [],
    geoWatchId: null,
    lastGpsAt: null,
    dataSource: 'local',
    postLayer: 'normal',
    emergencyActive: false,
    emergencyId: '',
    dataLoadedAt: null,
    viewMode: 'first',
    leaflet: {
      map: null,
      userMarker: null,
      headingLine: null,
      markerLayer: null,
      initialized: false,
      tileLoaded: 0,
      tileError: 0,
      lastError: '',
      plainInitialized: false,
      plainTileLoaded: 0,
      plainTileError: 0
    },
    thirdPersonYaw: 0,
    gps: {
      permission: 'unknown',
      lastError: '-',
      lastSuccessMs: 0,
      lastMovedM: 0,
      updates: 0,
      started: false
    },
    renderQueued: false,
    lastRenderMs: 0,
    thirdMarkerNodes: new Map(),
    lastThirdMapRenderKey: '',
    focusZone: 'space'
  };

  const els = {
    markerLayer: document.getElementById('markerLayer'),
    radar: document.getElementById('radar'),
    mode: document.getElementById('mode'),
    compass: document.getElementById('compass'),
    permissionBtn: document.getElementById('permissionBtn'),
    detailPanel: document.getElementById('detailPanel'),
    closeDetail: document.getElementById('closeDetail'),
    detailTitle: document.getElementById('detailTitle'),
    detailImage: document.getElementById('detailImage'),
    detailImageLink: document.getElementById('detailImageLink'),
    detailDistance: document.getElementById('detailDistance'),
    detailBody: document.getElementById('detailBody'),
    detailSource: document.getElementById('detailSource'),
    reviewActions: document.getElementById('reviewActions'),
    approveMarker: document.getElementById('approveMarker'),
    rejectMarker: document.getElementById('rejectMarker'),
    reviewMessage: document.getElementById('reviewMessage'),
    loadingOverlay: document.getElementById('loadingOverlay'),
    loadingTitle: document.getElementById('loadingTitle'),
    loadingMessage: document.getElementById('loadingMessage'),
    startupGate: document.getElementById('startupGate'),
    startupPermissionBtn: document.getElementById('startupPermissionBtn'),
    startupError: document.getElementById('startupError'),
    modeToggleBtn: document.getElementById('modeToggleBtn'),
    thirdPersonMap: document.getElementById('thirdPersonMap'),
    mapMarkerLayer: document.getElementById('mapMarkerLayer'),
    mapUser: document.getElementById('mapUser'),
    mapLegend: document.getElementById('mapLegend'),
    mapSelectedTitle: document.getElementById('mapSelectedTitle'),
    baseMap: document.getElementById('baseMap'),
    debugPanel: document.getElementById('debugPanel'),
    selectionPulse: document.getElementById('selectionPulse'),
    interactionHint: document.getElementById('interactionHint'),
    spaceFocus: document.getElementById('spaceFocus'),
    hud: document.querySelector('.hud')
  };

  function toRad(deg) { return deg * Math.PI / 180; }
  function toDeg(rad) { return rad * 180 / Math.PI; }
  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
  function normalizeDeg(deg) { return ((deg % 360) + 360) % 360; }
  function signedAngleDiff(target, current) { return ((target - current + 540) % 360) - 180; }
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function distanceMeters(a, b) {
    const R = 6371000;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function bearingDeg(a, b) {
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const dLng = toRad(b.lng - a.lng);
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return normalizeDeg(toDeg(Math.atan2(y, x)));
  }

  function formatDistance(m) {
    if (!Number.isFinite(m)) return 'GPS待機中';
    return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
  }

  function updateHeaderStatus() {
    const modeLabel = state.viewMode === 'third' ? '3人称' : '1人称';
    const locationLabel = state.position
      ? `${state.position.lat.toFixed(6)}, ${state.position.lng.toFixed(6)}`
      : '取得中';
    els.mode.textContent = `${modeLabel} ・ 現在地: ${locationLabel}`;
  }

  function setMode(text) {
    state.systemMessage = String(text || '');
    updateHeaderStatus();
    updateDebug();
  }

  function showLoading(title, message = 'そのままお待ちください') {
    state.busy = true;
    els.loadingTitle.textContent = title;
    els.loadingMessage.textContent = message;
    els.loadingOverlay.hidden = false;
  }

  function hideLoading() {
    state.busy = false;
    els.loadingOverlay.hidden = true;
  }

  function getActiveSelectedIndex() {
    return state.viewMode === 'third' ? state.thirdSelectedIndex : state.firstSelectedIndex;
  }

  function setActiveSelectedIndex(index) {
    const len = state.markers.length || 1;
    const normalized = ((index % len) + len) % len;
    if (state.viewMode === 'third') state.thirdSelectedIndex = normalized;
    else state.firstSelectedIndex = normalized;
    state.selectedIndex = normalized;
  }

  function syncLegacySelectedIndex() {
    state.selectedIndex = getActiveSelectedIndex();
  }

  const FOCUS_ORDER = ['space', 'permission', 'mode'];

  function focusLabel(zone = state.focusZone) {
    if (zone === 'permission') return 'GPS/IMU許可';
    if (zone === 'mode') return state.viewMode === 'third' ? '1人称HUDへ' : '3人称マップへ';
    return '視界中央';
  }

  function setFocusZone(zone, options = {}) {
    if (!FOCUS_ORDER.includes(zone)) zone = 'space';
    state.focusZone = zone;
    els.hud?.classList.toggle('focus-space', zone === 'space');
    els.hud?.classList.toggle('focus-permission', zone === 'permission');
    els.hud?.classList.toggle('focus-mode', zone === 'mode');
    els.spaceFocus?.classList.toggle('is-focused', zone === 'space');
    els.permissionBtn?.classList.toggle('is-focused', zone === 'permission');
    els.modeToggleBtn?.classList.toggle('is-focused', zone === 'mode');
    if (!options.silent) pulseSelection(focusLabel(zone), zone === 'space' ? 'focus' : 'mode');
    updateInteractionHint();
    updateDebug();
  }

  function moveFocus(delta) {
    const current = Math.max(0, FOCUS_ORDER.indexOf(state.focusZone));
    const next = clamp(current + delta, 0, FOCUS_ORDER.length - 1);
    setFocusZone(FOCUS_ORDER[next]);
  }

  async function activateFocusedControl() {
    if (state.detailOpen) {
      if (state.detailFocus === 'close') {
        closeDetail();
        return;
      }
      await updateMarkerStatus(state.detailFocus === 'rejected' ? 'rejected' : 'checked');
      return;
    }
    if (state.focusZone === 'permission') {
      await requestGpsAndImu();
      return;
    }
    if (state.focusZone === 'mode') {
      toggleViewMode();
      return;
    }
    openDetail();
  }

  function updateInteractionHint() {
    if (!els.interactionHint) return;
    if (state.detailOpen && state.dataSource === 'apps-script') {
      els.interactionHint.innerHTML = '<strong>詳細画面にフォーカス中</strong><span>上下: 閉じる／承認／拒否を選択 ・ 中央（Pinch / Select）で実行</span>';
      return;
    }
    const centerAction = state.viewMode === 'third'
      ? '顔の向きで方角表示 / Enter 詳細'
      : '← → 画面位置順でマーカー選択 / Enter 詳細';
    if (state.focusZone === 'permission') {
      els.interactionHint.innerHTML = '<strong>GPS/IMU許可にフォーカス中</strong><span>Enter / Pinch で許可開始。← → は無効。↓で中央枠へ</span>';
    } else if (state.focusZone === 'mode') {
      els.interactionHint.innerHTML = `<strong>${state.viewMode === 'third' ? '1人称HUDへ戻る' : '3人称マップへ切替'}にフォーカス中</strong><span>Enter / Pinch で切替。← → は無効。↑で中央枠へ</span>`;
    } else {
      els.interactionHint.innerHTML = `<strong>${state.viewMode === 'third' ? '3人称マップ' : '1人称HUD'} / 中央枠</strong><span>${centerAction}。↑でGPS、↓でモード切替</span>`;
    }
  }

  function pulseSelection(label, kind = 'select') {
    if (!els.selectionPulse) return;
    window.clearTimeout(state.selectionPulseTimer);
    els.selectionPulse.textContent = label || (kind === 'rotate' ? 'VIEW ROTATE' : 'SELECTED');
    els.selectionPulse.className = `selection-pulse show ${kind}`;
    state.selectionPulseTimer = window.setTimeout(() => {
      els.selectionPulse.className = 'selection-pulse';
    }, 760);
  }

  function getFirstPersonHeading() {
    return FIRST_PERSON_HEADING_INVERTED ? normalizeDeg(360 - state.heading) : normalizeDeg(state.heading);
  }

  function getThirdPersonBaseHeading() {
    return THIRD_PERSON_HEADING_INVERTED ? normalizeDeg(360 - state.heading) : normalizeDeg(state.heading);
  }

  function getThirdPersonCameraHeading() {
    // 3人称マップは北固定の地図に、顔の向きだけを矢印で重ねる。
    // 手動yawは使わない。
    return normalizeDeg(getThirdPersonBaseHeading());
  }

  function debugLine(label, value) {
    return `${label}: ${value}`;
  }

  function updateDebug(extra = '') {
    if (!els.debugPanel) return;
    const radius = Number(window.THIRD_PERSON_MAP_RADIUS_METERS || 300);
    const lines = [
      debugLine('mode', state.viewMode),
      debugLine('active control', state.viewMode === 'third' ? 'THIRD MAP ONLY' : 'FIRST HUD ONLY'),
      debugLine('focus zone', state.focusZone),
      debugLine('selected', `${getActiveSelectedIndex()} / ${state.viewMode}`),
      debugLine('gps', state.position ? `${state.position.lat.toFixed(6)}, ${state.position.lng.toFixed(6)} ±${Math.round(state.position.accuracy || 0)}m` : 'waiting'),
      debugLine('gps source', state.usingDemoPosition ? 'TEST FIXED POSITION' : (state.position ? 'REAL GEOLOCATION' : 'none')),
      debugLine('gps permission', state.gps.permission),
      debugLine('gps updates', `${state.gps.updates}`),
      debugLine('gps moved last', `${Math.round(state.gps.lastMovedM || 0)}m`),
      debugLine('gps age', state.gps.lastSuccessMs ? `${Math.round((Date.now() - state.gps.lastSuccessMs) / 1000)}s` : '-'),
      debugLine('gps error', state.gps.lastError || '-'),
      debugLine('secure context', isSecureEnoughForGps() ? 'ok' : 'no'),
      debugLine('imu raw heading', `${Math.round(state.heading)}°`),
      debugLine('1st HUD heading', `${Math.round(getFirstPersonHeading())}°${FIRST_PERSON_HEADING_INVERTED ? ' / inverted' : ''}`),
      debugLine('3rd base heading', `${Math.round(getThirdPersonBaseHeading())}°${THIRD_PERSON_HEADING_INVERTED ? ' / inverted' : ''}`),
      debugLine('3rd yaw', 'disabled / face heading only'),
      debugLine('3rd camera', `${Math.round(getThirdPersonCameraHeading())}°`),
      debugLine('map align', 'heading-up mercator pixels'),
      debugLine('map zoom', `${Number(window.THIRD_PERSON_MAP_ZOOM || 17)}`),
      debugLine('radius', `${radius}m`),
      debugLine('markers', `${state.markers.length}`),
      debugLine('baseMap element', els.baseMap ? 'ok' : 'missing'),
      debugLine('Leaflet L', window.L ? 'loaded' : 'missing'),
      debugLine('Leaflet map', state.leaflet.initialized ? 'initialized' : 'not initialized'),
      debugLine('plain OSM fallback', state.leaflet.plainInitialized ? 'initialized' : 'not initialized'),
      debugLine('tiles', `${state.leaflet.tileLoaded + state.leaflet.plainTileLoaded} loaded / ${state.leaflet.tileError + state.leaflet.plainTileError} error`),
      debugLine('last map error', state.leaflet.lastError || '-'),
    ];
    if (extra) lines.push(debugLine('note', extra));
    els.debugPanel.textContent = lines.join('\n');
  }

  window.raybanMarkerDebug = () => ({
    state: { ...state, leaflet: { ...state.leaflet, map: !!state.leaflet.map } },
    config: {
      APPS_SCRIPT_WEBAPP_URL: window.APPS_SCRIPT_WEBAPP_URL,
      THIRD_PERSON_BASE_MAP: window.THIRD_PERSON_BASE_MAP,
      THIRD_PERSON_MAP_RADIUS_METERS: window.THIRD_PERSON_MAP_RADIUS_METERS,
      THIRD_PERSON_MAP_ZOOM: window.THIRD_PERSON_MAP_ZOOM
    }
  });


  function scheduleRender(minIntervalMs = 80) {
    const now = performance.now();
    if (state.renderQueued) return;
    const wait = Math.max(0, minIntervalMs - (now - state.lastRenderMs));
    state.renderQueued = true;
    window.setTimeout(() => {
      window.requestAnimationFrame(() => {
        state.renderQueued = false;
        render();
      });
    }, wait);
  }

  async function updateGeoPermissionStatus() {
    try {
      if (!navigator.permissions || !navigator.permissions.query) return;
      const result = await navigator.permissions.query({ name: 'geolocation' });
      state.gps.permission = result.state;
      result.onchange = () => { state.gps.permission = result.state; updateDebug(); };
      updateDebug();
    } catch (e) {
      state.gps.permission = 'unavailable';
    }
  }

  function setViewMode(mode) {
    state.viewMode = mode === 'third' ? 'third' : 'first';
    updateHeaderStatus();
    syncLegacySelectedIndex();
    state.detailOpen = false;
    els.hud.classList.toggle('third-person', state.viewMode === 'third');
    els.hud.classList.toggle('first-person', state.viewMode !== 'third');
    els.thirdPersonMap.hidden = state.viewMode !== 'third';
    els.modeToggleBtn.textContent = state.viewMode === 'third' ? '1人称HUD' : '3人称マップ';
    els.modeToggleBtn.classList.toggle('active-mode', true);
    updateInteractionHint();
    pulseSelection(state.viewMode === 'third' ? '3人称マップ' : '1人称HUD', 'mode');
    if (state.viewMode === 'third') {
      initBaseMap();
      setTimeout(() => { if (state.leaflet.map) { state.leaflet.map.invalidateSize(); updateBaseMap(); } updateDebug('third mode visible'); }, 120);
    }
    render();
  }

  function toggleViewMode() {
    setViewMode(state.viewMode === 'third' ? 'first' : 'third');
  }

  function buildUrl(base, params) {
    const url = new URL(base);
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    return url.toString();
  }

  function normalizeFeatureToMarker(feature, index) {
    const coords = feature && feature.geometry && feature.geometry.coordinates;
    const props = feature.properties || {};
    const lon = Number(coords && coords[0]);
    const lat = Number(coords && coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

    return {
      id: String(feature.id || props.id || `sheet-${index}`),
      name: String(props.title || props.name || props.type || `投稿 ${index + 1}`),
      lat,
      lng: lon,
      category: String(props.type || 'report'),
      severity: String(props.severity || 'low'),
      status: String(props.status || ''),
      description: String(props.description || props.summary || ''),
      source: String(props.source || 'Google Sheets / Apps Script'),
      updated_at: String(props.updated_at || ''),
      photo_url: String(props.photo_url || '')
    };
  }

  function normalizePostToMarker(post, index) {
    const lat = Number(post.latitude);
    const lng = Number(post.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const rawKind = String(post.marker_kind || 'other').trim().toLowerCase();
    const kinds = ['flood', 'hazard', 'fire', 'building_damage', 'other'];
    const kind = kinds.includes(rawKind) ? rawKind : 'other';
    return {
      id: String(post.marker_id || post.research_post_id || `sheet-${index}`),
      marker_id: String(post.marker_id || ''),
      research_post_id: String(post.research_post_id || ''),
      name: String(post.title || `投稿 ${index + 1}`),
      lat,
      lng,
      category: kind,
      severity: kind === 'fire' || kind === 'hazard' ? 'high' : 'medium',
      status: String(post.upload_status || ''),
      description: String(post.detail || ''),
      source: 'Google Sheets / Apps Script',
      updated_at: String(post.timestamp_utc || post.received_at || post.serialized_time || ''),
      photo_url: String(post.image_url || ''),
      drive_url: String(post.drive_url || ''),
      file_id: String(post.file_id || ''),
      post_layer: String(post.post_layer || 'normal'),
      emergency_id: String(post.emergency_id || '')
    };
  }

  function safeHttpUrl(value) {
    try {
      const url = new URL(String(value || ''), location.href);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : '';
    } catch (_) {
      return '';
    }
  }

  function renderDetailImage(marker) {
    if (!els.detailImage || !els.detailImageLink) return;
    const markerKey = String(marker.id || '');
    if (els.detailImageLink.dataset.markerId === markerKey) return;
    els.detailImageLink.dataset.markerId = markerKey;
    els.detailImageLink.hidden = true;
    els.detailImage.removeAttribute('src');

    const fileId = String(marker.file_id || '').trim();
    const candidates = [
      safeHttpUrl(marker.photo_url),
      fileId ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200` : '',
      fileId ? `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}` : ''
    ].filter((value, index, list) => value && list.indexOf(value) === index);
    const driveLink = safeHttpUrl(marker.drive_url);
    els.detailImageLink.href = driveLink || candidates[0] || '#';

    let candidateIndex = 0;
    if (candidates.length) showLoading('Drive画像を取得中…', '画像を表示できるか確認しています');
    els.detailImage.onload = () => { els.detailImageLink.hidden = false; hideLoading(); };
    els.detailImage.onerror = () => {
      candidateIndex += 1;
      if (candidateIndex < candidates.length) els.detailImage.src = candidates[candidateIndex];
      else { els.detailImageLink.hidden = true; hideLoading(); }
    };
    if (candidates.length) els.detailImage.src = candidates[0];
  }

  async function loadMarkersFromAppsScript() {
    const endpoint = String(window.APPS_SCRIPT_WEBAPP_URL || '').trim();
    if (!endpoint) {
      state.dataSource = 'local';
      state.dataLoadedAt = new Date();
      setMode(`ローカルデータ ${state.markers.length}件 / GPS待機中`);
      return;
    }

    const format = String(window.MARKER_SOURCE_FORMAT || 'marker_posts').toLowerCase();
    const appStateUrl = buildUrl(endpoint, { action: 'app_state', t: Date.now() });
    const appStateResponse = await fetch(appStateUrl, { cache: 'no-store', redirect: 'follow' });
    if (!appStateResponse.ok) throw new Error(`App state HTTP ${appStateResponse.status}`);
    const appState = await appStateResponse.json();
    if (!appState || appState.success !== true) throw new Error(appState?.message || 'EmergencyEventsを取得できません');

    const postLayer = appState.emergency_active === true ? 'emergency' : 'normal';
    const url = buildUrl(endpoint, { action: 'list', post_layer: postLayer, limit: '1000', t: Date.now() });
    const res = await fetch(url, { cache: 'no-store', redirect: 'follow' });
    if (!res.ok) throw new Error(`Apps Script HTTP ${res.status}`);
    const payload = await res.json();
    if (payload.error || payload.success === false) throw new Error(payload.message || payload.error);
    const rows = format === 'geojson' ? payload.features : payload.markers;
    if (!Array.isArray(rows)) throw new Error('API応答に markers 配列がありません');

    const markers = rows
      .map(format === 'geojson' ? normalizeFeatureToMarker : normalizePostToMarker)
      .filter(Boolean);

    state.markers = markers;
    state.selectedIndex = 0;
    state.firstSelectedIndex = 0;
    state.thirdSelectedIndex = 0;
    state.dataSource = 'apps-script';
    state.postLayer = postLayer;
    state.emergencyActive = appState.emergency_active === true;
    state.emergencyId = String(appState.emergency_id || '');
    state.dataLoadedAt = new Date();
    setMode(`Sheets同期 ${markers.length}件 / GPS待機中`);
  }

  async function loadMarkers() {
    showLoading('投稿データを取得中…', 'Googleスプレッドシートを読み込んでいます');
    try {
      await loadMarkersFromAppsScript();
    } catch (err) {
      console.warn(err);
      state.dataSource = 'local-fallback';
      state.markers = Array.isArray(window.MARKERS) ? [...window.MARKERS] : [];
      state.selectedIndex = 0;
      state.firstSelectedIndex = 0;
      state.thirdSelectedIndex = 0;
      setMode(`Sheets読込失敗。ローカル ${state.markers.length}件: ${err.message}`);
    } finally {
      hideLoading();
    }
    render();
  }

  function isSecureEnoughForGps() {
    return window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  }

  async function startGeolocation() {
    await updateGeoPermissionStatus();
    if (!('geolocation' in navigator)) { setMode('Geolocation非対応。GPSは使えません'); return; }
    if (!isSecureEnoughForGps()) { setMode('GPS不可: HTTPSで公開してください'); return; }
    if (state.geoWatchId !== null) {
      navigator.geolocation.clearWatch(state.geoWatchId);
      state.geoWatchId = null;
    }
    if (state.usingDemoPosition) {
      state.position = null;
      state.usingDemoPosition = false;
    }
    state.gps.started = true;
    state.gps.lastError = '-';
    setMode('GPS取得中... 位置情報を許可してください');
    const gpsOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };
    navigator.geolocation.getCurrentPosition(onGeoSuccess, onGeoError, gpsOptions);
    state.geoWatchId = navigator.geolocation.watchPosition(onGeoSuccess, onGeoError, gpsOptions);
    updateDebug('geolocation watch started');
  }

  function onGeoSuccess(pos) {
    const next = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
    const moved = state.position && !state.usingDemoPosition ? distanceMeters(state.position, next) : NaN;
    state.position = next;
    state.usingDemoPosition = false;
    state.lastGpsAt = new Date();
    state.gps.lastSuccessMs = Date.now();
    state.gps.lastMovedM = Number.isFinite(moved) ? moved : 0;
    state.gps.updates += 1;
    state.gps.lastError = '-';
    const sourceLabel = state.dataSource === 'apps-script' ? 'Sheets' : 'Local';
    const quality = next.accuracy > 100 ? ' / 精度低め' : '';
    setMode(`${sourceLabel} ${state.markers.length}件 / 実GPS ${Math.round(next.accuracy)}m${quality} / ${next.lat.toFixed(6)}, ${next.lng.toFixed(6)}`);
    render();
  }

  function onGeoError(err) {
    const hint = { 1: '位置情報が拒否されています', 2: '現在地を取得できません', 3: 'GPSタイムアウト' }[err.code] || err.message;
    state.gps.lastError = hint;
    if (state.usingDemoPosition) {
      state.position = null;
      state.usingDemoPosition = false;
    }
    setMode(`GPS待機中: ${hint}`);
    render();
  }

  async function requestOrientationPermission() {
    const DeviceOrientation = window.DeviceOrientationEvent;
    if (DeviceOrientation && typeof DeviceOrientation.requestPermission === 'function') {
      const result = await DeviceOrientation.requestPermission();
      if (result !== 'granted') throw new Error('orientation permission denied');
    }
    if (!state.imuStarted) {
      window.addEventListener('deviceorientationabsolute', onOrientation, true);
      window.addEventListener('deviceorientation', onOrientation, true);
      state.imuStarted = true;
    }
    if (!state.position) setMode('IMU動作中。GPS取得中...');
  }

  function onOrientation(ev) {
    const webkitHeading = ev.webkitCompassHeading;
    if (typeof webkitHeading === 'number') state.heading = normalizeDeg(webkitHeading);
    else if (typeof ev.alpha === 'number') state.heading = normalizeDeg(360 - ev.alpha);
    scheduleRender(Number(window.RAYBAN_RENDER_INTERVAL_MS || 180));
  }

  function computeMetrics() {
    const origin = state.position;
    return state.markers.map((marker, index) => {
      if (!origin) return { marker, index, distance: NaN, bearing: NaN, angle: 0, waitingForGps: true };
      const distance = distanceMeters(origin, marker);
      const bearing = bearingDeg(origin, marker);
      const angle = signedAngleDiff(bearing, getFirstPersonHeading());
      return { marker, index, distance, bearing, angle, waitingForGps: false };
    }).filter(item => {
      if (!Number.isFinite(item.distance)) return true;
      return item.distance <= MAX_RENDER_DISTANCE_M;
    }).sort((a, b) => {
      if (!Number.isFinite(a.distance) && !Number.isFinite(b.distance)) return a.index - b.index;
      if (!Number.isFinite(a.distance)) return 1;
      if (!Number.isFinite(b.distance)) return -1;
      const severityRank = { critical: 4, high: 3, medium: 2, low: 1 };
      const ar = severityRank[String(a.marker.severity || '').toLowerCase()] || 0;
      const br = severityRank[String(b.marker.severity || '').toLowerCase()] || 0;
      if (br !== ar) return br - ar;
      return a.distance - b.distance;
    });
  }

  function select(delta) {
    const len = state.markers.length;
    if (!len || state.viewMode !== 'first') return;

    if (!state.markerMetrics.length) state.markerMetrics = computeMetrics();
    const metrics = state.markerMetrics
      .filter(item => Number.isFinite(item.angle) && Number.isFinite(item.distance))
      .sort((a, b) => a.angle - b.angle || a.distance - b.distance);

    let target = null;
    if (metrics.length) {
      const currentMetric = metrics.find(item => item.index === state.firstSelectedIndex);
      if (!currentMetric) {
        if (delta < 0) {
          target = metrics.filter(item => item.angle < 0).sort((a, b) => b.angle - a.angle)[0] || metrics[0];
        } else {
          target = metrics.filter(item => item.angle > 0).sort((a, b) => a.angle - b.angle)[0] || metrics[metrics.length - 1];
        }
      } else if (delta < 0) {
        target = [...metrics].reverse().find(item => item.angle < currentMetric.angle - 0.5) || metrics[metrics.length - 1];
      } else {
        target = metrics.find(item => item.angle > currentMetric.angle + 0.5) || metrics[0];
      }
    }

    if (target) setActiveSelectedIndex(target.index);
    else setActiveSelectedIndex(getActiveSelectedIndex() + delta);

    state.detailOpen = false;
    const marker = state.markers[getActiveSelectedIndex()];
    pulseSelection(marker ? marker.name : 'マーカー選択', 'select');
    render();
  }
  function openDetail() {
    if (state.markers.length) {
      syncLegacySelectedIndex();
      state.detailOpen = true;
      const marker = state.markers[getActiveSelectedIndex()];
      state.reviewChoice = marker && marker.status === 'rejected' ? 'rejected' : 'checked';
      state.detailFocus = state.dataSource === 'apps-script' ? state.reviewChoice : 'close';
      pulseSelection(marker ? marker.name : '選択', 'confirm');
      updateInteractionHint();
      render();
    }
  }
  function closeDetail() { state.detailOpen = false; updateInteractionHint(); render(); }

  function renderWaitingOverlay(message = '「GPS/IMU許可」を押すか、HTTPSと位置情報権限を確認') {
    const el = document.createElement('div');
    el.className = 'marker waiting';
    el.style.left = '50%';
    el.style.top = '48%';
    el.innerHTML = `<div class="label"><span class="name">GPS待機中</span><span class="distance">${escapeHtml(message)}</span></div>`;
    els.markerLayer.appendChild(el);
  }


  function initBaseMap() {
    if (String(window.THIRD_PERSON_BASE_MAP || 'leaflet_osm') === 'none') { state.leaflet.lastError = 'THIRD_PERSON_BASE_MAP=none'; updateDebug(); return; }
    if (!els.baseMap) { state.leaflet.lastError = 'baseMap div missing'; updateDebug(); return; }
    if (state.leaflet.initialized || state.leaflet.plainInitialized) { updateDebug(); return; }

    if (!window.L) {
      initPlainOsmMap('Leaflet library missing or blocked; using plain OSM tile fallback');
      return;
    }

    if (!state.position) {
      state.leaflet.lastError = 'waiting for real GPS before map init';
      updateDebug();
      return;
    }
    const start = state.position;
    state.leaflet.map = L.map(els.baseMap, {
      zoomControl: false,
      attributionControl: true,
      dragging: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      tap: false,
      touchZoom: false
    }).setView([start.lat, start.lng], Number(window.THIRD_PERSON_MAP_ZOOM || 17));

    const tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    });
    tileLayer.on('tileload', () => { state.leaflet.tileLoaded += 1; updateDebug(); });
    tileLayer.on('tileerror', (ev) => {
      state.leaflet.tileError += 1;
      state.leaflet.lastError = ev && ev.tile && ev.tile.src ? `tile error: ${ev.tile.src}` : 'tile load error';
      updateDebug();
    });
    tileLayer.addTo(state.leaflet.map);

    state.leaflet.markerLayer = L.layerGroup().addTo(state.leaflet.map);
    state.leaflet.userMarker = L.circleMarker([start.lat, start.lng], {
      radius: 8,
      color: '#ffffff',
      weight: 3,
      fillColor: '#1e8fff',
      fillOpacity: 1
    }).addTo(state.leaflet.map);
    state.leaflet.headingLine = L.polyline([], {
      color: '#1e8fff',
      weight: 4,
      opacity: 0.95
    }).addTo(state.leaflet.map);
    state.leaflet.initialized = true;
    state.leaflet.lastError = '';
    updateDebug('Leaflet initialized');
  }

  function initPlainOsmMap(message = 'using plain OSM tile fallback') {
    if (!els.baseMap || state.leaflet.plainInitialized) return;
    els.baseMap.classList.remove('map-unavailable');
    els.baseMap.classList.add('plain-osm-map');
    els.baseMap.innerHTML = `
      <div id="plainTileLayer" class="plain-map-tiles" aria-hidden="true"></div>
      <div class="plain-map-attribution">© OpenStreetMap contributors</div>`;
    state.leaflet.plainInitialized = true;
    state.leaflet.lastError = message;
    updatePlainBaseMap();
    updateDebug(message);
  }

  function latLngToTile(lat, lng, zoom) {
    const latRad = toRad(clamp(lat, -85.05112878, 85.05112878));
    const n = 2 ** zoom;
    return {
      x: (lng + 180) / 360 * n,
      y: (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n
    };
  }



  function latLngToWorldPixels(lat, lng, zoom) {
    const tile = latLngToTile(lat, lng, zoom);
    return { x: tile.x * 256, y: tile.y * 256 };
  }

  function rotatePoint(x, y, deg) {
    const r = toRad(deg);
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    return {
      x: x * cos - y * sin,
      y: x * sin + y * cos
    };
  }

  function projectLatLngToThirdPersonPoint(lat, lng) {
    if (!state.position) return { x: 0, y: 0 };
    const zoom = Number(window.THIRD_PERSON_MAP_ZOOM || 17);
    const origin = latLngToWorldPixels(state.position.lat, state.position.lng, zoom);
    const point = latLngToWorldPixels(lat, lng, zoom);
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    return { x: dx, y: dy };
  }

  function updatePlainBaseMap() {
    if (!els.baseMap || !state.leaflet.plainInitialized) return;
    const origin = state.position;
    if (!origin) return;
    const zoom = Number(window.THIRD_PERSON_MAP_ZOOM || 17);
    const tileLayer = document.getElementById('plainTileLayer');
    if (!tileLayer) return;

    const tileSize = 256;
    const center = latLngToTile(origin.lat, origin.lng, zoom);
    const centerX = center.x * tileSize;
    const centerY = center.y * tileSize;
    const width = Math.max(320, els.baseMap.offsetWidth || 640);
    const height = Math.max(240, els.baseMap.offsetHeight || 420);
    const radiusX = Math.ceil(width / tileSize / 2) + 1;
    const radiusY = Math.ceil(height / tileSize / 2) + 1;
    const cx = Math.floor(center.x);
    const cy = Math.floor(center.y);
    const maxTile = 2 ** zoom;
    const needed = new Set();
    const frag = document.createDocumentFragment();

    for (let dx = -radiusX; dx <= radiusX; dx += 1) {
      for (let dy = -radiusY; dy <= radiusY; dy += 1) {
        const txRaw = cx + dx;
        const ty = cy + dy;
        if (ty < 0 || ty >= maxTile) continue;
        const tx = ((txRaw % maxTile) + maxTile) % maxTile;
        const key = `${zoom}/${tx}/${ty}`;
        needed.add(key);
        let img = tileLayer.querySelector(`img[data-key="${key}"]`);
        if (!img) {
          img = document.createElement('img');
          img.className = 'plain-map-tile';
          img.dataset.key = key;
          img.alt = '';
          img.decoding = 'async';
          img.loading = 'eager';
          img.onload = () => { state.leaflet.plainTileLoaded += 1; updateDebug(); };
          img.onerror = () => {
            state.leaflet.plainTileError += 1;
            state.leaflet.lastError = `plain tile error: ${img.src}`;
            updateDebug();
          };
          img.src = `https://tile.openstreetmap.org/${zoom}/${tx}/${ty}.png`;
          frag.appendChild(img);
        }
        const tileWorldX = txRaw * tileSize;
        const tileWorldY = ty * tileSize;
        const left = Math.round(width / 2 + tileWorldX - centerX);
        const top = Math.round(height / 2 + tileWorldY - centerY);
        img.style.left = `${left}px`;
        img.style.top = `${top}px`;
      }
    }

    Array.from(tileLayer.querySelectorAll('img.plain-map-tile')).forEach(img => {
      if (!needed.has(img.dataset.key)) img.remove();
    });
    tileLayer.appendChild(frag);
  }

  function destinationPoint(origin, bearing, distance) {
    const R = 6371000;
    const delta = distance / R;
    const theta = toRad(bearing);
    const phi1 = toRad(origin.lat);
    const lambda1 = toRad(origin.lng);

    const sinPhi2 = Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
    const phi2 = Math.asin(sinPhi2);
    const y = Math.sin(theta) * Math.sin(delta) * Math.cos(phi1);
    const x = Math.cos(delta) - Math.sin(phi1) * sinPhi2;
    const lambda2 = lambda1 + Math.atan2(y, x);

    return { lat: toDeg(phi2), lng: ((toDeg(lambda2) + 540) % 360) - 180 };
  }

  function updateBaseMap() {
    if (state.viewMode !== 'third') return;
    initBaseMap();
    // 地図は北固定。マーカーと地図を回転させず、現在向きだけを矢印で表示する。
    if (els.baseMap) {
      els.baseMap.style.transform = '';
    }

    if (state.leaflet.plainInitialized) {
      updatePlainBaseMap();
      return;
    }

    const map = state.leaflet.map;
    if (!map || !state.position) return;

    const zoom = Number(window.THIRD_PERSON_MAP_ZOOM || 17);
    map.setView([state.position.lat, state.position.lng], zoom, { animate: false });
    if (state.leaflet.userMarker) state.leaflet.userMarker.setLatLng([state.position.lat, state.position.lng]);

    // Direction is now shown by the large HUD arrow at the current position.
    // Avoid drawing a plain Leaflet polyline because it looked like an ambiguous stick on Ray-Ban.
    if (state.leaflet.headingLine) {
      state.leaflet.headingLine.setLatLngs([]);
    }

    // Leaflet/OSM is used as the base map only.
    // The visible current location and 3D markers are rendered by the HUD overlay
    // with the same Web Mercator pixel projection, so they stay aligned with the map.
    if (state.leaflet.markerLayer) state.leaflet.markerLayer.clearLayers();
  }

  function renderThirdPersonMap() {
    if (state.viewMode !== 'third') return;
    if (!els.mapMarkerLayer) return;

    if (els.mapUser) {
      const arrowHeading = getThirdPersonCameraHeading();
      els.mapUser.style.transform = `translate(-50%, -50%) translateZ(34px) rotate(${arrowHeading}deg)`;
      els.mapUser.setAttribute('aria-label', `現在地 / 向き ${Math.round(arrowHeading)}度`);
    }

    const selected = state.markers[getActiveSelectedIndex()] || state.markers[0];
    const hasGps = !!state.position;
    if (!hasGps) {
      els.mapLegend.textContent = 'GPS待機中: 現在地が取れると3人称マップに投稿マーカーを表示します';
      if (els.mapSelectedTitle) els.mapSelectedTitle.textContent = 'GPS待機中';
      for (const node of state.thirdMarkerNodes.values()) node.style.display = 'none';
      return;
    }

    updateBaseMap();
    selectNearestToThirdPersonFront();
    const selectedAfterFace = state.markers[getActiveSelectedIndex()] || selected;

    const maxMapDistance = Number(window.THIRD_PERSON_MAP_RADIUS_METERS || 300);
    const visibleIds = new Set();
    let rendered = 0;

    for (const item of state.markerMetrics) {
      if (!Number.isFinite(item.distance) || item.distance > maxMapDistance) continue;
      const id = String(item.marker.id || item.index);
      visibleIds.add(id);

      const projected = projectLatLngToThirdPersonPoint(item.marker.lat, item.marker.lng);
      const x = projected.x;
      const y = projected.y;
      const closeness = 1 - clamp(item.distance / maxMapDistance, 0, 1);
      const height = Math.round(24 + closeness * 74);
      const dotSize = Math.round(13 + closeness * 13);
      const isSelected = selectedAfterFace && item.marker.id === selectedAfterFace.id;

      let dot = state.thirdMarkerNodes.get(id);
      if (!dot) {
        dot = document.createElement('div');
        dot.className = 'map-dot';
        const stem = document.createElement('span');
        stem.className = 'map-stem';
        dot.appendChild(stem);
        els.mapMarkerLayer.appendChild(dot);
        state.thirdMarkerNodes.set(id, dot);
      }

      const nextClass = `map-dot ${isSelected ? 'selected' : ''} severity-${escapeHtml(item.marker.severity || 'low')} marker-kind-${escapeHtml(item.marker.category || 'other')}`;
      if (dot.className !== nextClass) dot.className = nextClass;
      dot.dataset.label = isSelected ? `${item.marker.name} / ${formatDistance(item.distance)}` : `${item.marker.name}`;
      dot.style.display = '';
      dot.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      dot.style.left = '50%';
      dot.style.top = '50%';
      dot.style.zIndex = isSelected ? '40' : String(5 + Math.round((1 - clamp(item.distance / maxMapDistance, 0, 1)) * 12));
      dot.style.setProperty('--height', `${isSelected ? height + 34 : height}px`);
      dot.style.setProperty('--dot-size', `${isSelected ? dotSize + 18 : dotSize}px`);
      dot.style.setProperty('--stem', `${height}px`);
      dot.style.opacity = isSelected ? '1' : String(clamp(.38 + closeness * .55, .38, .9));
      dot.onclick = () => { state.thirdSelectedIndex = item.index; openDetail(); };
      rendered += 1;
    }

    for (const [id, node] of state.thirdMarkerNodes) {
      if (!visibleIds.has(id)) node.style.display = 'none';
    }

    if (els.mapSelectedTitle) {
      const activeMetric = selectedAfterFace ? state.markerMetrics.find(m => m.marker.id === selectedAfterFace.id) : null;
      els.mapSelectedTitle.textContent = selectedAfterFace
        ? `${selectedAfterFace.name}${activeMetric && Number.isFinite(activeMetric.distance) ? ` / ${formatDistance(activeMetric.distance)}` : ''}`
        : 'マーカー未選択';
    }
    els.mapLegend.textContent = rendered
      ? `半径${maxMapDistance}m / 表示 ${rendered}件`
      : `半径${maxMapDistance}m以内に表示対象マーカーがありません`;
  }

  function render() {
    state.lastRenderMs = performance.now();
    els.markerLayer.innerHTML = '';
    els.radar.innerHTML = '';
    els.compass.textContent = state.viewMode === 'third'
      ? '3人称マップ'
      : `1人称HUD / 方位 ${Math.round(getFirstPersonHeading())}°`;
    updateDebug();

    if (!state.markers.length) {
      renderWaitingOverlay('マーカーがありません。config.js の Apps Script URL とシートの public 列を確認');
      els.detailPanel.hidden = true;
      return;
    }

    state.markerMetrics = computeMetrics();
    syncLegacySelectedIndex();
    const selected = state.markers[getActiveSelectedIndex()] || state.markers[0];

    if (state.viewMode === 'third') {
      renderThirdPersonMap();
      renderDetailPanel(selected);
      return;
    }

    if (!state.position) renderWaitingOverlay();

    for (const item of state.markerMetrics) {
      const { marker, distance, angle } = item;
      const isSelected = marker.id === selected.id;
      const hasGps = Number.isFinite(distance);
      const visible = hasGps && Math.abs(angle) <= FOV_DEG / 2 && distance <= MAX_RENDER_DISTANCE_M;
      const xPercent = hasGps ? clamp(50 + (angle / (FOV_DEG / 2)) * 45, 4, 96) : clamp(18 + item.index * 18, 10, 90);
      const yPercent = hasGps ? clamp(45 + Math.log10(Math.max(distance, 1)) * 4, 38, 68) : 62;
      const scale = hasGps ? clamp(1.45 - Math.log10(Math.max(distance, 2)) * 0.34, 0.48, 1.55) : 0.72;
      const opacity = hasGps ? (visible ? clamp(1.15 - distance / 900, 0.28, 1) : 0.18) : 0.42;

      const el = document.createElement('div');
      el.className = `marker ${isSelected ? 'selected' : ''} ${visible || !hasGps ? '' : 'offscreen'} severity-${escapeHtml(marker.severity || 'low')}`;
      el.style.left = `${xPercent}%`;
      el.style.top = `${yPercent}%`;
      el.style.opacity = String(opacity);
      el.style.transform = `translate(-50%, -50%) scale(${isSelected ? scale * 1.55 : scale})`;
      el.style.zIndex = isSelected ? '12' : String(2 + Math.round((1 - clamp(distance / 1200, 0, 1)) * 4));
      el.innerHTML = `
        <div class="pin marker-kind-${escapeHtml(marker.category || 'other')}"></div>
        <div class="label">
          <span class="name">${escapeHtml(marker.name)}</span>
          <span class="distance">${formatDistance(distance)}${hasGps ? ` / ${Math.round(angle)}°` : ''}</span>
        </div>`;
      els.markerLayer.appendChild(el);
      el.addEventListener('click', () => { state.firstSelectedIndex = item.index; openDetail(); });

      if (hasGps) {
        const radarRadius = 42;
        const radarDistance = clamp(distance / 700, 0, 1) * radarRadius;
        const radarAngle = toRad(angle - 90);
        const dot = document.createElement('div');
        dot.className = `radar-dot severity-${marker.severity || 'low'}`;
        dot.style.left = `${46 + Math.cos(radarAngle) * radarDistance}px`;
        dot.style.top = `${46 + Math.sin(radarAngle) * radarDistance}px`;
        dot.style.opacity = isSelected ? '1' : '.45';
        els.radar.appendChild(dot);
      }
    }

    renderDetailPanel(selected);
  }

  function renderDetailPanel(selected) {
    if (state.detailOpen && selected) {
      const metric = state.markerMetrics.find(m => m.marker.id === selected.id) || { distance: NaN, bearing: NaN, angle: NaN };
      const hasGps = Number.isFinite(metric.distance);
      els.detailPanel.classList.toggle('third-detail', state.viewMode === 'third');
      els.detailPanel.classList.toggle('first-detail', state.viewMode !== 'third');
      els.detailTitle.textContent = selected.name;
      renderDetailImage(selected);
      els.detailDistance.textContent = hasGps
        ? `距離 ${formatDistance(metric.distance)} / 方位 ${Math.round(metric.bearing)}° / 視線差 ${Math.round(metric.angle)}°${state.usingDemoPosition ? ' / テスト固定位置' : ''}`
        : '距離 GPS待機中';
      els.detailBody.textContent = [
        selected.description,
        selected.status ? `状態: ${selected.status}` : '',
        selected.updated_at ? `更新: ${selected.updated_at}` : ''
      ].filter(Boolean).join('\n');
      els.detailSource.textContent = `Mode: ${state.viewMode === 'third' ? '3人称マップ' : '1人称HUD'} / Source: ${selected.source || state.dataSource}`;
      const reviewable = state.dataSource === 'apps-script';
      els.reviewActions.hidden = !reviewable;
      els.approveMarker.disabled = false;
      els.rejectMarker.disabled = false;
      els.reviewActions.dataset.status = selected.status || 'draft';
      els.approveMarker.classList.toggle('is-current', selected.status === 'checked');
      els.rejectMarker.classList.toggle('is-current', selected.status === 'rejected');
      els.approveMarker.classList.toggle('band-focused', state.reviewChoice === 'checked');
      els.rejectMarker.classList.toggle('band-focused', state.reviewChoice === 'rejected');
      els.closeDetail.classList.toggle('band-focused', state.detailFocus === 'close');
      els.approveMarker.classList.toggle('band-focused', state.detailFocus === 'checked');
      els.rejectMarker.classList.toggle('band-focused', state.detailFocus === 'rejected');
      const statusLabels = { draft: '未審査（draft）', checked: '承認済み（checked）', rejected: '拒否済み（rejected）' };
      els.reviewMessage.textContent = reviewable ? (statusLabels[selected.status] || `現在: ${selected.status || 'draft'}`) : '';
      if (reviewable) {
        const focusLabels = { close: '閉じる', checked: '承認', rejected: '拒否' };
        els.reviewMessage.textContent += ` / Band選択: ${focusLabels[state.detailFocus]}（上下で変更・中央で実行）`;
      }
      els.detailPanel.hidden = false;
    } else {
      els.detailPanel.hidden = true;
    }
  }

  async function updateMarkerStatus(status) {
    const marker = state.markers[getActiveSelectedIndex()];
    if (!marker) return;
    els.approveMarker.disabled = true;
    els.rejectMarker.disabled = true;
    els.reviewMessage.textContent = '更新中…';
    showLoading(
      status === 'checked' ? '承認を反映中…' : '拒否を反映中…',
      'Googleスプレッドシートへ保存しています'
    );
    try {
      const updateUrl = buildUrl(String(window.APPS_SCRIPT_WEBAPP_URL), { action: 'update_status' });
      const response = await fetch(updateUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'update_status',
          marker_id: marker.marker_id,
          research_post_id: marker.research_post_id,
          post_layer: marker.post_layer || state.postLayer,
          upload_status: status
        }),
        redirect: 'follow'
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || `HTTP ${response.status}`);
      marker.status = status;
      const completedLabel = status === 'checked' ? '承認しました' : '拒否しました';
      pulseSelection(completedLabel, 'confirm');
      closeDetail();
    } catch (error) {
      els.reviewMessage.textContent = `更新失敗: ${error.message}`;
      els.approveMarker.disabled = false;
      els.rejectMarker.disabled = false;
    } finally {
      hideLoading();
    }
  }

  function moveReviewChoice(direction) {
    if (!state.detailOpen || state.dataSource !== 'apps-script') return false;
    state.reviewChoice = direction < 0 ? 'checked' : 'rejected';
    state.detailFocus = state.reviewChoice;
    const label = state.reviewChoice === 'checked' ? '承認' : '拒否';
    pulseSelection(label, 'select');
    render();
    return true;
  }

  function moveDetailFocus(delta) {
    if (!state.detailOpen) return;
    const order = state.dataSource === 'apps-script'
      ? ['close', 'checked', 'rejected']
      : ['close'];
    const current = Math.max(0, order.indexOf(state.detailFocus));
    state.detailFocus = order[(current + delta + order.length) % order.length];
    if (state.detailFocus !== 'close') state.reviewChoice = state.detailFocus;
    const labels = { close: '閉じる', checked: '承認', rejected: '拒否' };
    pulseSelection(labels[state.detailFocus], 'select');
    render();
  }

  function normalizeGestureName(name) {
    if (!name) return '';
    const raw = String(name).toLowerCase();
    const aliases = { up: 'up', swipeup: 'up', swipe_up: 'up', down: 'down', swipedown: 'down', swipe_down: 'down', gps: 'gps', location: 'permission', permission: 'permission', center: 'center', middle: 'space', previous: 'left', prev: 'left', swipeleft: 'right', swipe_left: 'right', nextright: 'right', next: 'right', swiperight: 'left', swipe_right: 'left', pinch: 'select', tap: 'select', confirm: 'select', escape: 'back', close: 'back', cancel: 'back', mode: 'mode', map: 'mode', toggle: 'mode', third: 'mode', thirdperson: 'mode', first: 'mode', firstperson: 'mode' };
    return aliases[raw] || raw;
  }

  function selectNearestToThirdPersonFront() {
    if (!state.position || !state.markerMetrics.length) return;
    const maxMapDistance = Number(window.THIRD_PERSON_MAP_RADIUS_METERS || 300);
    let best = null;
    for (const item of state.markerMetrics) {
      if (!Number.isFinite(item.distance) || item.distance > maxMapDistance) continue;
      const diff = Math.abs(signedAngleDiff(item.bearing, getThirdPersonCameraHeading()));
      const score = diff * 4 + item.distance / 10;
      if (!best || score < best.score) best = { item, score };
    }
    if (best) { state.thirdSelectedIndex = best.item.index; syncLegacySelectedIndex(); }
  }

  function rotateThirdPerson(deltaDeg) {
    state.thirdPersonYaw = signedAngleDiff(state.thirdPersonYaw + deltaDeg, 0);
    state.detailOpen = false;
    selectNearestToThirdPersonFront();
    const marker = state.markers[getActiveSelectedIndex()];
    render();
  }

  let lastGesture = { name: '', at: 0 };
  async function handleGesture(name) {
    if (state.busy) return;
    const gesture = normalizeGestureName(name);
    const now = performance.now();
    if (!gesture) return;
    if (!state.appStarted) {
      if (gesture === 'select') await startApplication();
      return;
    }
    if (gesture === lastGesture.name && now - lastGesture.at < 320) return;
    lastGesture = { name: gesture, at: now };

    if (state.detailOpen) {
      if (gesture === 'up') moveDetailFocus(-1);
      else if (gesture === 'down') moveDetailFocus(1);
      else if (gesture === 'left' || gesture === 'right') moveReviewChoice(gesture === 'left' ? -1 : 1);
      else if (gesture === 'select') await activateFocusedControl();
      else if (gesture === 'back') closeDetail();
      return;
    }

    if (gesture === 'up') { moveFocus(-1); return; }
    if (gesture === 'down') { moveFocus(1); return; }
    if (gesture === 'mode') { setFocusZone('mode'); return; }
    if (gesture === 'gps' || gesture === 'permission') { setFocusZone('permission'); return; }
    if (gesture === 'center' || gesture === 'space') { setFocusZone('space'); return; }

    if (gesture === 'left' || gesture === 'right') {
      if (state.focusZone !== 'space') {
        pulseSelection('視界中央で有効', 'focus');
        updateInteractionHint();
        return;
      }
      if (state.viewMode === 'third') {
        // 3人称では左右入力による手動回転を無効化。
        // 方角は顔の向き（IMU）だけで変える。
        pulseSelection('FACE HEADING', 'focus');
        render();
      }
      else select(gesture === 'left' ? -1 : 1);
      return;
    }

    switch (gesture) {
      case 'select': await activateFocusedControl(); break;
      case 'back': closeDetail(); setFocusZone('space', { silent: true }); break;
      default: break;
    }
  }


  async function requestGpsAndImu() {
    let imuError = null;
    try {
      await requestOrientationPermission();
      els.permissionBtn.textContent = 'GPS/IMU設定済み';
    } catch (e) {
      imuError = e;
      els.permissionBtn.textContent = 'GPS/IMU再設定';
    }
    await loadMarkers();
    await startGeolocation();
    if (imuError) pulseSelection(`IMU設定失敗: ${imuError.message}`, 'select');
    else pulseSelection('GPS/IMUを有効化しました', 'confirm');
    setFocusZone('space', { silent: true });
  }

  async function startApplication() {
    if (state.appStarted || state.appStarting) return;
    state.appStarting = true;
    els.startupPermissionBtn.disabled = true;
    els.startupPermissionBtn.textContent = 'GPS/IMUを設定中…';
    els.startupError.textContent = '';

    try {
      // Must run first and directly from the button/Band confirmation event.
      await requestOrientationPermission();
      els.permissionBtn.textContent = 'GPS/IMU設定済み';
      state.appStarted = true;
      els.startupGate.hidden = true;
      await Promise.all([loadMarkers(), startGeolocation()]);
      setFocusZone('space', { silent: true });
      render();
      pulseSelection('GPS/IMUを有効化しました', 'confirm');
    } catch (error) {
      console.warn('Application startup failed', error);
      els.startupError.textContent = `起動できません: ${error.message}`;
      els.startupPermissionBtn.disabled = false;
      els.startupPermissionBtn.textContent = 'GPSとIMUを設定して起動';
    } finally {
      state.appStarting = false;
    }
  }

  function setupInput() {
    document.addEventListener('keydown', ev => {
      if (ev.key === 'ArrowLeft') { ev.preventDefault(); handleGesture('left'); }
      if (ev.key === 'ArrowRight') { ev.preventDefault(); handleGesture('right'); }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); handleGesture('up'); }
      if (ev.key === 'ArrowDown') { ev.preventDefault(); handleGesture('down'); }
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); handleGesture('select'); }
      if (ev.key === 'Escape') handleGesture('back');
      if (ev.key.toLowerCase() === 'm' || ev.key === 'Tab') { ev.preventDefault(); handleGesture('mode'); }
    });
    window.addEventListener('neuralbandgesture', ev => handleGesture(ev.detail?.gesture));
    window.addEventListener('meta-neural-band', ev => handleGesture(ev.detail?.gesture));
    els.closeDetail.addEventListener('click', () => handleGesture('back'));
    els.approveMarker.addEventListener('click', () => updateMarkerStatus('checked'));
    els.rejectMarker.addEventListener('click', () => updateMarkerStatus('rejected'));
    els.spaceFocus?.addEventListener('click', () => setFocusZone('space'));
    els.modeToggleBtn.addEventListener('pointerenter', () => setFocusZone('mode', { silent: true }));
    els.permissionBtn.addEventListener('pointerenter', () => setFocusZone('permission', { silent: true }));
    els.modeToggleBtn.addEventListener('focus', () => setFocusZone('mode', { silent: true }));
    els.permissionBtn.addEventListener('focus', () => setFocusZone('permission', { silent: true }));
    els.modeToggleBtn.addEventListener('click', async () => { setFocusZone('mode', { silent: true }); await activateFocusedControl(); });
    els.permissionBtn.addEventListener('click', async () => { setFocusZone('permission', { silent: true }); await activateFocusedControl(); });
    els.startupPermissionBtn.addEventListener('click', startApplication);
  }

  setViewMode('first');
  setFocusZone('space', { silent: true });
  setupInput();
  updateGeoPermissionStatus();
  els.startupPermissionBtn.focus();
  render();
})();
