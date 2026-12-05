"use strict";
// Minimal in-memory mocks of the Apps Script services used by Code.gs.
var fs = require("node:fs");
var path = require("node:path");
var vm = require("node:vm");
var crypto = require("node:crypto");

function colIndex(letter) { return letter.toUpperCase().charCodeAt(0) - 64; }

function makeSheet(name) {
  var data = [];
  var sheet = {
    name: name,
    data: data,
    getLastRow: function () { return data.length; },
    appendRow: function (row) { data.push(row.slice()); },
    setFrozenRows: function () {},
    getRange: function (a, b, c, d) {
      if (typeof a === "string") return range(1, colIndex(a[0]), Math.max(1, data.length), 1);
      return range(a, b, c || 1, d || 1);
    }
  };
  function range(row, col, nr, nc) {
    var r = {
      getValues: function () {
        var out = [];
        for (var i = 0; i < nr; i++) {
          var src = data[row - 1 + i] || [], line = [];
          for (var j = 0; j < nc; j++) line.push(src[col - 1 + j] === undefined ? "" : src[col - 1 + j]);
          out.push(line);
        }
        return out;
      },
      setValues: function (vals) {
        vals.forEach(function (line, i) {
          var rr = row - 1 + i;
          while (data.length <= rr) data.push([]);
          line.forEach(function (v, j) { data[rr][col - 1 + j] = v; });
        });
        return r;
      },
      setValue: function (v) { return r.setValues([[v]]); },
      setNumberFormat: function () { return r; },
      setFontWeight: function () { return r; }
    };
    return r;
  }
  return sheet;
}

function makeGas() {
  var sheets = {}, cache = new Map(), files = {}, seq = 0, logs = [];
  var ss = {
    tz: null,
    setSpreadsheetTimeZone: function (tz) { ss.tz = tz; },
    getSheetByName: function (n) { return sheets[n] || null; },
    insertSheet: function (n) { sheets[n] = makeSheet(n); return sheets[n]; }
  };
  var g = {
    console: { log: function (m) { logs.push(String(m)); }, error: function (m) { logs.push("ERR " + m); } },
    Logger: { log: function (m) { logs.push(String(m)); } },
    SpreadsheetApp: {
      getActiveSpreadsheet: function () { return ss; },
      flush: function () {},
      getUi: function () { throw new Error("Cannot call SpreadsheetApp.getUi() from this context."); }
    },
    DriveApp: {
      createFolder: function (name) { var id = "folder" + (++seq); return { getId: function () { return id; } }; },
      getFolderById: function () {
        return { createFile: function (blob) { var id = "file" + (++seq); files[id] = blob.bytes; return { getId: function () { return id; } }; } };
      },
      getFileById: function (id) { return { getBlob: function () { return { getBytes: function () { return files[id]; } }; } }; }
    },
    CacheService: {
      getScriptCache: function () {
        return {
          get: function (k) { return cache.has(k) ? cache.get(k) : null; },
          put: function (k, v) { cache.set(k, String(v)); },
          remove: function (k) { cache.delete(k); },
          removeAll: function (ks) { ks.forEach(function (k) { cache.delete(k); }); }
        };
      }
    },
    LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } },
    Utilities: {
      getUuid: function () { return crypto.randomUUID(); },
      base64Decode: function (s) { return Array.from(Buffer.from(s, "base64")); },
      base64Encode: function (bytes) { return Buffer.from(bytes).toString("base64"); },
      newBlob: function (bytes, type, name) { return { bytes: bytes, type: type, name: name }; },
      // December in Oslo is UTC+1, which is all these tests need.
      parseDate: function (text) { return new Date(text.replace(" ", "T") + ":00+01:00"); }
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: function (s) { var o = { content: s, setMimeType: function (m) { o.mime = m; return o; } }; return o; }
    }
  };
  var ctx = vm.createContext(g);
  var dir = path.join(__dirname, "..", "apps-script");
  vm.runInContext(fs.readFileSync(path.join(dir, "logic.js"), "utf8"), ctx, { filename: "logic.gs" });
  vm.runInContext(fs.readFileSync(path.join(dir, "Code.gs"), "utf8"), ctx, { filename: "Code.gs" });
  return { ctx: ctx, sheets: sheets, ss: ss, cache: cache, files: files, logs: logs };
}

module.exports = { makeGas: makeGas };
