"use strict";
var test = require("node:test");
var assert = require("node:assert/strict");
var L = require("../apps-script/logic.js");
var makeDeps = require("./fakes.js").makeDeps;

var MIN = 60000, HOUR = 60 * MIN;
function post(f, body) { return L.handle_({ method: "POST", params: {}, body: body }, f.deps); }
function get(f, params) { return L.handle_({ method: "GET", params: params, body: {} }, f.deps); }
function jpeg(bytes) { var b = Buffer.alloc(bytes || 64, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[3] = 0xe0; return b.toString("base64"); }

test("state exposes schedule but no secrets or file ids", function () {
  var f = makeDeps();
  post(f, { a: "arr", pin: "TEAMCODE", stop: 0, at: f.clock.now });
  post(f, { a: "photo", pin: "TEAMCODE", stop: 0, jpeg: jpeg() });
  var s = get(f, { a: "state" });
  assert.equal(s.v, 1);
  assert.equal(s.start, f.config.start);
  assert.equal(s.visitMin, 25);
  assert.equal(s.stops.length, 3);
  assert.deepEqual(Object.keys(s.stops[1]).sort(), ["area", "drive", "lat", "lon", "name", "thanks"]);
  assert.deepEqual(s.events, [{ at: f.clock.now, stop: 0, kind: "arr" }]);
  assert.deepEqual(s.photoCounts, { 0: 1 });
  assert.equal(s.serverNow, f.clock.now);
  var text = JSON.stringify(s);
  assert.ok(!text.includes("TEAMCODE") && !text.includes("123456") && !text.includes("file1"));
});

test("state skips undone events and photos", function () {
  var f = makeDeps();
  post(f, { a: "arr", pin: "TEAMCODE", stop: 0, at: f.clock.now });
  post(f, { a: "undo", pin: "TEAMCODE", stop: 0, kind: "arr" });
  f.photos.push({ id: "x", stop: 1, at: 1, undone: true });
  var s = get(f, { a: "state" });
  assert.deepEqual(s.events, []);
  assert.deepEqual(s.photoCounts, {});
});

test("state is cached for 10 s but serverNow is fresh", function () {
  var f = makeDeps();
  get(f, { a: "state" });
  var r = f.reads();
  f.clock.now += 5000;
  var s = get(f, { a: "state" });
  assert.equal(f.reads(), r);
  assert.equal(s.serverNow, f.clock.now);
  f.clock.now += 6000;
  get(f, { a: "state" });
  assert.ok(f.reads() > r);
});

test("arrival requires the team code, case-insensitive", function () {
  var f = makeDeps();
  assert.deepEqual(post(f, { a: "arr", pin: "WRONG123", stop: 0 }), { error: "bad pin" });
  assert.deepEqual(post(f, { a: "arr", stop: 0 }), { error: "bad pin" });
  assert.deepEqual(post(f, { a: "arr", pin: " teamcode ", stop: 0 }), { ok: true });
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].kind, "arr");
  assert.equal(f.events[0].recordedAt, f.clock.now);
});

test("empty team code in config never authorises", function () {
  var f = makeDeps({ config: { teamPin: "" } });
  assert.deepEqual(post(f, { a: "arr", pin: "", stop: 0 }), { error: "bad pin" });
});

test("duplicate tap for the same stop and kind is ignored", function () {
  var f = makeDeps();
  post(f, { a: "arr", pin: "TEAMCODE", stop: 1 });
  assert.deepEqual(post(f, { a: "arr", pin: "TEAMCODE", stop: 1 }), { ok: true, dup: true });
  assert.equal(f.events.length, 1);
  assert.deepEqual(post(f, { a: "dep", pin: "TEAMCODE", stop: 1 }), { ok: true });
});

test("tap time is clamped to [now-6h, now+2min] and defaults to now", function () {
  var f = makeDeps();
  post(f, { a: "arr", pin: "TEAMCODE", stop: 0, at: f.clock.now - 10 * HOUR });
  post(f, { a: "dep", pin: "TEAMCODE", stop: 0, at: f.clock.now + HOUR });
  post(f, { a: "arr", pin: "TEAMCODE", stop: 1, at: "nonsense" });
  post(f, { a: "dep", pin: "TEAMCODE", stop: 1, at: f.clock.now - 30 * MIN });
  assert.deepEqual(f.events.map(function (e) { return e.at - f.clock.now; }), [-6 * HOUR, 2 * MIN, 0, -30 * MIN]);
});

test("invalid stop or kind is rejected", function () {
  var f = makeDeps();
  ["3", 3, -1, 1.5, null, "x"].forEach(function (s) {
    assert.deepEqual(post(f, { a: "arr", pin: "TEAMCODE", stop: s }), { error: "bad stop" });
  });
  assert.equal(f.events.length, 0);
  assert.deepEqual(post(f, { a: "arr", pin: "TEAMCODE", stop: "1" }), { ok: true });
});

