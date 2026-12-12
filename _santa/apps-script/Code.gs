// Santa live tracking: Apps Script entry points and Google Sheet / Drive storage.
// Paste logic.js into this project as a second file (logic.gs). See _santa/SETUP.md.
//
// Only doGet/doPost are reachable from the web. setup/newPins/onOpen are for the editor
// and the Sheet menu; this project serves no HtmlService page, so google.script.run
// cannot reach them.

var HEADERS_ = {
  Config: ["key", "value"],
  Stops: ["order", "name", "area", "lat", "lon", "thanks", "drive"],
  Events: ["at", "stop", "kind", "recordedAt", "undone"],
  Photos: ["id", "stop", "at", "undone"]
};

var DEMO_STOPS_ = [
  ["Thomas & Sini Family", "Fjerdingby", 59.93, 11.03, 45],
  ["Bibin & Tainu Family", "Oslo", 59.93, 10.80, 30],
  ["Melwin & Jainy Family", "Asker", 59.83, 10.43, 45],
  ["Binny & Jibsa Family", "Røyken", 59.75, 10.40, 30],
  ["Vineeth & Tinu Family", "Lierskogen", 59.80, 10.31, 30],
  ["Torbjørn & Seeba Family", "Sandvika", 59.89, 10.52, 20],
  ["Stalin & Seema Family", "Lommedalen", 59.95, 10.46, 25],
  ["Riju & Jinny Family", "Oslo", 59.94, 10.68, 30]
];

function doGet(e) {
  return json_(safeHandle_({ method: "GET", params: (e && e.parameter) || {}, body: {} }));
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || "null");
  } catch (err) {
    return json_({ error: "bad request" });
  }
  return json_(safeHandle_({ method: "POST", params: {}, body: body }));
}

function safeHandle_(req) {
  try {
    return handle_(req, deps_());
  } catch (err) {
    console.error(err);
    return { error: "server" };
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function toMs_(v) {
  if (v && typeof v.getTime === "function") return v.getTime();
  if (v === "" || v == null) return null;
  if (typeof v === "number") return v;
  var t = Date.parse(v);
  return isNaN(t) ? null : t;
}

function isTrue_(v) {
  return v === true || String(v).toUpperCase() === "TRUE";
}

function sheet_(name) {
  var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!s) throw new Error("Missing tab " + name + ". Run setup from the Santa menu.");
  return s;
}

function rows_(name) {
  var s = sheet_(name), last = s.getLastRow();
  if (last < 2) return [];
  return s.getRange(2, 1, last - 1, HEADERS_[name].length).getValues();
}

function configMap_() {
  var o = {};
  rows_("Config").forEach(function (r) { if (r[0] !== "") o[String(r[0]).trim()] = r[1]; });
  return o;
}

function deps_() {
  var cfgMemo = null, stopsMemo = null;
  var store = {
    getConfig: function () {
      if (cfgMemo) return cfgMemo;
      var o = configMap_();
      cfgMemo = {
        start: toMs_(o.start),
        visitMin: Number(o.visitMin) || 25,
        teamPin: String(o.teamPin == null ? "" : o.teamPin),
        viewPin: String(o.viewPin == null ? "" : o.viewPin),
        photosFolderId: String(o.photosFolderId || ""),
        photosUntil: toMs_(o.photosUntil)
      };
      return cfgMemo;
    },
    getStops: function () {
      if (stopsMemo) return stopsMemo;
      stopsMemo = rows_("Stops")
        .filter(function (r) { return String(r[1]).trim() !== ""; })
        .sort(function (a, b) { return Number(a[0]) - Number(b[0]); })
        .map(function (r) { return { name: r[1], area: r[2], lat: Number(r[3]), lon: Number(r[4]), thanks: r[5], drive: Number(r[6]) || 0 }; });
      return stopsMemo;
    },
    // Every Sheet row is returned so that the index matches the row; rows that are blank or
    // hand-edited into an invalid shape are treated as undone.
    getEvents: function () {
      return rows_("Events").map(function (r) {
        var kind = String(r[2]).trim(), stop = Number(r[1]), at = toMs_(r[0]);
        var valid = (kind === "arr" || kind === "dep") && r[1] !== "" && Math.floor(stop) === stop && at != null;
        return { at: at, stop: stop, kind: kind, recordedAt: toMs_(r[3]), undone: !valid || isTrue_(r[4]) };
      });
    },
    appendEvent: function (e) {
      sheet_("Events").appendRow([new Date(e.at), e.stop, e.kind, new Date(e.recordedAt), ""]);
    },
    markEventUndone: function (i) {
      sheet_("Events").getRange(i + 2, 5).setValue(true);
    },
    getPhotos: function () {
      return rows_("Photos").map(function (r) {
        return { id: String(r[0]), stop: Number(r[1]), at: toMs_(r[2]), undone: String(r[0]) === "" || isTrue_(r[3]) };
      });
    },
    appendPhoto: function (p) {
      sheet_("Photos").appendRow([p.id, p.stop, new Date(p.at), ""]);
    },
    savePhoto: function (b64, name) {
      var folder = DriveApp.getFolderById(store.getConfig().photosFolderId);
      var blob = Utilities.newBlob(Utilities.base64Decode(b64), "image/jpeg", name);
      return folder.createFile(blob).getId();
    },
    readPhoto: function (id) {
      return Utilities.base64Encode(DriveApp.getFileById(id).getBlob().getBytes());
    }
  };
  var sc = CacheService.getScriptCache();
  return {
    store: store,
    cache: {
      get: function (k) { return sc.get(k); },
      put: function (k, v, sec) { sc.put(k, v, sec); },
      remove: function (k) { sc.remove(k); }
    },
    lock: {
      run: function (fn) {
        var l = LockService.getScriptLock();
        l.waitLock(15000);
        try {
          var r = fn();
          SpreadsheetApp.flush();
          return r;
        } finally {
          l.releaseLock();
        }
      }
    },
    now: function () { return Date.now(); },
    log: function (m) { console.log(m); }
  };
}

function randInt_(max) {
  return parseInt(Utilities.getUuid().replace(/-/g, "").slice(0, 12), 16) % max;
}

function setConfig_(key, value, asText) {
  var s = sheet_("Config"), last = s.getLastRow(), row = 0;
  if (last >= 2) {
    var keys = s.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) if (String(keys[i][0]).trim() === key) { row = i + 2; break; }
  }
  if (!row) { s.appendRow([key, ""]); row = s.getLastRow(); }
  var cell = s.getRange(row, 2);
  if (asText) cell.setNumberFormat("@").setValue(String(value));
  else cell.setValue(value);
}

