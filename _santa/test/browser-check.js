// Browser check of _santa/tracker-page.html against the fake API (not part of `node --test`).
// One-off setup outside the repo:  mkdir /tmp/pp && cd /tmp/pp && npm i puppeteer-core@23
// Run:  NODE_PATH=/tmp/pp/node_modules node _santa/test/browser-check.js
// CHROME=/path/to/chrome overrides the browser. Screenshots go to the system temp folder.
const path = require("path");
const fs = require("fs");
const puppeteer = require("puppeteer-core");
const os = require("os");
const root = path.resolve(__dirname, "..", "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "santa-check-"));
const { createServer } = require(path.join(root, "_santa/test/fake-server.js"));

const results = [];
function check(name, cond, extra) {
  results.push((cond ? "PASS " : "FAIL ") + name + (cond || extra === undefined ? "" : "  -> " + JSON.stringify(extra)));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(150); }
  return false;
}

(async () => {
  const srv = createServer({ startInMin: -5 });
  await new Promise((r) => srv.listen(8787, r));
  const evil = createServer({ startInMin: 30, stops: [
    { name: '<img src=x onerror="window.pwned=1">Evil', area: "<b>Area</b>", lat: 59.9, lon: 10.7, thanks: "" },
    { name: "Ok family", area: "Oslo", lat: 59.92, lon: 10.84, thanks: "" }] });
  await new Promise((r) => evil.listen(8788, r));

  const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new" });
  const errors = [];
  async function newPage(ctx) {
    const p = await (ctx || browser).newPage();
    await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: false });
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    return p;
  }
  const text = (p, sel) => p.$eval(sel, (e) => e.textContent);
  const shown = (p, sel) => p.$eval(sel, (e) => getComputedStyle(e).display !== "none");
  const base = "http://localhost:8787/santa/";

  // 1. Live state renders
  const A = await newPage();
  await A.goto(base);
  check("live: 8 stops rendered", await waitFor(async () => (await A.$$("#list .row")).length === 8));
  check("live: title has no DEMO", !(await A.title()).includes("DEMO"));
  check("live: demo buttons hidden", !(await shown(A, "#demo")) && !(await shown(A, "#demo2")) && !(await shown(A, "#mode")));
  check("live: team panel hidden", !(await shown(A, "#ts")));
  check("live: last updated note", /Last updated \d\d:\d\d/.test(await text(A, "#upd")), await text(A, "#upd"));
  check("live: status says on the way", /Santa left the church/.test(await text(A, "#status")), await text(A, "#status"));
  check("live: sub line from server start", /Santa leaves the church at \d\d:\d\d/.test(await text(A, "#sub")));

  // 2. Sign in
  for (let k = 0; k < 5; k++) await A.click(".quote");
  check("signin: PIN box opens after 5 taps", await waitFor(() => A.$eval("#pinbox", (e) => e.className === "on")));
  await A.type("#pini", "WRONGCDE"); await A.click("#pinok");
  check("signin: wrong code rejected", await waitFor(async () => /isn’t right/.test(await text(A, "#pinerr"))));
  await A.$eval("#pini", (e) => (e.value = "")); await A.type("#pini", "teamcode"); await A.click("#pinok");
  check("signin: panel shown", await waitFor(() => shown(A, "#ts")));
  check("signin: stored for 24h", await A.evaluate(() => { const t = JSON.parse(localStorage.santaTeam); return t.pin === "TEAMCODE" && t.exp > Date.now() + 23 * 3600e3; }));

  // 3. Tap arrive
  check("tap: button says Arrived at Area 1", (await text(A, "#act")) === "Arrived at Area 1", await text(A, "#act"));
  await A.click("#act");
  check("tap: server recorded arrival", await waitFor(() => srv.fake.events.length === 1 && srv.fake.events[0].kind === "arr" && srv.fake.events[0].stop === 0), srv.fake.events);
  check("tap: queue empty", await waitFor(async () => /All taps sent/.test(await text(A, "#tq"))), await text(A, "#tq"));

  // 4. Second viewer sees it
  const ctxB = await browser.createBrowserContext();
  const B = await newPage(ctxB);
  await B.goto(base);
  check("viewer: sees Santa is here", await waitFor(async () => /Santa is with Family/.test(await text(B, "#status"))), await text(B, "#status"));
  check("viewer: no team panel", !(await shown(B, "#ts")));

  // 5. Undo
  await A.click("#undo");
  check("undo: server marked undone", await waitFor(() => srv.fake.events[0].undone === true));
  check("undo: page back to Arrived button", await waitFor(async () => (await text(A, "#act")) === "Arrived at Area 1"));

  // 6. Offline queue
  srv.setOffline(true);
  const clickAt = Date.now();
  await A.click("#act");
  await sleep(3000);
  check("offline: page updates immediately", await waitFor(async () => /Santa is with Family/.test(await text(A, "#status"))));
  check("offline: queued", await waitFor(async () => /1 tap waiting/.test(await text(A, "#tq"))), await text(A, "#tq"));
  check("offline: queue persisted", await A.evaluate(() => JSON.parse(localStorage.santaQueue).length === 1));
  await A.reload();
  check("offline: tap survives reload", await waitFor(async () => /Santa is with Family/.test(await text(A, "#status"))), await text(A, "#status"));
  check("offline: banner shown", await waitFor(async () => /Can’t reach/.test(await text(A, "#upd"))), await text(A, "#upd"));
  srv.setOffline(false);
  await A.evaluate(() => poll());
  check("online: queue flushed to server", await waitFor(() => srv.fake.events.filter((e) => !e.undone).length === 1));
  check("online: status all sent", await waitFor(async () => /All taps sent/.test(await text(A, "#tq"))), await text(A, "#tq"));
  const sentAt = srv.fake.events[1].at;
  check("online: original tap time kept", Math.abs(sentAt - clickAt) < 1500 && Date.now() - sentAt > 2500, { sentAt, clickAt, now: Date.now() });

  // 6b. Undo of an already-sent tap while offline is queued as a named undo
  srv.setOffline(true);
  await A.click("#undo");
  check("offline undo: queued with stop and kind", await waitFor(() => A.evaluate(() => { const q = JSON.parse(localStorage.santaQueue); return q.length === 1 && q[0].a === "undo" && q[0].stop === 0 && q[0].kind === "arr"; })));
  check("offline undo: page shows Arrived again", await waitFor(async () => (await text(A, "#act")) === "Arrived at Area 1"));
  srv.setOffline(false);
  await A.evaluate(() => poll());
  check("offline undo: server event undone", await waitFor(() => srv.fake.events.filter((e) => !e.undone).length === 0));
  await A.click("#act");
  check("re-tap after undo recorded", await waitFor(() => srv.fake.events.filter((e) => !e.undone).length === 1));

  // 7. Photo upload
  const jpg = await A.evaluate(() => { const c = document.createElement("canvas"); c.width = 1600; c.height = 1200; const x = c.getContext("2d"); x.fillStyle = "#c33"; x.fillRect(0, 0, 1600, 1200); x.fillStyle = "#fff"; x.font = "200px sans-serif"; x.fillText("Santa", 300, 700); return c.toDataURL("image/jpeg", 0.95).split(",")[1]; });
  const jpgPath = path.join(out, "test.jpg");
  fs.writeFileSync(jpgPath, Buffer.from(jpg, "base64"));
  const input = await A.$("#pf");
  await input.uploadFile(jpgPath);
  check("photo: uploaded to server", await waitFor(() => srv.fake.photos.length === 1), srv.fake.photos.length);
  check("photo: success message", await waitFor(async () => /uploaded/.test(await text(A, "#tq"))), await text(A, "#tq"));
  const stored = srv.fake.files[srv.fake.photos[0].id] || "";
  check("photo: shrunk to small JPEG", stored.startsWith("/9j/") && stored.length < 200000, stored.length);

  // 8. Visitor views photos with PIN
  await B.reload();
  check("viewer: lock button shown", await waitFor(async () => /🔒 1 photo/.test(await text(B, "#list"))), await text(B, "#list"));
  await B.click("button.lock");
  check("viewer: PIN box opens", await waitFor(() => B.$eval("#pinbox", (e) => e.className === "on")));
  await B.type("#pini", "000000"); await B.click("#pinok");
  check("viewer: wrong PIN rejected", await waitFor(async () => /isn’t right/.test(await text(B, "#pinerr"))));
  await B.$eval("#pini", (e) => (e.value = "")); await B.type("#pini", "123456"); await B.click("#pinok");
  check("viewer: lightbox shows photo", await waitFor(() => B.$eval("#lb", (e) => e.className === "on" && document.getElementById("lbi").src.startsWith("data:image/jpeg;base64,/9j/"))));
  check("viewer: PIN kept for session", await B.evaluate(() => sessionStorage.santaView === "123456"));
  await B.screenshot({ path: path.join(out, "viewer-photo.png") });
  await B.click("#lbx");

  // 9. Changed team code signs out
  srv.fake.config.teamPin = "NEWCODE9";
  await A.click("#act"); // Departed
  check("bad pin: signed out", await waitFor(async () => !(await shown(A, "#ts"))));
  check("bad pin: tap kept in queue", await A.evaluate(() => JSON.parse(localStorage.santaQueue).length === 1));
  await A.screenshot({ path: path.join(out, "team-after-signout.png"), fullPage: false });

  // 10. HTML in sheet data is escaped
  const E = await newPage();
  await E.goto("http://localhost:8788/santa/");
  await waitFor(async () => (await E.$$("#list .row")).length === 2);
  check("escape: no injected element", (await E.evaluate(() => !window.pwned && !document.querySelector("#list img") && !document.querySelector("#list b b, #pins b"))));
  check("escape: name shown as text", /<img src=x/.test(await text(E, "#list")));

  // 11. Demo mode still works (API empty)
  const D = await newPage();
  await D.goto("file://" + path.join(root, "_santa/tracker-page.html"));
  await sleep(1200);
  check("demo: title keeps DEMO", (await D.title()).includes("DEMO"));
  check("demo: buttons visible", await shown(D, "#demo"));
  check("demo: mid-visit preview", /Santa is with Family/.test(await text(D, "#status")), await text(D, "#status"));
  check("demo: team panel visible", await shown(D, "#ts"));
  await D.click("#demo"); await sleep(1500);
  check("demo: demo runs", /120× speed/.test(await text(D, "#mode")), await text(D, "#mode"));
  await A.screenshot({ path: path.join(out, "live.png"), fullPage: true });

  check("no page errors", errors.length === 0, errors);
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(failed + " failed of " + results.length + "  (screenshots in " + out + ")");
  process.exitCode = failed ? 1 : 0;
  await browser.close(); srv.close(); evil.close();
})().catch((e) => { console.error(e); console.log(results.join("\n")); process.exit(1); });