test("writes clear the cached state", function () {
  var f = makeDeps();
  get(f, { a: "state" });
  post(f, { a: "arr", pin: "TEAMCODE", stop: 0 });
  assert.equal(get(f, { a: "state" }).events.length, 1);
});

test("team code has no lockout", function () {
  var f = makeDeps();
  for (var i = 0; i < 50; i++) post(f, { a: "arr", pin: "BAD" + i, stop: 0 });
  assert.deepEqual(post(f, { a: "arr", pin: "TEAMCODE", stop: 0 }), { ok: true });
  assert.deepEqual(post(f, { a: "check", pin: "TEAMCODE" }), { ok: true });
});

test("undo marks only the named event, so a retried undo is harmless", function () {
  var f = makeDeps();
  post(f, { a: "arr", pin: "TEAMCODE", stop: 0 });
  post(f, { a: "dep", pin: "TEAMCODE", stop: 0 });
  assert.deepEqual(post(f, { a: "undo", pin: "TEAMCODE", stop: 0, kind: "dep" }), { ok: true, undone: { stop: 0, kind: "dep" } });
  assert.deepEqual(post(f, { a: "undo", pin: "TEAMCODE", stop: 0, kind: "dep" }), { ok: true, undone: null });
  assert.deepEqual(get(f, { a: "state" }).events.map(function (e) { return e.kind; }), ["arr"]);
  assert.deepEqual(post(f, { a: "undo", pin: "nope", stop: 0, kind: "arr" }), { error: "bad pin" });
});

test("undo needs a valid stop and kind", function () {
  var f = makeDeps();
  post(f, { a: "arr", pin: "TEAMCODE", stop: 0 });
  assert.deepEqual(post(f, { a: "undo", pin: "TEAMCODE" }), { error: "bad stop" });
  assert.deepEqual(post(f, { a: "undo", pin: "TEAMCODE", stop: 0, kind: "x" }), { error: "bad action" });
  assert.equal(f.events[0].undone, false);
});

test("a state read that overlaps a write never caches the old snapshot", function () {
  var f = makeDeps(), store = f.deps.store, orig = store.getEvents, once = true;
  store.getEvents = function () {
    var r = orig();
    if (once) { once = false; post(f, { a: "arr", pin: "TEAMCODE", stop: 0 }); }
    return r;
  };
  assert.equal(get(f, { a: "state" }).events.length, 0);
  assert.equal(get(f, { a: "state" }).events.length, 1);
});

test("after undo the same tap can be recorded again", function () {
  var f = makeDeps();
  post(f, { a: "arr", pin: "TEAMCODE", stop: 0 });
  post(f, { a: "undo", pin: "TEAMCODE", stop: 0, kind: "arr" });
  assert.deepEqual(post(f, { a: "arr", pin: "TEAMCODE", stop: 0 }), { ok: true });
});

test("photo upload validates JPEG and size", function () {
  var f = makeDeps();
  assert.deepEqual(post(f, { a: "photo", pin: "TEAMCODE", stop: 0, jpeg: Buffer.from("GIF89a....").toString("base64") }), { error: "bad photo" });
  assert.deepEqual(post(f, { a: "photo", pin: "TEAMCODE", stop: 0, jpeg: "/9j/<script>" }), { error: "bad photo" });
  assert.deepEqual(post(f, { a: "photo", pin: "TEAMCODE", stop: 0, jpeg: jpeg(401 * 1024) }), { error: "too big" });
  assert.deepEqual(post(f, { a: "photo", pin: "TEAMCODE", stop: 9, jpeg: jpeg() }), { error: "bad stop" });
  assert.deepEqual(post(f, { a: "photo", pin: "WRONG", stop: 0, jpeg: jpeg() }), { error: "bad pin" });
  assert.deepEqual(post(f, { a: "photo", pin: "TEAMCODE", stop: 2, jpeg: jpeg(1000) }), { ok: true });
  assert.equal(f.photos.length, 1);
  assert.equal(f.photos[0].stop, 2);
  assert.equal(f.files[f.photos[0].id], jpeg(1000));
});