function osloDate_(text) {
  return Utilities.parseDate(text, "Europe/Oslo", "yyyy-MM-dd HH:mm");
}

/** Run once from the editor (or the Santa menu). Safe to run again: it only adds what is missing. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone("Europe/Oslo");
  Object.keys(HEADERS_).forEach(function (name) {
    var s = ss.getSheetByName(name) || ss.insertSheet(name);
    if (s.getLastRow() === 0) {
      s.appendRow(HEADERS_[name]);
      s.setFrozenRows(1);
      s.getRange(1, 1, 1, HEADERS_[name].length).setFontWeight("bold");
    }
  });
  sheet_("Events").getRange("A:A").setNumberFormat("yyyy-mm-dd hh:mm:ss");
  sheet_("Events").getRange("D:D").setNumberFormat("yyyy-mm-dd hh:mm:ss");
  sheet_("Photos").getRange("C:C").setNumberFormat("yyyy-mm-dd hh:mm:ss");

  var cfg = configMap_();
  if (!cfg.start) setConfig_("start", osloDate_("2026-12-12 12:15"));
  if (!cfg.visitMin) setConfig_("visitMin", 30);
  if (!cfg.photosUntil) setConfig_("photosUntil", osloDate_("2027-01-06 23:59"));
  if (!cfg.photosFolderId) setConfig_("photosFolderId", DriveApp.createFolder("Santa photos (private)").getId());
  // A blank viewPin is deliberate (photos open to all); only a missing team code triggers new codes.
  if (!cfg.teamPin) newPins();

  var stops = sheet_("Stops");
  if (stops.getLastRow() < 2) {
    stops.getRange(2, 1, DEMO_STOPS_.length, 7).setValues(DEMO_STOPS_.map(function (s, i) {
      return [i + 1, s[0], s[1], s[2], s[3], "", s[4]];
    }));
  }
  CacheService.getScriptCache().remove("state");
  Logger.log("Setup done. Team code and viewing PIN are on the Config tab.");
}

/** Makes a new team code and viewing PIN. Everyone has to sign in again. */
function newPins() {
  var team = genCode_(8, TEAM_ALPHABET_, randInt_);
  // Keep photos open if no photo PIN is set (blank viewPin); otherwise make a new one.
  var open = !String(configMap_().viewPin || "").trim() && !!configMap_().teamPin;
  var view = open ? "" : genCode_(1, "123456789", randInt_) + genCode_(5, DIGITS_, randInt_);
  setConfig_("teamPin", team, true);
  setConfig_("viewPin", view, true);
  CacheService.getScriptCache().removeAll([VIEW_FAIL_KEY_, VIEW_LOCK_KEY_, VIEW_LEVEL_KEY_]);
  Logger.log("Team code: " + team + "\nPhoto viewing PIN: " + (view || "(none, photos are open)"));
  try {
    SpreadsheetApp.getUi().alert("New PINs\n\nTeam code: " + team + "\nPhoto viewing PIN: " + (view || "(none, photos are open)"));
  } catch (err) {
    // No UI when run from the script editor; the Logger has the values.
  }
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu("🎅 Santa")
    .addItem("Set up / repair the sheet", "setup")
    .addItem("Make new PINs", "newPins")
    .addToUi();
}
