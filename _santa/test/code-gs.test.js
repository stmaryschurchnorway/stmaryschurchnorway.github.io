"use strict";
var test = require("node:test");
var assert = require("node:assert/strict");
var makeGas = require("./gas-mock.js").makeGas;

function cfg(g) {
  var o = {};
  g.sheets.Config.data.slice(1).forEach(function (r) { o[r[0]] = r[1]; });
  return o;
}
function get(g, params) { return JSON.parse(g.ctx.doGet({ parameter: params }).content); }
function post(g, body) { return JSON.parse(g.ctx.doPost({ postData: { contents: typeof body === "string" ? body : JSON.stringify(body) } }).content); }
function isDate(v) { return Object.prototype.toString.call(v) === "[object Date]"; }
function jpeg() { var b = Buffer.alloc(100, 1); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b.toString("base64"); }

test("setup creates tabs, PINs, folder and demo stops, and is idempotent", function () {
  var g = makeGas();
  g.ctx.setup();
  assert.equal(g.ss.tz, "Europe/Oslo");
  assert.deepEqual(Object.keys(g.sheets).sort(), ["Config", "Events", "Photos", "Stops"]);
  var c = cfg(g);
  assert.match(c.teamPin, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
  assert.match(c.viewPin, /^[1-9]\d{5}$/);
  assert.match(c.photosFolderId, /^folder/);
  assert.equal(c.start.getTime(), Date.UTC(2026, 11, 12, 11, 30));
  assert.equal(g.sheets.Stops.data.length, 10);
  g.ctx.setup();
  assert.deepEqual(cfg(g), c);
  assert.equal(g.sheets.Stops.data.length, 10);
  assert.equal(g.sheets.Config.data.length, 7);
});

test("doGet state reads the sheet and hides secrets", function () {
  var g = makeGas();
  g.ctx.setup();
  var s = get(g, { a: "state" });
  assert.equal(s.stops.length, 9);
  assert.equal(s.stops[0].name, "Thomas & Sini Family");
  assert.equal(s.start, Date.UTC(2026, 11, 12, 11, 30));
  assert.ok(!JSON.stringify(s).includes(cfg(g).teamPin));
  assert.deepEqual(get(g, { a: "nope" }), { error: "bad action" });
});

test("doPost records taps as dates, undo sets the flag, and state refreshes", function () {
  var g = makeGas();
  g.ctx.setup();
  var pin = cfg(g).teamPin;
  get(g, { a: "state" });
  assert.deepEqual(post(g, { a: "arr", pin: pin.toLowerCase(), stop: 0, at: Date.now() }), { ok: true });
  var row = g.sheets.Events.data[1];
  assert.ok(isDate(row[0]) && isDate(row[3]));
  assert.equal(row[2], "arr");
  assert.equal(get(g, { a: "state" }).events.length, 1);
  assert.deepEqual(post(g, { a: "undo", pin: pin, stop: 0, kind: "arr" }), { ok: true, undone: { stop: 0, kind: "arr" } });
  assert.equal(g.sheets.Events.data[1][4], true);
  assert.equal(get(g, { a: "state" }).events.length, 0);
});

test("hand-edited bad rows are ignored without shifting undo", function () {
  var g = makeGas();
  g.ctx.setup();
  var pin = cfg(g).teamPin;
  post(g, { a: "arr", pin: pin, stop: 0 });
  g.sheets.Events.data.push(["", "", "", "", ""]);
  g.sheets.Events.data.push([new Date(), 1, "typo", "", ""]);
  g.cache.clear();
  assert.equal(get(g, { a: "state" }).events.length, 1);
  assert.deepEqual(post(g, { a: "undo", pin: pin, stop: 0, kind: "arr" }), { ok: true, undone: { stop: 0, kind: "arr" } });
  assert.equal(g.sheets.Events.data[1][4], true);
});

test("photos are saved privately and returned with the viewing PIN", function () {
  var g = makeGas();
  g.ctx.setup();
  var c = cfg(g);
  assert.deepEqual(post(g, { a: "photo", pin: c.teamPin, stop: 2, jpeg: jpeg() }), { ok: true });
  assert.deepEqual(get(g, { a: "state" }).photoCounts, { 2: 1 });
  var r = post(g, { a: "photos", viewPin: c.viewPin, stop: 2 });
  assert.equal(r.photos[0].data, jpeg());
});

test("bad JSON and server errors return JSON errors", function () {
  var g = makeGas();
  assert.deepEqual(post(g, "{not json"), { error: "bad request" });
  assert.deepEqual(get(g, { a: "state" }), { error: "server" });
});

test("newPins changes both PINs and clears the viewing lockout", function () {
  var g = makeGas();
  g.ctx.setup();
  var before = cfg(g);
  g.cache.set("vlock", "1");
  g.cache.set("vlevel", "2");
  g.ctx.newPins();
  var after = cfg(g);
  assert.notEqual(after.teamPin, before.teamPin);
  assert.notEqual(after.viewPin, before.viewPin);
  assert.equal(g.cache.has("vlock"), false);
  assert.equal(g.cache.has("vlevel"), false);
});
