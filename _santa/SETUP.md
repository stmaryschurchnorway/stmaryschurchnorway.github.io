> **Archived (Dec 2026):** the live tracker page was moved to `_santa/tracker-page.html` (names, addresses and API URL removed). `santa/index.html` is now a static farewell page. To reuse next year, copy the tracker page back to `santa/index.html`, fill in `API` and `MAP_ADDR`, and keep real family details out of the repo.

# Santa tracker: setup and event-day guide

The page is `santa/index.html` (served by GitHub Pages at `/santa/`). The live
data comes from a Google Sheet with a small Apps Script web app attached. This
folder (`_santa/`) is not published by Jekyll because its name starts with `_`.

```
santa/index.html            the page (demo mode until API is filled in)
_santa/apps-script/         code to paste into Apps Script
  logic.js                  all API rules (paste as a file called "logic")
  Code.gs                   Sheet/Drive glue, setup(), newPins(), menu
  appsscript.json           optional manifest (time zone, web app access)
_santa/test/                Node tests, fake server and browser check
```

## 1. One-time setup (about 15 minutes)

Use a church Google account, not a personal one. The script runs as this account.

1. Create a new Google Sheet, for example "Santa tracker 2026".
2. **Extensions → Apps Script**.
3. In the editor, replace the contents of `Code.gs` with `_santa/apps-script/Code.gs`.
4. Click **+ → Script**, name it `logic`, and paste `_santa/apps-script/logic.js`.
5. Optional: **Project Settings → Show "appsscript.json"**, then paste
   `_santa/apps-script/appsscript.json`. This sets the time zone to Europe/Oslo.
6. Choose the `setup` function in the toolbar and click **Run**. Accept the
   permission prompts (Sheets and Drive).
   - This creates the tabs `Config`, `Stops`, `Events` and `Photos`, a private
     Drive folder "Santa photos (private)", and a new team code and photo PIN.
   - The codes are on the `Config` tab and in **Execution log**.
   - Running `setup` again is safe; it only adds what is missing.
7. **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Copy the web app URL. It ends in `/exec`.
   - If "Anyone" is missing, the Google Workspace admin has blocked public web
     apps. Use a normal Gmail account owned by the church instead.
8. In `santa/index.html`, set the URL near the top of the main script:

   ```js
   var API="https://script.google.com/macros/s/AKfy…/exec";
   ```

   Commit and push. GitHub Pages publishes it in about a minute.

## 2. The Sheet

Edit the Sheet directly. The page picks up changes within about 30 seconds.

**Config**

