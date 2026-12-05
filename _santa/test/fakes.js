"use strict";
// In-memory stand-ins for the Apps Script services used by logic.js.

function makeDeps(opts) {
  opts = opts || {};
  var t = { now: opts.now || Date.UTC(2026, 11, 12, 12, 0) };
  var config = Object.assign({
    start: Date.UTC(2026, 11, 12, 11, 30),
    visitMin: 25,
    teamPin: "TEAMCODE",
    viewPin: "123456",
    photosUntil: null
  }, opts.config || {});
  var stops = opts.stops || [
    { name: "Thomas & Sini Family", area: "Fjerdingby", lat: 60.0, lon: 11.2, thanks: "" },
    { name: "Bibin & Tainu", area: "Oslo", lat: 59.92, lon: 10.84, thanks: "Custom thanks" },
    { name: "Aebgin & Sindhu", area: "Svelvik", lat: 59.61, lon: 10.41, thanks: "" }
  ];
  var events = [], photos = [], files = {}, reads = 0, fileSeq = 0, logs = [];
  var cacheMap = new Map();

  var store = {
    getConfig: function () { reads++; return Object.assign({}, config); },
    getStops: function () { reads++; return stops.map(function (s) { return Object.assign({}, s); }); },
    getEvents: function () { reads++; return events.map(function (e) { return Object.assign({}, e); }); },
    appendEvent: function (e) { events.push(Object.assign({}, e)); },
    markEventUndone: function (i) { events[i].undone = true; },
    getPhotos: function () { reads++; return photos.map(function (p) { return Object.assign({}, p); }); },
    appendPhoto: function (p) { photos.push(Object.assign({}, p)); },
    savePhoto: function (b64, name) { var id = "file" + (++fileSeq); files[id] = b64; return id; },
    readPhoto: function (id) { return files[id]; }
  };
  var cache = {
    get: function (k) { var v = cacheMap.get(k); if (!v || v.exp <= t.now) return null; return v.val; },
    put: function (k, val, sec) { cacheMap.set(k, { val: String(val), exp: t.now + sec * 1000 }); },
    remove: function (k) { cacheMap.delete(k); }
  };
  return {
    deps: {
      store: store,
      cache: cache,
      lock: { run: function (fn) { return fn(); } },
      now: function () { return t.now; },
      log: function (m) { logs.push(m); }
    },
    clock: t,
    config: config,
    events: events,
    photos: photos,
    files: files,
    logs: logs,
    reads: function () { return reads; }
  };
}

module.exports = { makeDeps: makeDeps };
