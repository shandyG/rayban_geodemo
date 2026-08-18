/**
 * Unity Research Marker Post Receiver
 *
 * Receives:
 * {
 *   metadata: {...},
 *   image_base64: "...",
 *   image_mime_type: "image/jpeg"
 * }
 *
 * Saves:
 * - JPG image to Google Drive
 * - metadata row to Google Sheets
 *
 * Returns:
 * {
 *   success: true,
 *   drive_url: "...",
 *   file_id: "...",
 *   message: "uploaded"
 * }
 */

// =========================
// Settings
// =========================

// 保存先DriveフォルダID。
// 空文字 "" の場合は My Drive のルートに保存されます。
// おすすめは専用フォルダを作って、そのフォルダIDを入れることです。
const DRIVE_FOLDER_ID = "";

// 書き込み先Spreadsheet ID。
// 空文字 "" の場合、このApps Scriptに紐づいたSpreadsheetを使います。
// スプレッドシートに紐づけていないStandalone Scriptの場合は、必ずIDを入れてください。
const SPREADSHEET_ID = "";

// 書き込み先シート名
const SHEET_NAME = "marker_posts";

// 簡易トークン認証を使う場合だけ設定。
// Unity側から token を送らないなら空文字のままでOK。
// 公開URLを知っている人の投稿を防ぎたい場合は使ってください。
const SHARED_SECRET = "";

// GET API settings
const DEFAULT_GET_LIMIT = 500;
const MAX_GET_LIMIT = 1000;

// trueにした場合だけ、新しくアップロードする画像をリンク閲覧可能にします。
// 既定値falseでは、現在のDrive共有設定を変更しません。
const MAKE_UPLOADED_FILES_PUBLIC = false;

// 公開GETレスポンスへ研究識別情報を含めるかどうか。
const PUBLIC_GET_FIELDS = {
  participant_id: false,
  session_id: false,
  task_id: false,
  raw_metadata_json: false
};

const ALWAYS_PUBLIC_GET_FIELDS = [
  "research_post_id",
  "marker_id",
  "marker_kind",
  "anchor_type",
  "title",
  "detail",
  "serialized_time",
  "latitude",
  "longitude",
  "altitude",
  "heading",
  "screenshot_filename",
  "metadata_filename",
  "media_type",
  "drive_url",
  "file_id",
  "upload_status",
  "server_message",
  "last_error",
  "timestamp_utc",
  "received_at",
  "condition"
];


// =========================
// Entry point
// =========================

/**
 * SVGMapから投稿一覧を取得するGET API。
 * /exec または /exec?action=list で一覧を返します。
 */
function doGet(e) {
  const action = e && e.parameter && e.parameter.action
    ? String(e.parameter.action)
    : "list";

  try {
    switch (action) {
      case "list":
        return getMarkerPosts(e || { parameter: {} });
      default:
        return jsonResponse({
          success: false,
          message: "Unknown action."
        });
    }
  } catch (error) {
    console.error("doGet failed", error && error.stack ? error.stack : error);
    return jsonResponse({
      success: false,
      message: "Failed to read marker posts."
    });
  }
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({
        success: false,
        drive_url: "",
        file_id: "",
        message: "No post data."
      });
    }

    const body = JSON.parse(e.postData.contents);

    if (SHARED_SECRET && body.token !== SHARED_SECRET) {
      return jsonResponse({
        success: false,
        drive_url: "",
        file_id: "",
        message: "Invalid token."
      });
    }

    const action = body.action || (e.parameter && e.parameter.action) || "upload";
    if (action === "update_status") {
      return updateMarkerStatus_(body);
    }

    if (!body.metadata) {
      return jsonResponse({
        success: false,
        drive_url: "",
        file_id: "",
        message: "Missing metadata."
      });
    }

    if (!body.image_base64) {
      return jsonResponse({
        success: false,
        drive_url: "",
        file_id: "",
        message: "Missing image_base64."
      });
    }

    const metadata = body.metadata;
    const imageMimeType = body.image_mime_type || "image/jpeg";

    const screenshotFilename =
      metadata.screenshot_filename ||
      metadata.research_post_id + ".jpg";

    const imageFile = saveImageToDrive(
      body.image_base64,
      imageMimeType,
      screenshotFilename
    );

    const driveUrl = imageFile.getUrl();
    const fileId = imageFile.getId();

    appendMetadataToSheet(metadata, driveUrl, fileId);

    return jsonResponse({
      success: true,
      drive_url: driveUrl,
      file_id: fileId,
      message: "uploaded"
    });

  } catch (error) {
    return jsonResponse({
      success: false,
      drive_url: "",
      file_id: "",
      message: String(error && error.stack ? error.stack : error)
    });
  }
}