| key | meaning |
|-----|---------|
| `start` | When Santa leaves the church (date-time, Oslo time) |
| `visitMin` | Planned minutes per family |
| `teamPin` | 8-character team code for helpers |
| `viewPin` | 6-digit PIN for families to see photos |
| `photosFolderId` | Private Drive folder for photos (don't change) |
| `photosUntil` | After this date-time photos can no longer be viewed |

**Stops**: one row per family, visited in `order`.
- `name` and `area` are shown publicly. Use family names only, and an area or
  town, **never a street address**.
- `lat` / `lon` are approximate area coordinates for the map, e.g. `59.92` / `10.84`.
- `thanks` (optional) replaces the automatic thank-you message.
- `drive` (optional) planned driving minutes from the previous stop (the church for
  the first). Empty = estimated from the coordinates.

**Events** and **Photos** are written by the page. To fix a mistake, set
`undone` to `TRUE` on that row rather than deleting it.

## 3. Test before the day

1. Open the page on your phone. It should show the stops and "Last updated".
2. Tap the Bible verse at the bottom **5 times quickly**. Enter the team code.
   The Team Santa panel appears.
3. On a second phone, open the page as a visitor.
4. Tap **Arrived at …** on phone 1. Within 20 seconds phone 2 shows
   "Santa is with …". Then tap **↩ Undo last tap**.
5. Upload a photo, then on phone 2 tap **🔒 1 photo** and enter the photo PIN.
6. In the Sheet, set `undone` to `TRUE` for test rows on `Events` and
   `Photos`, and delete test photos from the Drive folder.

## 4. Event day

- Before leaving: check `start` and the stop order. Each helper with the
  phone signs in once (it lasts 24 hours on that phone).
- One person taps **Arrived** when the cars stop and **Departed** when they
  leave. Times, delays and the map update for everyone.
- No signal? Keep tapping. Taps are saved on the phone with their real time
  and sent when the signal returns ("1 tap waiting to send").
- Wrong tap? **↩ Undo last tap**.
- Photos are uploaded straight away and need a signal. They are shrunk to
  about 100 KB each.
- Share the photo PIN with families privately (not on public social media).

**Photos without a PIN:** at the top of `Code.gs`, `var PHOTOS_OPEN_ = true;`
lets anyone with the page link see the visit photos without the photo PIN.
Set it to `false` to require the PIN again. Either way, deploy a new version
(section 7). The team code is still needed to tap or upload photos, and photos
still stop showing after `photosUntil`.

## 5. Changing codes

If a code leaks: open the Sheet → **🎅 Santa → Make new PINs**. Helpers'
phones are signed out on their next tap and must sign in with the new code;
their unsent taps are kept. Visitors must enter the new photo PIN.

Wrong photo PINs are limited: 20 wrong tries in 10 minutes locks photo viewing
for 10 minutes. If it keeps happening, the lock lasts 1 hour, then 6 hours. If
families report "Too many wrong tries", someone is guessing: run
**Make new PINs** (this also clears the lock) and share the new PIN privately.
The team code is never locked (so nobody can lock Team Santa out), which is why
it is 8 characters.

## 6. After the event

- Photos stop being viewable after `photosUntil`.
- Delete the Drive folder (or move the photos somewhere private) when you no
  longer need them, and clear the `Photos` tab.
- To reuse next year: clear `Events` and `Photos` (keep the header rows),
  update `start`, `photosUntil` and `Stops`, and run **Make new PINs**. In
  `santa/index.html`, update the year in the `<title>`, the Spotify playlist,
  the lyrics PDF (`santa/carols-2026.pdf` and its link in the "Carols we’ll
  sing" card) and the static text (the live subtitle takes its year from `start`).

## 7. Changing the code later

After editing the Apps Script code: **Deploy → Manage deployments → ✏️ Edit →
Version: New version → Deploy**. This keeps the same URL. A *new deployment*
would give a new URL that has to go into `index.html`.

## 8. Limits and privacy

- Anyone with the page can see stop names, areas and times. That is the same
  as the current demo page.
- Photos are only in the private Drive folder and only sent to people with the
  photo PIN or team code, unless `PHOTOS_OPEN_` is `true`: then anyone with the
  page link can see them. Ask families before photographing children.
- Apps Script allows about 30 requests at the same time per account. The
  page polls every 20 seconds, pauses in background tabs, and the server
  caches the state for 10 seconds, which is fine for a few hundred viewers.

## 9. Developing locally

Requires Node 18 or newer. No `npm install` is needed for the tests.

```sh
node --test _santa/test/*.test.js        # API rules + Apps Script glue (mocked)
node _santa/test/fake-server.js          # http://localhost:8787/santa/
                                         # team code TEAMCODE, photo PIN 123456
curl -X POST -d on  localhost:8787/__offline   # simulate no signal
curl -X POST -d off localhost:8787/__offline
```

Browser check (Chrome + puppeteer-core, installed outside the repo):

```sh
mkdir /tmp/pp && (cd /tmp/pp && npm i puppeteer-core@23)
NODE_PATH=/tmp/pp/node_modules node _santa/test/browser-check.js
```

With `var API="";` the page runs the demo (the small "Demo ▾" menu next to
the date holds Play guided demo, Mid-visit preview and Before start) and stores
nothing on a server. Once `API` is set the menu is hidden; open `/santa/?demo`
to see the demo on the live site. "▶ Demo" (also auto-run on load) plays a ~27s
guided tour: before the start → a mid-route visit (all visit scenes) → flying
to the last stop → grand dinner → tour complete.

**Highlights video.** After the tour, the "Tour complete" card can show a
"▶️ Watch the highlights" button. Put the unlisted YouTube video or playlist
link in `var VIDEO="";` at the top of the script in `santa/index.html`. Leave it
empty to hide the button.

**Map route.** The "📍 Map" button opens Google Maps through every stop. It uses
`MAP_ADDR` near the top of the script in `santa/index.html`: one address per
stop, in the same order as the Stops tab. Note that the link is public. If the
number of addresses doesn't match the number of stops, the `area` names are used.
The same addresses are shown under each home in the route list, each linking to
that address in Google Maps. With a mismatched count, no addresses are shown.
