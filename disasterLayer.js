"use strict";

const CONFIG = {
  apiUrl: "https://script.google.com/macros/s/AKfycbzwChY1kvtrYKIPXrNi8PflXG-OatGP0OJ98gavQnjYNAMY_aBPXF5DDnAMD70W1gVadw/exec",
  refreshIntervalMs: 60000,
  enableAutoRefresh: false,
  requestLimit: 500,
  uploadStatus: "checked",
  postLayer: "normal"
};

const PROPERTY_NAMES = [
  "research_post_id", "marker_id", "marker_kind", "anchor_type", "title", "detail",
  "latitude", "longitude", "altitude", "condition", "upload_status", "timestamp_utc",
  "received_at", "image_url", "drive_url"
];
const MARKER_IDS = new Set(["flood", "hazard", "fire", "building_damage", "other"]);
let allMarkers = [];
let autoRefreshTimer = null;

window.addEventListener("load", initialize);

async function initialize() {
  document.getElementById("refreshButton").addEventListener("click", loadMarkers);
  document.getElementById("kindFilter").addEventListener("change", renderFilteredMarkers);
  document.getElementById("conditionFilter").addEventListener("change", renderFilteredMarkers);
  svgImage.documentElement.setAttribute("property", PROPERTY_NAMES.join(","));
  svgMap.setShowPoiProperty(showMarkerProperty, layerID);
  await loadMarkers();
  if (CONFIG.enableAutoRefresh && CONFIG.refreshIntervalMs > 0) {
    autoRefreshTimer = window.setInterval(loadMarkers, CONFIG.refreshIntervalMs);
  }
}

