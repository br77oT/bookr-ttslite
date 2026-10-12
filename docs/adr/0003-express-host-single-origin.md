# An Express host puts both backends on one origin

Supersedes [0002](0002-separate-origin-spa-with-cors.md).

The app ships with its own Express server (`server/server.js`). It stores
nothing: it serves the built SPA with an `index.html` fallback and reverse-
proxies `/api`, `/library`, `/export` to the Library backend (pojo, `:4005`) and
`/tts` to the TTS backend (`:4006`). The Vite dev server proxies the same paths,
so `npm run dev` and the built app route identically.

## Why, rather than a separate origin plus CORS

- **Neither backend needs a change.** 0002's "single allowed change" — a CORS
  middleware on pojo — turned out to be avoidable. Both backends run exactly as
  they are.
- **The session cookie keeps working.** pojo authenticates with an httpOnly
  `bkr_session` cookie and a JS-readable `bkr_uid`. Same-origin means both are
  sent automatically, so accounts, per-user reading positions, bookmarks, tags
  and pins all work with no credentials plumbing. Cross-origin would have meant
  `credentials: 'include'` on every call *and* a non-wildcard
  `Access-Control-Allow-Origin` with `Allow-Credentials`, for every origin the
  app might be served from.
- **One address for a phone.** Reading over the LAN needs one reachable host,
  not three. The old UI derived the TTS URL from `location.hostname:4006`, which
  broke behind anything that wasn't a plain LAN IP.
- **`localStorage` is per-origin either way.** 0002 accepted losing the old
  keys; this does too. It is not a reason to prefer either option, and no
  migration was built.

## Consequences

- The app has a runtime dependency it did not have before: the host must be
  running. `./start.sh` checks both backends and says which is down.
- **Trailing slashes in the proxy filter are load-bearing.** The SPA owns the
  bare route `/library` (the bookshelf); the backend owns `/library/<bookId>/…`
  (a book's own files). An early version proxied the bare path too and served
  the old vanilla `library.html` to anyone who loaded `/library` directly rather
  than navigating to it client-side.
- Mounting with `app.use('/api', proxy)` is wrong here: Express strips the mount
  prefix, so `/api/library` reaches the backend as `/library`. The proxies are
  mounted at the root with a `pathFilter` instead.
- Pointing the browser straight at a backend is still possible for anyone who
  wants it (`VITE_LIBRARY_URL`, `VITE_TTS_URL` at build time) — that path does
  require CORS, and is not the default.