// =========================
// Drive
// =========================

function saveImageToDrive(base64String, mimeType, filename) {
  const bytes = Utilities.base64Decode(base64String);
  const blob = Utilities.newBlob(bytes, mimeType, filename);

  let imageFile;

  if (DRIVE_FOLDER_ID && DRIVE_FOLDER_ID.trim() !== "") {
    const folder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
    imageFile = folder.createFile(blob);
  } else {
    imageFile = DriveApp.createFile(blob);
  }

  if (MAKE_UPLOADED_FILES_PUBLIC) {
    imageFile.setSharing(
      DriveApp.Access.ANYONE_WITH_LINK,
      DriveApp.Permission.VIEW
    );
  }

  return imageFile;
}


// =========================
// Sheets
// =========================

function appendMetadataToSheet(metadata, driveUrl, fileId) {
  const spreadsheet = getSpreadsheet();
  const sheet = getOrCreateSheet(spreadsheet, SHEET_NAME);

  ensureHeader(sheet);

  const marker = metadata.marker || {};
  const eunRotation = marker.eun_rotation || {};

  const row = [
    new Date(),

    metadata.research_post_id || "",
    metadata.participant_id || "",
    metadata.session_id || "",
    metadata.task_id || "",
    metadata.condition || "",
    metadata.timestamp_utc || "",

    marker.marker_id || "",
    marker.marker_kind || "",
    marker.anchor_type || "",
    marker.title || "",
    marker.detail || "",
    marker.serialized_time || "",

    marker.latitude || "",
    marker.longitude || "",
    marker.altitude || "",
    marker.heading || "",

    eunRotation.x || "",
    eunRotation.y || "",
    eunRotation.z || "",
    eunRotation.w || "",

    metadata.screenshot_filename || "",
    metadata.metadata_filename || "",
    metadata.media_type || "",

    driveUrl || "",
    fileId || "",

    metadata.upload_status || "",
    metadata.server_message || "",
    metadata.last_error || "",

    JSON.stringify(metadata)
  ];

  sheet.appendRow(row);
}

/**
 * Review a marker post. checked = approved, rejected = rejected.
 * A script lock prevents two reviewers from overwriting each other.
 */
function updateMarkerStatus_(body) {
  const nextStatus = String(body.upload_status || "").trim().toLowerCase();
  if (["checked", "rejected"].indexOf(nextStatus) === -1) {
    return jsonResponse({ success: false, message: "Invalid upload_status." });
  }

  const markerId = String(body.marker_id || "").trim();
  const researchPostId = String(body.research_post_id || "").trim();
  if (!markerId && !researchPostId) {
    return jsonResponse({ success: false, message: "marker_id or research_post_id is required." });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const spreadsheet = getSpreadsheet();
    const sheet = spreadsheet.getSheetByName(SHEET_NAME);
    if (!sheet || sheet.getLastRow() < 2) {
      return jsonResponse({ success: false, message: "marker_posts is empty." });
    }

    const values = sheet.getDataRange().getValues();
    const headers = values[0].map(function(value) { return String(value).trim(); });
    const indexes = buildHeaderIndexes_(headers);
    if (indexes.upload_status === undefined) {
      return jsonResponse({ success: false, message: "upload_status column is missing." });
    }

    for (let rowIndex = 1; rowIndex < values.length; rowIndex += 1) {
      const rowMarkerId = indexes.marker_id === undefined ? "" : String(values[rowIndex][indexes.marker_id]).trim();
      const rowPostId = indexes.research_post_id === undefined ? "" : String(values[rowIndex][indexes.research_post_id]).trim();
      const matches = (markerId && rowMarkerId === markerId) || (researchPostId && rowPostId === researchPostId);
      if (!matches) continue;

      sheet.getRange(rowIndex + 1, indexes.upload_status + 1).setValue(nextStatus);
      SpreadsheetApp.flush();
      return jsonResponse({
        success: true,
        marker_id: rowMarkerId,
        research_post_id: rowPostId,
        upload_status: nextStatus
      });
    }

    return jsonResponse({ success: false, message: "Marker not found." });
  } finally {
    lock.releaseLock();
  }
}