async function loadMarkers() {
  if (!isConfiguredUrl(CONFIG.apiUrl)) {
    showError("Apps Script URLが未設定です。disasterLayer.js の CONFIG.apiUrl を設定してください。");
    setStatus("設定が必要です");
    return;
  }
  setLoading(true);
  clearError();
  try {
    const stateUrl = new URL(CONFIG.apiUrl);
    stateUrl.searchParams.set("action", "app_state");
    stateUrl.searchParams.set("t", String(Date.now()));
    const stateResponse = await fetch(stateUrl.toString(), { cache: "no-store" });
    if (!stateResponse.ok) throw new Error(`App state HTTP ${stateResponse.status}`);
    const appState = await stateResponse.json();
    if (!appState || appState.success !== true) throw new Error(appState?.message || "EmergencyEventsを取得できません。");
    CONFIG.postLayer = appState.emergency_active === true ? "emergency" : "normal";

    const url = new URL(CONFIG.apiUrl);
    url.searchParams.set("action", "list");
    url.searchParams.set("post_layer", CONFIG.postLayer);
    url.searchParams.set("limit", String(CONFIG.requestLimit));
    url.searchParams.set("upload_status", CONFIG.uploadStatus);
    url.searchParams.set("t", String(Date.now()));
    const response = await fetch(url.toString(), { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("json")) throw new Error("JSONではない応答を受信しました。Apps Scriptの公開権限と /exec URLを確認してください。");
    const payload = await response.json();
    if (!payload || payload.success !== true) throw new Error(payload?.message || "APIが success: false を返しました。");
    if (!Array.isArray(payload.markers)) throw new Error("API応答の markers が配列ではありません。");
    allMarkers = payload.markers
      .filter(marker => matchesUploadStatus(marker, CONFIG.uploadStatus))
      .filter(isValidMarker);
    updateFilterOptions(allMarkers);
    renderFilteredMarkers();
    document.getElementById("lastUpdated").textContent = `最終更新: ${new Date().toLocaleString()}`;
  } catch (error) {
    console.error("[disasterLayer] marker loading failed", error);
    showError(`投稿を取得できませんでした: ${error.message}`);
  } finally {
    setLoading(false);
  }
}

function isValidMarker(marker) {
  const latitude = Number(marker?.latitude);
  const longitude = Number(marker?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    console.warn("[disasterLayer] invalid coordinates; skipped", marker?.marker_id || marker?.research_post_id);
    return false;
  }
  marker.latitude = latitude;
  marker.longitude = longitude;
  if (marker.altitude !== "" && marker.altitude != null && Number.isFinite(Number(marker.altitude))) marker.altitude = Number(marker.altitude);
  return true;
}

function matchesUploadStatus(marker, expectedStatus) {
  if (!expectedStatus) return true;
  return String(marker?.upload_status || "").trim().toLowerCase() ===
    String(expectedStatus).trim().toLowerCase();
}

function renderFilteredMarkers() {
  const kind = document.getElementById("kindFilter").value;
  const condition = document.getElementById("conditionFilter").value;
  const markers = allMarkers.filter(item => (!kind || item.marker_kind === kind) && (!condition || item.condition === condition));
  const container = svgImage.getElementById("markers");
  while (container.firstChild) container.removeChild(container.firstChild);
  const seen = new Set();
  markers.forEach(marker => {
    const key = markerKey(marker);
    if (seen.has(key)) return;
    seen.add(key);
    const use = svgImage.createElementNS("http://www.w3.org/2000/svg", "use");
    const markerId = normalizeMarkerKind(marker.marker_kind);
    use.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", `#marker-${markerId}`);
    use.setAttribute("transform", `ref(svg,${marker.longitude},${-marker.latitude})`);
    use.setAttribute("content", toCsv(PROPERTY_NAMES.map(name => marker[name] ?? "")));
    use.setAttribute("data-title", marker.title || marker.marker_kind || "防災投稿");
    use.setAttribute("data-layername", "防災投稿");
    container.appendChild(use);
  });
  document.getElementById("postCount").textContent = String(seen.size);
  setStatus(seen.size ? `${seen.size}件を表示中` : "表示対象の投稿はありません");
  svgMap.refreshScreen();
}

function markerKey(marker) {
  return String(marker.marker_id || marker.research_post_id || `${marker.latitude}:${marker.longitude}:${marker.timestamp_utc || marker.received_at || ""}`);
}

function normalizeMarkerKind(value) {
  const normalized = String(value || "other")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return MARKER_IDS.has(normalized) ? normalized : "other";
}

function updateFilterOptions(markers) {
  replaceOptions("kindFilter", markers.map(item => item.marker_kind));
  replaceOptions("conditionFilter", markers.map(item => item.condition));
}

function replaceOptions(id, values) {
  const select = document.getElementById(id);
  const selected = select.value;
  while (select.options.length > 1) select.remove(1);
  [...new Set(values.filter(Boolean).map(String))].sort().forEach(value => select.add(new Option(value, value)));
  if ([...select.options].some(option => option.value === selected)) select.value = selected;
}

function showMarkerProperty(target) {
  const values = svgMap.parseEscapedCsvLine(target.getAttribute("content") || "");
  const marker = Object.fromEntries(PROPERTY_NAMES.map((name, index) => [name, values[index] || ""]));
  const rows = ["title", "detail", "marker_kind", "anchor_type", "condition", "timestamp_utc", "received_at", "latitude", "longitude", "altitude", "upload_status"]
    .map(name => `<tr><th>${escapeHtml(name)}</th><td>${escapeHtml(marker[name])}</td></tr>`).join("");
  const hasImage = Boolean(marker.image_url);
  const image = hasImage
    ? `<img src="${escapeAttribute(marker.image_url)}" alt="投稿画像" referrerpolicy="no-referrer" style="display:block;max-width:100%;max-height:240px;margin:12px auto 0" onload="if(this.nextElementSibling)this.nextElementSibling.hidden=true" onerror="this.hidden=true;if(this.nextElementSibling)this.nextElementSibling.hidden=false">`
    : "";
  const link = marker.drive_url
    ? `<p${hasImage ? " hidden" : ""}><a href="${escapeAttribute(marker.drive_url)}" target="_blank" rel="noopener noreferrer">画像を表示できないため、Google Driveで開く</a></p>`
    : "";
  const media = image || link ? `<div class="post-media">${image}${link}</div>` : "";
  svgMap.showModal(`<div class="disaster-popup"><table>${rows}</table>${media}</div>`, 360, 420);
}

function toCsv(values) {
  return values.map(value => `"${String(value).replaceAll('"', '""')}"`).join(",");
}
function escapeHtml(value) { return String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch])); }
function escapeAttribute(value) { return escapeHtml(value).replace(/`/g, "&#96;"); }
function isConfiguredUrl(value) { return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(?:\?|$)/.test(value); }
function setLoading(loading) { document.getElementById("refreshButton").disabled = loading; if (loading) setStatus("読み込み中…"); }
function setStatus(message) { document.getElementById("status").textContent = message; }
function showError(message) { const node = document.getElementById("error"); node.textContent = message; node.hidden = false; }
function clearError() { const node = document.getElementById("error"); node.textContent = ""; node.hidden = true; }

window.addEventListener("unload", () => { if (autoRefreshTimer) clearInterval(autoRefreshTimer); });
