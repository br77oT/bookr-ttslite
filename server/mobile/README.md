# Bookr Android releases

What the `/mobile` page serves. Nothing here is edited by hand except `version.json`.

- `version.json` — **edit this to cut a new version**: bump `version`, rewrite `notes`
  (an array of one-line strings). The next deploy is stamped with it.
- `releases.json` — written by the deploy script; newest first. Each entry records the
  version, a monotonically increasing build number, the notes as they were at deploy
  time, date, file name, size and sha256.
- `apk/` — the APK files (`bookr-<version>-b<build>.apk`). The deploy keeps the newest
  5 and deletes older ones (and their entries).

Deploy from the Android project:

    cd ~/dev/Productivity/BookrAndroid/AndroidApp && ./deploy-apk.sh

That syncs the frontend, sets `versionName`/`versionCode` in the Gradle project to the
version and build number, builds the debug APK, copies it here and prepends the release.
Restart the reader server (`./startup-ui.sh -f` at the TTSLite root) only when
`server.js` changed — the page reads these files on every request.

Routes (all reachable without a login, so a fresh phone can download):

- `/mobile` — the download page
- `/mobile/bookr-latest.apk` — newest APK
- `/mobile/apk/<file>` — a specific APK from the history
- `/api/mobile/version` — JSON: current version + notes + releases