function getSpreadsheet() {
  if (SPREADSHEET_ID && SPREADSHEET_ID.trim() !== "") {
    return SpreadsheetApp.openById(SPREADSHEET_ID);
  }

  const active = SpreadsheetApp.getActiveSpreadsheet();

  if (!active) {
    throw new Error(
      "No active spreadsheet. Please set SPREADSHEET_ID for standalone Apps Script."
    );
  }

  return active;
}

function getOrCreateSheet(spreadsheet, sheetName) {
  let sheet = spreadsheet.getSheetByName(sheetName);

  if (!sheet) {
    sheet = spreadsheet.insertSheet(sheetName);
  }

  return sheet;
}

function ensureHeader(sheet) {
  if (sheet.getLastRow() > 0) {
    return;
  }

  const header = [
    "received_at",

    "research_post_id",
    "participant_id",
    "session_id",
    "task_id",
    "condition",
    "timestamp_utc",

    "marker_id",
    "marker_kind",
    "anchor_type",
    "title",
    "detail",
    "serialized_time",

    "latitude",
    "longitude",
    "altitude",
    "heading",

    "eun_rotation_x",
    "eun_rotation_y",
    "eun_rotation_z",
    "eun_rotation_w",

    "screenshot_filename",
    "metadata_filename",
    "media_type",

    "drive_url",
    "file_id",

    "upload_status",
    "server_message",
    "last_error",

    "raw_metadata_json"
  ];

  sheet.appendRow(header);
}


// =========================
// Response helper
// =========================

function jsonResponse(object) {
  return ContentService
    .createTextOutput(JSON.stringify(object))
    .setMimeType(ContentService.MimeType.JSON);
}


// =========================
// GET API
// =========================

function getMarkerPosts(e) {
  const params = e && e.parameter ? e.parameter : {};
  const spreadsheet = getSpreadsheet();
  const sheet = spreadsheet.getSheetByName(SHEET_NAME);

  if (!sheet || sheet.getLastRow() < 2 || sheet.getLastColumn() < 1) {
    return markerListResponse_([]);
  }

  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(function(value) {
    return String(value).trim();
  });
  const headerIndexes = buildHeaderIndexes_(headers);

  ["latitude", "longitude"].forEach(function(name) {
    if (headerIndexes[name] === undefined) {
      throw new Error("Required column is missing: " + name);
    }
  });

  const limit = parseGetLimit_(params.limit);
  const since = parseDateOrNull_(params.since);
  const markers = [];
  let skippedCount = 0;

  for (let rowIndex = 1; rowIndex < values.length; rowIndex += 1) {
    const row = values[rowIndex];

    if (row.every(function(value) {
      return value === "" || value === null;
    })) {
      continue;
    }

    try {
      const record = rowToRecord_(headers, row);
      const latitude = Number(record.latitude);
      const longitude = Number(record.longitude);

      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) {
        skippedCount += 1;
        console.warn(
          "Skipping marker_posts row " +
          (rowIndex + 1) +
          ": invalid coordinates."
        );
        continue;
      }

      record.latitude = latitude;
      record.longitude = longitude;
      record.altitude = numberOrOriginal_(record.altitude);
      record.heading = numberOrOriginal_(record.heading);

      if (
        !matchesFilter_(record.marker_kind, params.marker_kind) ||
        !matchesFilter_(record.condition, params.condition) ||
        !matchesFilter_(record.anchor_type, params.anchor_type) ||
        !matchesFilter_(record.upload_status, params.upload_status)
      ) {
        continue;
      }

      // 更新日時専用列がないため、この優先順で一覧の日時を判定します。
      const sortDate = firstValidDate_(
        record.timestamp_utc,
        record.received_at,
        record.serialized_time
      );

      // 日付を解釈できない行は、sinceで誤って隠さず一覧に残します。
      if (since && sortDate && sortDate.getTime() < since.getTime()) {
        continue;
      }

      const marker = buildPublicMarker_(record);
      marker.eun_rotation = {
        x: numberOrOriginal_(record.eun_rotation_x),
        y: numberOrOriginal_(record.eun_rotation_y),
        z: numberOrOriginal_(record.eun_rotation_z),
        w: numberOrOriginal_(record.eun_rotation_w)
      };
      marker.image_url = buildDriveImageUrl(record.file_id);
      marker.__sortTime = sortDate
        ? sortDate.getTime()
        : Number.NEGATIVE_INFINITY;
      marker.__rowIndex = rowIndex;
      markers.push(marker);

    } catch (rowError) {
      skippedCount += 1;
      console.warn(
        "Skipping marker_posts row " +
        (rowIndex + 1) +
        ": " +
        String(rowError)
      );
    }
  }

  markers.sort(function(a, b) {
    return b.__sortTime - a.__sortTime || b.__rowIndex - a.__rowIndex;
  });

  const result = markers.slice(0, limit).map(function(marker) {
    delete marker.__sortTime;
    delete marker.__rowIndex;
    return marker;
  });

  console.log(
    "getMarkerPosts returned=" +
    result.length +
    " skipped=" +
    skippedCount
  );

  return markerListResponse_(result);
}

