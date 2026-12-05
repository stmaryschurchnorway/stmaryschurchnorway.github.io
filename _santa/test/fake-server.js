"use strict";
// Local stand-in for the Apps Script web app, for trying the page without Google.
//   node _santa/test/fake-server.js [--port 8787] [--start-in 2]
// Open http://localhost:8787/santa/   Team code: TEAMCODE   Photo PIN: 123456
// POST /__offline with body "on" or "off" to simulate a dead connection.
var http = require("node:http");
var fs = require("node:fs");
var path = require("node:path");
var L = require("../apps-script/logic.js");
var makeDeps = require("./fakes.js").makeDeps;

function arg(name, dflt) {
  var i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : dflt;
}

var PORT = Number(arg("port", 8787));
var startInMin = Number(arg("start-in", -5));
var STOPS = [
  ["Thomas & Sini Family", "Fjerdingby", 60.00, 11.20, 45],
  ["Bibin & Tainu Family", "Oslo", 59.92, 10.84, 25],
  ["Binny & Jibsa Family", "Røyken", 59.75, 10.40, 45],
  ["Aebgin & Sindhu Family", "Svelvik", 59.61, 10.41, 40],
  ["Vineeth & Tinu Family", "Lierskogen", 59.80, 10.31, 40],
  ["Melwin Lawrence & Jainy Family", "Asker", 59.84, 10.43, 15],
  ["Torbjørn & Seeba Family", "Sandvika", 59.89, 10.52, 15],
  ["Stalin Family", "Lommedalen", 59.91, 10.46, 20],
  ["Riju & Jinny Family", "Oslo Vestli", 59.95, 10.92, 25]
].map(function (s) { return { name: s[0], area: s[1], lat: s[2], lon: s[3], thanks: "", drive: s[4] }; });

function createServer(opts) {
  opts = opts || {};
  var f = makeDeps({ stops: opts.stops || STOPS, config: { start: Date.now() + (opts.startInMin != null ? opts.startInMin : startInMin) * 60000 } });
  Object.defineProperty(f.clock, "now", { get: function () { return Date.now(); }, set: function () {} });
  var offline = false;
  var page = path.join(__dirname, "..", "..", "santa", "index.html");

  var server = http.createServer(function (req, res) {
    var url = new URL(req.url, "http://x");
    if (url.pathname === "/__offline") {
      return readBody(req, function (b) { offline = b.trim() === "on"; res.end("offline=" + offline); });
    }
    if (url.pathname === "/santa/" || url.pathname === "/santa/index.html") {
      var html = fs.readFileSync(page, "utf8").replace('var API="";', 'var API="/api";');
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(html);
    }
    if (url.pathname === "/api") {
      if (offline) { req.socket.destroy(); return; }
      if (req.method === "GET") return json(res, L.handle_({ method: "GET", params: Object.fromEntries(url.searchParams), body: {} }, f.deps));
      if (req.method === "POST") {
        if (req.headers["content-type"] && !/^text\/plain/.test(req.headers["content-type"])) {
          res.writeHead(415); return res.end("Apps Script only receives simple text/plain posts");
        }
        return readBody(req, function (b) {
          var body;
          try { body = JSON.parse(b || "null"); } catch (e) { return json(res, { error: "bad request" }); }
          json(res, L.handle_({ method: "POST", params: {}, body: body }, f.deps));
        });
      }
    }
    res.writeHead(404); res.end("not found");
  });
  server.fake = f;
  server.setOffline = function (v) { offline = v; };
  return server;
}

function readBody(req, cb) {
  var chunks = [];
  req.on("data", function (c) { chunks.push(c); });
  req.on("end", function () { cb(Buffer.concat(chunks).toString("utf8")); });
}

function json(res, o) {
  res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify(o));
}

if (require.main === module) {
  createServer().listen(PORT, function () {
    console.log("Fake Santa API on http://localhost:" + PORT + "/santa/  (team code TEAMCODE, photo PIN 123456)");
  });
}

module.exports = { createServer: createServer };
