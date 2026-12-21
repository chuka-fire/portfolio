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
  `thumbs/`, rejects traversal, and presigned URLs expire after 10 minutes.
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
2. Export Google Photos via Google Takeout (Photos only). Run the ingest +
   thumbnail scripts from the photo-archive prototype to produce
   `data/index.json`, thumbnails, and the `media/…` + `thumbs/…` layout.
3. Upload originals (and thumbnails) to B2 with `rclone copy` (never sync /
   delete). Originals exist **only** in the private bucket.
4. Point index entries at the presign endpoint, e.g.
   `"originalUrl": "/api/diary/presign?key=media/2025/IMG_0001.jpg"`, and
   replace `public/diary/data/index.json` (+ thumbnails if served from the
   site instead of B2).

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
      → `400`.
- [ ] With `DIARY_USER`/`DIARY_PASSWORD` unset → `/diary/` returns `503`.
- [ ] Presigned URL stops working ~10 minutes after it was minted.

## Rollback

Delete `public/diary/`, `routes/diary.js`, this file, and the diary lines in
`app.js`. The public portfolio is untouched by this feature, so rollback is
just removing those additions.
