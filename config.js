// Google Apps Script Web App endpoint.
// 例: https://script.google.com/macros/s/AKfycbxxxxxxxxxxxxxxxx/exec
// 空のままだと markers.js のローカルデータを使います。
window.APPS_SCRIPT_WEBAPP_URL = "https://script.google.com/macros/s/AKfycbzwChY1kvtrYKIPXrNi8PflXG-OatGP0OJ98gavQnjYNAMY_aBPXF5DDnAMD70W1gVadw/exec";

// Apps Scriptから読み込む形式。AR表示には緯度経度が必要なので geojson を推奨。
window.MARKER_SOURCE_FORMAT = "marker_posts";

// 表示対象の最大距離。nullなら距離で絞りません。
window.MARKER_RADIUS_METERS = 1200;


// 3人称モードの地図設定。
// leaflet_osm: OpenStreetMapタイルをLeafletで表示
// none: 地図タイルなしで疑似3Dグリッドのみ表示
window.THIRD_PERSON_BASE_MAP = "leaflet_osm";
window.THIRD_PERSON_MAP_RADIUS_METERS = 300;
window.THIRD_PERSON_MAP_ZOOM = 17;
