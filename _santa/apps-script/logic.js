// Santa live tracking: request handling shared by Apps Script (Code.gs) and the Node tests.
// Every function ends in "_" so it can never be called directly from the web.

var TEAM_ALPHABET_ = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
var DIGITS_ = "0123456789";
var STATE_KEY_ = "state";
var STATE_TTL_S_ = 10;
var STATE_VER_KEY_ = "statever";
var VIEW_FAIL_KEY_ = "vfail";
var VIEW_LOCK_KEY_ = "vlock";
var VIEW_LEVEL_KEY_ = "vlevel";
var VIEW_MAX_FAILS_ = 20;
var VIEW_WINDOW_S_ = 600;
var VIEW_LOCK_S_ = [600, 3600, 21600];
var CACHE_MAX_S_ = 21600;
var MAX_PHOTO_BYTES_ = 400 * 1024;
var PAST_LIMIT_MS_ = 6 * 3600 * 1000;
var FUTURE_LIMIT_MS_ = 2 * 60 * 1000;

function handle_(req, deps) {
  var body = (req && req.body && typeof req.body === "object") ? req.body : {};
  var a = req && req.method === "GET" ? (req.params || {}).a : body.a;
  if (req && req.method === "GET") {
    if (a === "state") return state_(deps);
    return { error: "bad action" };
  }
  switch (a) {
    case "arr":
    case "dep": return tap_(body, a, deps);
    case "undo": return undo_(body, deps);
    case "photo": return photo_(body, deps);
    case "photos": return photos_(body, deps);
    case "check": return check_(body, deps);
    default: return { error: "bad action" };
  }
}

function safeEqual_(a, b) {
  a = String(a); b = String(b);
  var diff = a.length ^ b.length;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ (i < b.length ? b.charCodeAt(i) : 0);
  return diff === 0;
}

function genCode_(len, alphabet, randInt) {
  var s = "";
  for (var i = 0; i < len; i++) s += alphabet.charAt(randInt(alphabet.length));
  return s;
}

function teamOk_(pin, cfg) {
  var want = String(cfg.teamPin || "").trim().toUpperCase();
  if (!want) return false;
  return safeEqual_(String(pin == null ? "" : pin).trim().toUpperCase(), want);
}

// Returns "ok", "bad" or "locked". The team code also opens photos and is never locked out.
// Runs under the lock so parallel guesses can't overwrite each other's failure count.
// Each lockout within 6 h of the last one lasts longer: 10 min, 1 h, then 6 h.
function viewAuth_(pin, cfg, deps) {
  // An empty viewPin on the Config tab means photos are open to everyone (no PIN asked).
  if (!String(cfg.viewPin || "").trim()) return "ok";
  if (teamOk_(pin, cfg)) return "ok";
  return deps.lock.run(function () {
    if (deps.cache.get(VIEW_LOCK_KEY_)) return "locked";
    var want = String(cfg.viewPin || "").trim();
    if (want && safeEqual_(String(pin == null ? "" : pin).trim(), want)) return "ok";
    var fails = (parseInt(deps.cache.get(VIEW_FAIL_KEY_), 10) || 0) + 1;
    deps.cache.put(VIEW_FAIL_KEY_, String(fails), VIEW_WINDOW_S_);
    if (fails >= VIEW_MAX_FAILS_) {
      var level = Math.min((parseInt(deps.cache.get(VIEW_LEVEL_KEY_), 10) || 0) + 1, VIEW_LOCK_S_.length);
      deps.cache.put(VIEW_LEVEL_KEY_, String(level), CACHE_MAX_S_);
      deps.cache.put(VIEW_LOCK_KEY_, "1", VIEW_LOCK_S_[level - 1]);
      deps.cache.remove(VIEW_FAIL_KEY_);
      deps.log("Santa: photo PIN locked for " + VIEW_LOCK_S_[level - 1] / 60 + " min");
    }
    return "bad";
  });
}

// Every write bumps the version (inside the lock). A cached state is only used if it was
// built under the current version, so a slow read that overlaps a write can't cache old data.
function bumpVersion_(deps) {
  var v = parseInt(deps.cache.get(STATE_VER_KEY_), 10) || 0;
  deps.cache.put(STATE_VER_KEY_, String(Math.max(v + 1, deps.now())), CACHE_MAX_S_);
  deps.cache.remove(STATE_KEY_);
}

function requireTeam_(body, cfg, deps) {
  if (teamOk_(body.pin, cfg)) return true;
  deps.log("Santa: wrong team code attempt");
  return false;
}

function stopIndex_(v, count) {
  var n;
  if (typeof v === "number" && Math.floor(v) === v) n = v;
  else if (typeof v === "string" && /^\d{1,4}$/.test(v)) n = parseInt(v, 10);
  else return -1;
  return n >= 0 && n < count ? n : -1;
}