test("photos are returned with the viewing PIN or the team code", function () {
  var f = makeDeps();
  post(f, { a: "photo", pin: "TEAMCODE", stop: 1, jpeg: jpeg(100) });
  post(f, { a: "photo", pin: "TEAMCODE", stop: 2, jpeg: jpeg(200) });
  var r = post(f, { a: "photos", viewPin: "123456", stop: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.photos.length, 1);
  assert.equal(r.photos[0].data, jpeg(100));
  assert.equal(post(f, { a: "photos", viewPin: "teamcode", stop: 2 }).photos[0].data, jpeg(200));
  assert.deepEqual(post(f, { a: "photos", viewPin: "000000", stop: 1 }), { error: "bad pin" });
  assert.deepEqual(post(f, { a: "photos", viewPin: "123456", stop: 7 }), { error: "bad stop" });
});

test("a blank viewing PIN opens photos to everyone and the state says so", function () {
  var f = makeDeps();
  post(f, { a: "photo", pin: "TEAMCODE", stop: 1, jpeg: jpeg(100) });
  assert.equal(get(f, { a: "state" }).photosOpen, false);
  f.config.viewPin = "";
  f.clock.now += 11000; // past the 10 s state cache
  assert.equal(get(f, { a: "state" }).photosOpen, true);
  var r = post(f, { a: "photos", viewPin: "", stop: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.photos[0].data, jpeg(100));
  assert.equal(post(f, { a: "photos", stop: 1 }).ok, true);
  assert.equal(post(f, { a: "check", viewPin: "" }).ok, true);
});

test("open photos still honour the expiry and stop checks, and never open the team code", function () {
  var f = makeDeps();
  f.config.viewPin = "   ";
  assert.deepEqual(post(f, { a: "photos", viewPin: "", stop: 9 }), { error: "bad stop" });
  f.config.photosUntil = f.clock.now - 1;
  assert.equal(post(f, { a: "photos", viewPin: "", stop: 0 }).expired, true);
  assert.deepEqual(post(f, { a: "arr", pin: "", stop: 0, at: f.clock.now }), { error: "bad pin" });
});

test("viewing PIN locks for 10 minutes after 20 failures", function () {
  var f = makeDeps();
  for (var i = 0; i < 19; i++) assert.deepEqual(post(f, { a: "check", viewPin: "000000" }), { ok: false });
  assert.deepEqual(post(f, { a: "check", viewPin: "123456" }), { ok: true });
  assert.deepEqual(post(f, { a: "check", viewPin: "000000" }), { ok: false });
  assert.deepEqual(post(f, { a: "check", viewPin: "123456" }), { error: "locked" });
  assert.deepEqual(post(f, { a: "photos", viewPin: "123456", stop: 0 }), { error: "locked" });
  f.clock.now += 10 * MIN + 1000;
  assert.deepEqual(post(f, { a: "check", viewPin: "123456" }), { ok: true });
});

test("repeated viewing-PIN lockouts get longer: 10 min, 1 h, then 6 h", function () {
  var f = makeDeps();
  function burst() { for (var i = 0; i < 20; i++) post(f, { a: "check", viewPin: "000000" }); }
  function locked() { return post(f, { a: "check", viewPin: "123456" }).error === "locked"; }
  burst();
  f.clock.now += 10 * MIN + 1000;
  assert.equal(locked(), false);
  burst();
  f.clock.now += 59 * MIN;
  assert.equal(locked(), true);
  f.clock.now += 2 * MIN;
  assert.equal(locked(), false);
  burst();
  f.clock.now += 5 * HOUR + 59 * MIN;
  assert.equal(locked(), true);
  f.clock.now += 2 * MIN;
  assert.equal(locked(), false);
});

test("photos are hidden after photosUntil", function () {
  var f = makeDeps();
  post(f, { a: "photo", pin: "TEAMCODE", stop: 0, jpeg: jpeg() });
  f.config.photosUntil = f.clock.now - 1;
  assert.deepEqual(post(f, { a: "photos", viewPin: "123456", stop: 0 }), { ok: true, photos: [], expired: true });
});

test("check validates the team code", function () {
  var f = makeDeps();
  assert.deepEqual(post(f, { a: "check", pin: "TEAMCODE" }), { ok: true });
  assert.deepEqual(post(f, { a: "check", pin: "nope" }), { ok: false });
  assert.deepEqual(post(f, { a: "check" }), { ok: false });
});

test("unknown actions and methods are rejected", function () {
  var f = makeDeps();
  assert.deepEqual(get(f, { a: "setup" }), { error: "bad action" });
  assert.deepEqual(get(f, {}), { error: "bad action" });
  assert.deepEqual(post(f, { a: "state" }), { error: "bad action" });
  assert.deepEqual(post(f, { a: "newPins", pin: "TEAMCODE" }), { error: "bad action" });
  assert.deepEqual(L.handle_({ method: "POST", params: {}, body: null }, f.deps), { error: "bad action" });
});

test("safeEqual_ compares whole strings", function () {
  assert.equal(L.safeEqual_("abc", "abc"), true);
  assert.equal(L.safeEqual_("abc", "abd"), false);
  assert.equal(L.safeEqual_("abc", "abcd"), false);
  assert.equal(L.safeEqual_("", ""), true);
});

test("genCode_ uses only the given alphabet", function () {
  var n = 0, code = L.genCode_(8, L.TEAM_ALPHABET_, function (max) { return (n++ * 7) % max; });
  assert.equal(code.length, 8);
  assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
  assert.match(L.genCode_(6, L.DIGITS_, function (max) { return max - 1; }), /^9{6}$/);
});