function markerListResponse_(markers) {
  return jsonResponse({
    success: true,
    count: markers.length,
    generated_at: new Date().toISOString(),
    markers: markers
  });
}

function buildHeaderIndexes_(headers) {
  return headers.reduce(function(result, name, index) {
    if (name) {
      result[name] = index;
    }
    return result;
  }, {});
}

function rowToRecord_(headers, row) {
  return headers.reduce(function(result, name, index) {
    if (name) {
      result[name] = normalizeCellValue(row[index]);
    }
    return result;
  }, {});
}

function buildPublicMarker_(record) {
  const marker = {};

  ALWAYS_PUBLIC_GET_FIELDS.forEach(function(name) {
    marker[name] = record[name] === undefined ? "" : record[name];
  });

  Object.keys(PUBLIC_GET_FIELDS).forEach(function(name) {
    if (PUBLIC_GET_FIELDS[name]) {
      marker[name] = record[name] === undefined ? "" : record[name];
    }
  });

  return marker;
}

function normalizeCellValue(value) {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

function buildDriveImageUrl(fileId) {
  if (!fileId) {
    return "";
  }

  return "https://drive.google.com/thumbnail?id=" +
    encodeURIComponent(String(fileId)) +
    "&sz=w1200";
}

function parseGetLimit_(value) {
  const parsed = parseInt(value, 10);

  if (!Number.isFinite(parsed)) {
    return DEFAULT_GET_LIMIT;
  }

  return Math.min(MAX_GET_LIMIT, Math.max(1, parsed));
}

function parseDateOrNull_(value) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function firstValidDate_() {
  for (let index = 0; index < arguments.length; index += 1) {
    const date = parseDateOrNull_(arguments[index]);
    if (date) {
      return date;
    }
  }
  return null;
}

function numberOrOriginal_(value) {
  if (value === "" || value === null || value === undefined) {
    return "";
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : value;
}

function matchesFilter_(actual, expected) {
  if (!expected) {
    return true;
  }

  return String(actual || "").trim().toLowerCase() ===
    String(expected).trim().toLowerCase();
}


// =========================
// Optional test
// =========================

function testDoPost() {
  const dummy = {
    postData: {
      contents: JSON.stringify({
        metadata: {
          research_post_id: "test_post_001",
          participant_id: "P001",
          session_id: "S001",
          task_id: "task_01",
          condition: "AR",
          timestamp_utc: new Date().toISOString(),
          marker: {
            marker_id: "marker_001",
            marker_kind: "Warning",
            anchor_type: "Geospatial",
            title: "Test marker",
            detail: "This is a test marker.",
            serialized_time: new Date().toString(),
            latitude: 35.0,
            longitude: 139.0,
            altitude: 10.5,
            heading: 0,
            eun_rotation: {
              x: 0,
              y: 0,
              z: 0,
              w: 1
            }
          },
          screenshot_filename: "test_post_001.jpg",
          metadata_filename: "test_post_001.json",
          media_type: "photo",
          upload_status: "pending",
          server_message: "",
          last_error: ""
        },
        image_base64: createTinyTestJpegBase64(),
        image_mime_type: "image/jpeg"
      })
    }
  };

  const result = doPost(dummy);
  Logger.log(result.getContent());
}

function testDoGet() {
  const dummyEvent = {
    parameter: {
      action: "list",
      limit: "10"
    }
  };

  const result = doGet(dummyEvent);
  Logger.log(result.getContent());
}

function createTinyTestJpegBase64() {
  // 1x1 px dummy JPEG-like dataではなく、Apps Script上でBlob生成確認用の簡易テキストをbase64化。
  // 実際のUnity投稿では正しいJPEG base64が送られます。
  return Utilities.base64Encode("dummy image data");
}