function state_(deps) {
  var ver = deps.cache.get(STATE_VER_KEY_) || "";
  var cached = deps.cache.get(STATE_KEY_);
  var s = null;
  if (cached) {
    cached = JSON.parse(cached);
    if (cached.ver === ver) s = cached.s;
  }
  if (!s) {
    var cfg = deps.store.getConfig();
    var counts = {};
    deps.store.getPhotos().forEach(function (p) {
      if (!p.undone) counts[p.stop] = (counts[p.stop] || 0) + 1;
    });
    s = {
      v: 1,
      start: cfg.start,
      visitMin: Number(cfg.visitMin) || 30,
      stops: deps.store.getStops().map(function (x) {
        return { name: String(x.name || ""), area: String(x.area || ""), lat: Number(x.lat), lon: Number(x.lon), thanks: String(x.thanks || ""), drive: Number(x.drive) || 0 };
      }),
      events: deps.store.getEvents().filter(function (e) { return !e.undone; }).map(function (e) {
        return { at: e.at, stop: e.stop, kind: e.kind };
      }),
      photoCounts: counts,
      photosOpen: !String(cfg.viewPin || "").trim()
    };
    deps.cache.put(STATE_KEY_, JSON.stringify({ ver: ver, s: s }), STATE_TTL_S_);
  }
  s.serverNow = deps.now();
  return s;
}

function tap_(body, kind, deps) {
  var cfg = deps.store.getConfig();
  if (!requireTeam_(body, cfg, deps)) return { error: "bad pin" };
  var stop = stopIndex_(body.stop, deps.store.getStops().length);
  if (stop < 0) return { error: "bad stop" };
  var now = deps.now();
  var at = body.at == null ? NaN : Number(body.at);
  if (!isFinite(at)) at = now;
  at = Math.min(now + FUTURE_LIMIT_MS_, Math.max(now - PAST_LIMIT_MS_, at));
  return deps.lock.run(function () {
    var dup = deps.store.getEvents().some(function (e) { return !e.undone && e.stop === stop && e.kind === kind; });
    if (dup) return { ok: true, dup: true };
    deps.store.appendEvent({ at: at, stop: stop, kind: kind, recordedAt: now, undone: false });
    bumpVersion_(deps);
    return { ok: true };
  });
}

// Undoes the active event for this stop and kind. Naming the event (rather than "the last one")
// makes a resent undo harmless when the phone never saw the first reply.
function undo_(body, deps) {
  var cfg = deps.store.getConfig();
  if (!requireTeam_(body, cfg, deps)) return { error: "bad pin" };
  var stop = stopIndex_(body.stop, deps.store.getStops().length);
  if (stop < 0) return { error: "bad stop" };
  var kind = body.kind;
  if (kind !== "arr" && kind !== "dep") return { error: "bad action" };
  return deps.lock.run(function () {
    var ev = deps.store.getEvents();
    for (var i = ev.length - 1; i >= 0; i--) {
      if (!ev[i].undone && ev[i].stop === stop && ev[i].kind === kind) {
        deps.store.markEventUndone(i);
        bumpVersion_(deps);
        return { ok: true, undone: { stop: stop, kind: kind } };
      }
    }
    return { ok: true, undone: null };
  });
}

function photo_(body, deps) {
  var cfg = deps.store.getConfig();
  if (!requireTeam_(body, cfg, deps)) return { error: "bad pin" };
  var stop = stopIndex_(body.stop, deps.store.getStops().length);
  if (stop < 0) return { error: "bad stop" };
  var b64 = body.jpeg;
  if (typeof b64 !== "string" || b64.indexOf("/9j/") !== 0 || !/^[A-Za-z0-9+\/]+={0,2}$/.test(b64)) return { error: "bad photo" };
  var pad = b64.charAt(b64.length - 2) === "=" ? 2 : b64.charAt(b64.length - 1) === "=" ? 1 : 0;
  if (Math.floor(b64.length * 3 / 4) - pad > MAX_PHOTO_BYTES_) return { error: "too big" };
  var now = deps.now();
  var id = deps.store.savePhoto(b64, "santa-stop" + (stop + 1) + "-" + now + ".jpg");
  return deps.lock.run(function () {
    deps.store.appendPhoto({ id: id, stop: stop, at: now, undone: false });
    bumpVersion_(deps);
    return { ok: true };
  });
}

function photos_(body, deps) {
  var cfg = deps.store.getConfig();
  var auth = viewAuth_(body.viewPin, cfg, deps);
  if (auth === "locked") return { error: "locked" };
  if (auth !== "ok") return { error: "bad pin" };
  if (cfg.photosUntil && deps.now() > cfg.photosUntil) return { ok: true, photos: [], expired: true };
  var stop = stopIndex_(body.stop, deps.store.getStops().length);
  if (stop < 0) return { error: "bad stop" };
  var list = deps.store.getPhotos().filter(function (p) { return !p.undone && p.stop === stop; });
  return {
    ok: true,
    photos: list.map(function (p) { return { id: p.id, at: p.at, data: deps.store.readPhoto(p.id) }; })
  };
}

function check_(body, deps) {
  var cfg = deps.store.getConfig();
  if (body.pin != null) return { ok: teamOk_(body.pin, cfg) };
  if (body.viewPin != null) {
    var auth = viewAuth_(body.viewPin, cfg, deps);
    return auth === "locked" ? { error: "locked" } : { ok: auth === "ok" };
  }
  return { ok: false };
}

if (typeof module !== "undefined") {
  module.exports = { handle_: handle_, safeEqual_: safeEqual_, genCode_: genCode_, TEAM_ALPHABET_: TEAM_ALPHABET_, DIGITS_: DIGITS_ };
}
