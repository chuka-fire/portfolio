# Photo Diary

A private photo diary at `/diary/` on this site. The diary page itself is a
small static app (`public/diary/`); the original photos live in a **private**
Backblaze B2 bucket and are only ever reached through short-lived presigned
URLs minted by `GET /api/diary/presign` (`routes/diary.js`).

Right now the diary ships with **sample data only** (24 placeholder items,
labelled SAMPLE in the UI). No real photos are in this repo.

## How protection works

- `app.js` mounts `diaryAuth` for `/diary` and `/api/diary` **before**
  `express.static`, so diary files are never served without authentication.
- Auth is HTTP basic auth against `DIARY_USER` / `DIARY_PASSWORD` env vars.
  If they are unset, every diary request fails closed with `503` — the diary
  cannot accidentally go public.
- The presign handler re-checks auth, only signs keys under `media/` or
  `thumbs/` plus the single index key `data/index.json`, rejects traversal,
  and presigned URLs expire after 10 minutes.
- The diary app loads its index from B2 first
  (`/api/diary/presign?key=data/index.json&redirect=1`) and falls back to the
  bundled sample `public/diary/data/index.json` when B2 is not published yet.
  Item `thumbUrl`/`originalUrl` are bare B2 keys (`thumbs/…`, `media/…`);
  `app.js` resolves them through the presign route. So the real index,
  thumbnails and originals all live only in private B2 — nothing real is
  committed to this repo.
- **Bucket CORS (required):** fetching the presigned `data/index.json`
  cross-origin needs a CORS rule on the B2 bucket allowing `GET` from
  `https://chukaokoro.com` (Backblaze console → bucket → CORS Rules, or the
  B2 API). Images/video don't need it; the index fetch does.
- Basic auth has no logout or rate limiting, so use a long random
  `DIARY_PASSWORD`. It is only ever sent over HTTPS.

## Environment variables (set in Vercel → Project → Settings → Environment Variables)

| Name | Value |
|---|---|
| `DIARY_USER` | Username for the diary login (your choice) |
| `DIARY_PASSWORD` | Long random password for the diary login |
| `B2_KEY_ID` | Backblaze B2 application key ID — bucket-scoped, **read-only** |
| `B2_APPLICATION_KEY` | That key's secret |
| `B2_BUCKET` | Private bucket name, e.g. `chuka-photo-diary` |
| `B2_ENDPOINT` | e.g. `s3.eu-central-003.backblazeb2.com` (EU Central / Amsterdam) |
| `B2_REGION` | Optional; parsed from `B2_ENDPOINT` when omitted |

Never commit real values. `.env` is gitignored for local development.

## Publishing real photos (later, not in this change)

1. Create the Backblaze B2 account with region **EU Central (Amsterdam)** —
   region is chosen at signup and cannot be changed. Create a **private**
   bucket with Object Lock + versioning, a lifecycle rule expiring old
   versions, and a daily cap/alert. Create two keys: a read/write key for
   uploads (kept only on the uploading machine) and a bucket-scoped
   **read-only** key for this site (`B2_KEY_ID` / `B2_APPLICATION_KEY`).
2. Export Google Photos via Google Takeout (Photos only). Run
   `scripts/ingest.mjs` (index with dates/GPS, dimensions/duration via
   ffprobe, sha256 per item, upload manifest) + `scripts/make-thumbs.sh`.
3. Publish with `B2_BUCKET=chuka-photo-diary node scripts/publish.mjs`
   (dry-run first, then `--execute`): `rclone copy --checksum` only, never
   sync/delete, uploading `media/…` originals, `thumbs/…` thumbnails and
   `data/index.json`, then verifying remote counts/sizes. Originals,
   thumbnails and the real index exist **only** in the private bucket.
4. Set the bucket CORS rule (above). The diary then shows the real library
   automatically; the bundled sample index is only a fallback. No repo
   change is needed to publish new photos — re-run ingest + publish.

> **Warning — this repo is currently public.** The sample index/thumbnails
> are harmless, but a real `index.json` and real thumbnails must never be
> committed to a public repo: they reveal filenames, dates, and locations.
> Before publishing real data, either make this repository private, or keep
> index + thumbnails in B2 too and serve them via presigned URLs. Originals
> stay in private B2 either way.

## Test checklist

- [ ] Incognito: `/` loads the public portfolio with no login prompt.
- [ ] Incognito: `/diary/` prompts for login; wrong password → `401`.
- [ ] Correct login → diary loads (sample data, SAMPLE badge visible).
- [ ] `/diary/data/index.json` without login → `401`, not the JSON.
- [ ] `/api/diary/presign?key=media/test.jpg` logged in → JSON with a
      presigned URL (or `503` until B2 env vars are set); `key=../secret`
      and `key=data/other.json` → `400`; `key=data/index.json` → `200`.
- [ ] After publishing real data: diary loads real index from B2 (no SAMPLE
      badge); if it still shows SAMPLE, check bucket CORS + B2 env vars.
- [ ] With `DIARY_USER`/`DIARY_PASSWORD` unset → `/diary/` returns `503`.
- [ ] Presigned URL stops working ~10 minutes after it was minted.

## Rollback

Delete `public/diary/`, `routes/diary.js`, this file, and the diary lines in
`app.js`. The public portfolio is untouched by this feature, so rollback is
just removing those additions.
