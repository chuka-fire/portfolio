// Photo Diary frontend — vanilla JS, no dependencies.
//
// Data contract (data/index.json, produced by scripts/ingest.mjs or
// scripts/make-sample-data.mjs):
// {
//   generatedAt, sample?: boolean,
//   items: [{
//     id, filename, type: "photo"|"video", takenAt: ISO string,
//     description?, favorite?, sizeBytes?, width?, height?, durationSec?,
//     geo?: { lat, lng }, thumbUrl, originalUrl, sample?
//   }]
// }

// Index loading: try the real index in private B2 first
// (GET /api/diary/presign?key=data/index.json&redirect=1), fall back to the
// bundled data/index.json sample. thumbUrl/originalUrl are opaque: bare B2
// keys (media/…, thumbs/…), presign-endpoint URLs, or local sample paths —
// resolveMediaUrl() normalizes all three.

const $ = (sel) => document.querySelector(sel);
const els = {
  timeline: $('#timeline'), empty: $('#empty'), loadError: $('#loadError'),
  loadErrorDetail: $('#loadErrorDetail'), search: $('#search'),
  clearSearch: $('#clearSearch'), year: $('#yearFilter'),
  typeFilters: $('#typeFilters'), stats: $('#stats'),
  resultCount: $('#resultCount'), sampleBadge: $('#sampleBadge'),
  lightbox: $('#lightbox'), lbImg: $('#lbImg'), lbVideo: $('#lbVideo'),
  lbCaption: $('#lbCaption'), lbCounter: $('#lbCounter'),
  lbDownload: $('#lbDownload'), lbMeta: $('#lbMeta'),
  lbMetaList: $('#lbMetaList'), lbPosterNote: $('#lbPosterNote'),
  lbInfo: $('#lbInfo'), loading: $('#loading'), toTop: $('#toTop'),
  onThisDay: $('#onThisDay'), scrubber: $('#scrubber'),
  scrubberThumb: $('#scrubberThumb'), scrubberLabel: $('#scrubberLabel'),
  slideshowBtn: $('#slideshowBtn'), lbSlideshow: $('#lbSlideshow'),
  lbZoomBadge: $('#lbZoomBadge'), slideshowBar: $('#slideshowBar'),
  slideshowProgress: $('#slideshowProgress'), slideshowPaused: $('#slideshowPaused'),
  selectBtn: $('#selectBtn'), folderFilter: $('#folderFilter'),
  organizeBtn: $('#organizeBtn'), actionBar: $('#actionBar'),
  selCount: $('#selCount'), folderSheet: $('#folderSheet'),
  organizeSheet: $('#organizeSheet'), folderList: $('#folderList'),
  organizeFolderList: $('#organizeFolderList'), toast: $('#toast'),
  toastText: $('#toastText'), toastUndo: $('#toastUndo'), lbFav: $('#lbFav'),
};

let items = [];        // all items, newest first
let visible = [];      // after search/filters — lightbox navigates this list
let current = -1;      // index into lbList while lightbox is open
let lbList = [];       // list the lightbox navigates (visible, On-this-day, or a month)
let otdItems = [];     // On-this-day items for today, newest year first
const state = { query: '', type: 'all', year: 'all', view: 'all' }; // view: all | trash | folder:<id>

/* ---------------- organization state (localStorage) ----------------
   The index is static JSON and originals live in private B2, so folders,
   favorite overrides and soft-delete (hide) live client-side and can be
   exported/imported as JSON (later: synced to B2 as data/organize.json).
   Hiding NEVER deletes a B2 object; trash is just a filtered view. */
const ORG_KEY = 'photo-diary-org-v1';
let org = { v: 1, folders: [], assignments: {}, favorites: {}, hidden: {}, updatedAt: null };
try {
  const saved = JSON.parse(localStorage.getItem(ORG_KEY) || 'null');
  if (saved && saved.v === 1) org = { ...org, ...saved };
} catch { /* corrupted/blocked storage: start fresh, export still works */ }
function saveOrg() {
  org.updatedAt = new Date().toISOString();
  try { localStorage.setItem(ORG_KEY, JSON.stringify(org)); }
  catch { toast('Could not save organization on this device (storage full/blocked). Export a JSON backup.'); }
}
const isFav = (item) => item.id in org.favorites ? !!org.favorites[item.id] : !!item.favorite;
const isHidden = (item) => !!org.hidden[item.id];
const foldersOf = (item) => org.assignments[item.id] || [];
const folderById = (id) => org.folders.find((f) => f.id === id);
const itemById = (id) => items.find((i) => i.id === id);
function sanitizeOrg(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Not an organization file');
  const clean = { v: 1, folders: [], assignments: {}, favorites: {}, hidden: {}, updatedAt: raw.updatedAt || null };
  for (const f of Array.isArray(raw.folders) ? raw.folders : []) {
    if (f && typeof f.id === 'string' && typeof f.name === 'string' && f.name.trim())
      clean.folders.push({ id: f.id.slice(0, 80), name: f.name.trim().slice(0, 60), createdAt: f.createdAt || null });
  }
  const known = new Set(clean.folders.map((f) => f.id));
  for (const [id, list] of Object.entries(raw.assignments || {}))
    if (Array.isArray(list)) { const v = list.filter((x) => known.has(x)); if (v.length) clean.assignments[id] = [...new Set(v)]; }
  for (const [id, v] of Object.entries(raw.favorites || {})) clean.favorites[id] = !!v;
  for (const [id, v] of Object.entries(raw.hidden || {})) if (v) clean.hidden[id] = typeof v === 'string' ? v : true;
  return clean;
}

const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
});
const fmtMonth = (d) => d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const fmtBytes = (n) => {
  if (!n && n !== 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
};
const fmtDuration = (s) => {
  if (!s && s !== 0) return '';
  const m = Math.floor(s / 60), sec = Math.round(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
};
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Resolve an item URL to something an <img>/<video>/download can load:
//   /api/diary/presign?key=…   -> add redirect=1 (302 to B2), download=1 if asked
//   media/… | thumbs/… | data/… (bare B2 keys from ingest.mjs)
//                              -> presign endpoint for that key
//   anything else (sample-media/…, https://…) -> passed through untouched
// The presign route is auth-protected and mints 10-minute B2 URLs, so real
// originals/thumbnails/index never sit in this (public) repo.
function resolveMediaUrl(url, { download = false } = {}) {
  if (!url) return url;
  if (/^(media|thumbs|data)\//.test(url)) {
    url = '/api/diary/presign?key=' + encodeURIComponent(url);
  }
  if (!url.startsWith('/api/diary/presign')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + 'redirect=1' + (download ? '&download=1' : '');
}

async function fetchIndex(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.items)) throw new Error(`No items array in ${url}`);
  return data;
}

async function load() {
  try {
    // Real library: index lives in private B2 at data/index.json, reached via
    // the auth-protected presign route (302 -> short-lived presigned URL).
    // Fallback: the bundled data/index.json (sample data in this repo, or a
    // local preview) when B2 is not configured/published yet.
    let data;
    try {
      data = await fetchIndex('/api/diary/presign?key=' +
        encodeURIComponent('data/index.json') + '&redirect=1');
    } catch {
      data = await fetchIndex('data/index.json');
    }
    items = data.items.slice().sort((a, b) => b.takenAt.localeCompare(a.takenAt));
    els.sampleBadge.hidden = !(data.sample || items.some((i) => i.sample));
    buildYearFilter();
    buildFolderFilter();
    buildStats();
    render();
    els.loading.hidden = true;
  } catch (err) {
    els.loading.hidden = true;
    els.loadError.hidden = false;
    els.loadErrorDetail.textContent = err.message;
  }
}

function buildYearFilter() {
  const years = [...new Set(items.map((i) => i.takenAt.slice(0, 4)))].sort().reverse();
  for (const y of years) {
    const opt = document.createElement('option');
    opt.value = y; opt.textContent = y;
    els.year.append(opt);
  }
}

function buildStats() {
  const photos = items.filter((i) => i.type === 'photo').length;
  const videos = items.length - photos;
  const total = items.reduce((sum, i) => sum + (i.sizeBytes || 0), 0);
  els.stats.textContent =
    `${items.length.toLocaleString()} items · ${photos.toLocaleString()} photos · ` +
    `${videos.toLocaleString()} videos · ${fmtBytes(total)}`;
}

function matches(item) {
  if (state.view === 'trash' ? !isHidden(item) : isHidden(item)) return false;
  if (state.view.startsWith('folder:') && !foldersOf(item).includes(state.view.slice(7))) return false;
  if (state.type === 'photo' && item.type !== 'photo') return false;
  if (state.type === 'video' && item.type !== 'video') return false;
  if (state.type === 'favorite' && !isFav(item)) return false;
  if (state.year !== 'all' && !item.takenAt.startsWith(state.year)) return false;
  if (state.query) {
    const hay = [item.filename, item.description, item.takenAt.slice(0, 10),
      fmtDate(item.takenAt), fmtMonth(new Date(item.takenAt))]
      .join(' ').toLowerCase();
    // Every word must match somewhere ("beach 2025" works).
    if (!state.query.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
}

/* on-this-day:start */
// Items taken on today's month/day in earlier years, newest first.
// Feb 29 memories surface on Feb 28 in non-leap years.
function onThisDayItems(list, today = new Date()) {
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return list.filter((i) => {
    const [y, m, d] = i.takenAt.slice(0, 10).split('-');
    if (Number(y) >= today.getFullYear()) return false;
    if (m === mm && d === dd) return true;
    return mm === '02' && dd === '28' && !leap(today.getFullYear()) && m === '02' && d === '29';
  }).sort((a, b) => b.takenAt.localeCompare(a.takenAt));
}
/* on-this-day:end */

function renderOnThisDay() {
  const filtering = state.query || state.type !== 'all' || state.year !== 'all' || state.view !== 'all';
  otdItems = filtering ? [] : onThisDayItems(items.filter((i) => !isHidden(i)));
  els.onThisDay.hidden = otdItems.length === 0;
  if (!otdItems.length) { els.onThisDay.innerHTML = ''; return; }
  const thisYear = new Date().getFullYear();
  const tiles = otdItems.map((item, idx) => {
    const yearsAgo = thisYear - Number(item.takenAt.slice(0, 4));
    return `<div class="otd-cell">${tileHtml(item, idx, 'otd')}
      <span class="otd-label">${yearsAgo} year${yearsAgo === 1 ? '' : 's'} ago · ${item.takenAt.slice(0, 4)}</span></div>`;
  }).join('');
  els.onThisDay.innerHTML = `<div class="month-head otd-head"><h2>✦ On this day</h2>
    <span class="month-count">${otdItems.length} memor${otdItems.length === 1 ? 'y' : 'ies'}</span></div>
    <div class="otd-row">${tiles}</div>`;
}

function render() {
  visible = items.filter(matches);
  els.resultCount.textContent = visible.length === items.length
    ? '' : `${visible.length.toLocaleString()} of ${items.length.toLocaleString()} shown`;
  els.empty.hidden = visible.length > 0;

  // Group by month, preserving newest-first order.
  const groups = new Map();
  visible.forEach((item, idx) => {
    const key = item.takenAt.slice(0, 7); // YYYY-MM
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push([item, idx]);
  });

  els.timeline.innerHTML = [...groups.entries()].map(([key, entries]) => {
    const label = fmtMonth(new Date(`${key}-15T12:00:00`));
    const tiles = entries.map(([item, idx]) => tileHtml(item, idx)).join('');
    return `<section class="month" data-key="${key}" data-label="${escapeHtml(label)}">
      <div class="month-head"><h2>${escapeHtml(label)}</h2>
      <span class="month-count">${entries.length} item${entries.length === 1 ? '' : 's'}</span>
      <button class="month-select" data-select-month="${key}" aria-label="Select all in ${escapeHtml(label)}" title="Select all in month">☑</button>
      <button class="month-play" data-month="${key}" aria-label="Play ${escapeHtml(label)} as slideshow" title="Slideshow">▶</button></div>
      <div class="grid">${tiles}</div></section>`;
  }).join('');
  els.slideshowBtn.disabled = visible.length === 0;
  renderOnThisDay();
  updateScrubber();
}

function tileHtml(item, idx, list = 'visible') {
  const ar = item.width && item.height ? (item.width / item.height).toFixed(3) : '1.333';
  const badge = item.type === 'video'
    ? `<span class="badge">▶ ${fmtDuration(item.durationSec)}</span>` : '';
  const fav = isFav(item) ? '<span class="fav" title="Favorite">★</span>' : '';
  const inFolders = foldersOf(item).length;
  const folderBadge = inFolders ? `<span class="folder-badge" title="In ${inFolders} folder${inFolders === 1 ? '' : 's'}">📁${inFolders > 1 ? inFolders : ''}</span>` : '';
  const selected = selectedIds.has(item.id);
  const caption = item.description || item.filename;
  return `<button class="tile${selected ? ' selected' : ''}" style="--ar:${ar}" data-idx="${idx}" data-list="${list}" data-id="${escapeHtml(item.id)}"
      aria-pressed="${selected}" aria-label="${escapeHtml(caption)}, ${escapeHtml(fmtDate(item.takenAt))}">
    <img src="${escapeHtml(resolveMediaUrl(item.thumbUrl))}" alt="" loading="lazy" decoding="async" onload="this.classList.add('loaded')" draggable="false">
    <span class="check" aria-hidden="true">✓</span>
    ${fav}${folderBadge}${badge}
    <span class="tile-caption">${escapeHtml(caption)}</span>
  </button>`;
}

/* ---------------- lightbox ---------------- */

let lastTile = null;
function setInfo(open) {
  els.lbMeta.hidden = !open;
  els.lbInfo.setAttribute('aria-pressed', String(open));
  els.lbInfo.setAttribute('aria-expanded', String(open));
  els.lbInfo.setAttribute('aria-label', open ? 'Hide details' : 'Show details');
  els.lbInfo.classList.toggle('active', open);
  els.lightbox.classList.toggle('info-open', open);
}
const infoOpen = () => !els.lbMeta.hidden;
function openLightbox(idx, tileEl, list = visible) {
  lbList = list;
  current = idx;
  lastTile = tileEl || null;
  setInfo(false);
  els.lightbox.classList.remove('chrome-hidden');
  els.lightbox.hidden = false;
  document.body.style.overflow = 'hidden';
  showCurrent();
  $('#lbClose').focus({ preventScroll: true });
}
function closeLightbox() {
  stopSlideshow();
  resetZoom();
  setInfo(false);
  els.lightbox.hidden = true;
  document.body.style.overflow = '';
  els.lbVideo.pause();
  els.lbVideo.removeAttribute('src');
  current = -1;
  if (lastTile) lastTile.focus({ preventScroll: true });
}
function step(delta) {
  if (!lbList.length) return;
  current = (current + delta + lbList.length) % lbList.length;
  els.lightbox.classList.remove('slide-next', 'slide-prev');
  void els.lightbox.offsetWidth; // restart animation
  els.lightbox.classList.add(delta > 0 ? 'slide-next' : 'slide-prev');
  showCurrent();
}
function showCurrent() {
  const item = lbList[current];
  resetZoom();
  if (!item) return;
  const isVideo = item.type === 'video';
  // Judge playability by filename: presign URLs hide the extension in ?key=.
  const urlExt = (item.originalUrl || '').split('?')[0].match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const playable = isVideo && item.originalUrl &&
    (urlExt ? ['mp4', 'webm', 'mov'].includes(urlExt)
            : /\.(mp4|webm|mov)$/i.test(item.filename || ''));

  els.lbVideo.pause();
  els.lbImg.hidden = playable;
  els.lbVideo.hidden = !playable;
  els.lbPosterNote.hidden = !(isVideo && !playable);
  if (playable) {
    els.lbVideo.src = resolveMediaUrl(item.originalUrl);
    els.lbVideo.poster = resolveMediaUrl(item.thumbUrl) || '';
  } else {
    els.lbImg.src = resolveMediaUrl(item.originalUrl || item.thumbUrl);
    els.lbImg.alt = item.description || item.filename;
  }
  els.lbCaption.textContent =
    [item.description, fmtDate(item.takenAt)].filter(Boolean).join(' · ');
  els.lbCounter.textContent = `${current + 1} / ${lbList.length}`;
  els.lbDownload.href = resolveMediaUrl(item.originalUrl || item.thumbUrl, { download: true });
  els.lbDownload.setAttribute('download', item.filename || 'download');
  els.lbFav.textContent = isFav(item) ? '★' : '☆';
  els.lbFav.setAttribute('aria-pressed', String(isFav(item)));
  els.lbFav.classList.toggle('active', isFav(item));
  renderMeta(item);
  scheduleSlideshowAdvance(item);
  // Preload neighbours so arrow-key browsing feels instant.
  for (const d of [-1, 1]) {
    const n = lbList[(current + d + lbList.length) % lbList.length];
    if (n?.thumbUrl) new Image().src = resolveMediaUrl(n.thumbUrl);
  }
}
function renderMeta(item) {
  const rows = [
    ['Date', new Date(item.takenAt).toLocaleString()],
    ['Filename', item.filename],
    ['Type', item.type],
    ['Size', fmtBytes(item.sizeBytes)],
    ['Dimensions', item.width && item.height ? `${item.width} × ${item.height}` : '—'],
  ];
  if (item.type === 'video') rows.push(['Duration', fmtDuration(item.durationSec) || '—']);
  if (item.description) rows.push(['Description', item.description]);
  if (isFav(item)) rows.push(['Favorite', '★ Yes']);
  const itemFolders = foldersOf(item).map((id) => folderById(id)?.name).filter(Boolean);
  if (itemFolders.length) rows.push(['Folders', itemFolders.join(', ')]);
  if (isHidden(item)) rows.push(['Status', 'In trash (hidden — original kept)']);
  if (item.geo?.lat != null && item.geo?.lng != null) {
    const { lat, lng } = item.geo;
    rows.push(['Location',
      `${lat.toFixed(5)}, ${lng.toFixed(5)} · ` +
      `<a href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=15/${lat}/${lng}" target="_blank" rel="noopener">map</a>`]);
  }
  if (item.sample) rows.push(['Note', 'Sample placeholder — not a real photo']);
  els.lbMetaList.innerHTML = rows.map(([k, v]) =>
    `<dt>${escapeHtml(k)}</dt><dd>${k === 'Location' ? v : escapeHtml(v)}</dd>`).join('');
}

/* ---------------- pinch zoom (photos only) ---------------- */

const zoom = { scale: 1, x: 0, y: 0 };
let zoomBadgeTimer = null;
function applyZoom(animate = false) {
  els.lbImg.style.transition = animate ? 'transform .25s ease' : 'none';
  els.lbImg.style.transform =
    `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`;
  els.lightbox.classList.toggle('zoomed', zoom.scale > 1.01);
  if (zoom.scale > 1.01) {
    els.lbZoomBadge.textContent = `${Math.round(zoom.scale * 100)}%`;
    els.lbZoomBadge.hidden = false;
    clearTimeout(zoomBadgeTimer);
    zoomBadgeTimer = setTimeout(() => { els.lbZoomBadge.hidden = true; }, 900);
  } else els.lbZoomBadge.hidden = true;
}
function clampZoom() {
  zoom.scale = Math.min(5, Math.max(1, zoom.scale));
  const w = els.lbImg.clientWidth || 0, h = els.lbImg.clientHeight || 0;
  const maxX = (w * (zoom.scale - 1)) / 2, maxY = (h * (zoom.scale - 1)) / 2;
  zoom.x = Math.min(maxX, Math.max(-maxX, zoom.x));
  zoom.y = Math.min(maxY, Math.max(-maxY, zoom.y));
  if (zoom.scale <= 1.01) { zoom.scale = 1; zoom.x = 0; zoom.y = 0; }
}
function resetZoom() {
  zoom.scale = 1; zoom.x = 0; zoom.y = 0;
  if (els.lbImg) applyZoom(false);
}
const zoomable = () => !els.lbImg.hidden && !els.lightbox.hidden;

// Pointer gestures on the photo: 1 finger pans when zoomed, 2 fingers pinch,
// double-tap toggles 1x/2.5x. Videos never get these handlers (native controls).
const pointers = new Map();
let pinchStart = null, panStart = null, lastTap = 0, suppressClickUntil = 0;
els.lbImg.addEventListener('pointerdown', (e) => {
  if (!zoomable()) return;
  els.lbImg.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: zoom.scale,
                   cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, x: zoom.x, y: zoom.y };
    panStart = null;
  } else if (pointers.size === 1 && zoom.scale > 1.01) {
    panStart = { x: e.clientX, y: e.clientY, zx: zoom.x, zy: zoom.y, moved: false };
  }
});
els.lbImg.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinchStart && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    zoom.scale = pinchStart.scale * (Math.hypot(a.x - b.x, a.y - b.y) / pinchStart.dist);
    zoom.x = pinchStart.x + ((a.x + b.x) / 2 - pinchStart.cx);
    zoom.y = pinchStart.y + ((a.y + b.y) / 2 - pinchStart.cy);
    clampZoom(); applyZoom();
    suppressClickUntil = Date.now() + 350;
  } else if (panStart && pointers.size === 1) {
    zoom.x = panStart.zx + (e.clientX - panStart.x);
    zoom.y = panStart.zy + (e.clientY - panStart.y);
    if (Math.hypot(e.clientX - panStart.x, e.clientY - panStart.y) > 6) {
      panStart.moved = true; suppressClickUntil = Date.now() + 350;
    }
    clampZoom(); applyZoom();
  }
});
function endPointer(e) {
  const wasPinch = !!pinchStart;
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchStart = null;
  if (pointers.size === 0) {
    if (zoom.scale <= 1.01) { resetZoom(); applyZoom(true); }
    // Double-tap / double-click toggles zoom (not after a pinch or pan).
    const now = Date.now();
    if (!wasPinch && !(panStart && panStart.moved) && e.type === 'pointerup') {
      if (now - lastTap < 320) {
        lastTap = 0; suppressClickUntil = now + 350;
        if (zoom.scale > 1.01) resetZoom();
        else {
          zoom.scale = 2.5;
          const r = els.lbImg.getBoundingClientRect();
          zoom.x = (r.left + r.width / 2 - e.clientX) * 1.5;
          zoom.y = (r.top + r.height / 2 - e.clientY) * 1.5;
          clampZoom();
        }
        applyZoom(true);
      } else lastTap = now;
    }
    panStart = null;
  }
}
els.lbImg.addEventListener('pointerup', endPointer);
els.lbImg.addEventListener('pointercancel', endPointer);
els.lbImg.addEventListener('wheel', (e) => {
  if (!zoomable()) return;
  e.preventDefault();
  zoom.scale *= e.deltaY < 0 ? 1.15 : 1 / 1.15;
  clampZoom(); applyZoom();
}, { passive: false });
els.lbImg.addEventListener('dragstart', (e) => e.preventDefault());

/* ---------------- slideshow ---------------- */

const show = { active: false, paused: false, timer: null };
const PHOTO_MS = 4000, VIDEO_CAP_MS = 45000;
function startSlideshow(list, startIdx = 0, tileEl = null) {
  if (!list.length) return;
  openLightbox(startIdx, tileEl, list);
  show.active = true; show.paused = false;
  els.lightbox.classList.add('slideshow');
  els.lightbox.classList.remove('chrome-hidden');
  setInfo(false);
  els.lbSlideshow.textContent = '❚❚';
  els.lbSlideshow.setAttribute('aria-pressed', 'true');
  els.lbSlideshow.setAttribute('aria-label', 'Stop slideshow');
  els.slideshowBar.hidden = false;
  els.slideshowPaused.hidden = true;
  scheduleSlideshowAdvance(lbList[current]);
}
function stopSlideshow() {
  if (!show.active) return;
  show.active = false; show.paused = false;
  clearTimeout(show.timer);
  els.lightbox.classList.remove('slideshow');
  els.lbSlideshow.textContent = '▶';
  els.lbSlideshow.setAttribute('aria-pressed', 'false');
  els.lbSlideshow.setAttribute('aria-label', 'Play slideshow from here');
  els.slideshowBar.hidden = true;
  els.slideshowPaused.hidden = true;
}
function setSlideshowPaused(paused) {
  if (!show.active) return;
  show.paused = paused;
  els.slideshowPaused.hidden = !paused;
  if (paused) {
    clearTimeout(show.timer);
    els.slideshowProgress.style.transition = 'none';
    if (!els.lbVideo.hidden) els.lbVideo.pause();
  } else {
    if (!els.lbVideo.hidden) els.lbVideo.play().catch(() => {});
    scheduleSlideshowAdvance(lbList[current]);
  }
}
function scheduleSlideshowAdvance(item) {
  clearTimeout(show.timer);
  if (!show.active || show.paused || !item) return;
  const isVideo = !els.lbVideo.hidden;
  let ms = PHOTO_MS;
  if (isVideo) {
    els.lbVideo.play().catch(() => {});
    const dur = (item.durationSec || els.lbVideo.duration || 0) * 1000;
    ms = Math.min(VIDEO_CAP_MS, dur > 0 ? dur + 400 : VIDEO_CAP_MS);
  }
  // Progress bar: restart, then animate to full over the item's slot.
  const bar = els.slideshowProgress;
  bar.style.transition = 'none'; bar.style.width = '0%';
  void bar.offsetWidth;
  bar.style.transition = `width ${ms}ms linear`; bar.style.width = '100%';
  show.timer = setTimeout(() => {
    if (!show.active || show.paused) return;
    if (current >= lbList.length - 1) { stopSlideshow(); return; } // end: stay on last
    step(1);
  }, ms);
}
els.lbVideo.addEventListener('ended', () => {
  if (!show.active || show.paused) return;
  clearTimeout(show.timer);
  if (current >= lbList.length - 1) stopSlideshow(); else step(1);
});

/* ---------------- timeline scrubber ---------------- */

let scrubSections = [];
function updateScrubber() {
  scrubSections = [...els.timeline.querySelectorAll('.month')];
  const docH = document.documentElement.scrollHeight;
  els.scrubber.hidden = scrubSections.length < 3 || docH <= innerHeight * 1.5;
  positionScrubberThumb();
}
function scrubFraction() {
  const max = document.documentElement.scrollHeight - innerHeight;
  return max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
}
function positionScrubberThumb() {
  if (els.scrubber.hidden) return;
  const f = scrubFraction();
  els.scrubberThumb.style.top = `${f * 100}%`;
  els.scrubber.setAttribute('aria-valuenow', String(Math.round(f * 100)));
}
function scrubLabelAt(f) {
  const targetY = f * (document.documentElement.scrollHeight - innerHeight) + innerHeight * 0.35;
  let label = scrubSections[0]?.dataset.label || '';
  for (const sec of scrubSections) {
    if (sec.offsetTop <= targetY) label = sec.dataset.label; else break;
  }
  return label;
}
let scrubbing = false;
function scrubTo(clientY) {
  const r = els.scrubber.getBoundingClientRect();
  const f = Math.min(1, Math.max(0, (clientY - r.top) / r.height));
  const max = document.documentElement.scrollHeight - innerHeight;
  scrollTo({ top: f * max, behavior: 'auto' });
  els.scrubberLabel.textContent = scrubLabelAt(f);
  els.scrubberLabel.hidden = false;
  els.scrubberLabel.style.top = `${f * 100}%`;
  els.scrubber.setAttribute('aria-valuetext', els.scrubberLabel.textContent);
  positionScrubberThumb();
}
els.scrubber.addEventListener('pointerdown', (e) => {
  scrubbing = true;
  els.scrubber.setPointerCapture(e.pointerId);
  els.scrubber.classList.add('active');
  scrubTo(e.clientY);
  e.preventDefault();
});
els.scrubber.addEventListener('pointermove', (e) => { if (scrubbing) scrubTo(e.clientY); });
const endScrub = () => {
  scrubbing = false;
  els.scrubber.classList.remove('active');
  els.scrubberLabel.hidden = true;
};
els.scrubber.addEventListener('pointerup', endScrub);
els.scrubber.addEventListener('pointercancel', endScrub);
els.scrubber.addEventListener('keydown', (e) => {
  if (!['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const tops = scrubSections.map((sec) => sec.offsetTop - 130);
  let idx = tops.findIndex((t) => t > scrollY + 4);
  if (idx === -1) idx = tops.length;
  const jump = e.key.startsWith('Page') ? 6 : 1;
  let target = e.key === 'Home' ? 0
    : e.key === 'End' ? tops.length - 1
    : (e.key === 'ArrowDown' || e.key === 'PageDown')
      ? Math.min(tops.length - 1, idx - 1 + jump)
      : Math.max(0, idx - 1 - jump);
  scrollTo({ top: tops[target], behavior: 'smooth' });
  els.scrubberLabel.textContent = scrubSections[target]?.dataset.label || '';
  els.scrubberLabel.hidden = false;
  clearTimeout(els.scrubber._labelTimer);
  els.scrubber._labelTimer = setTimeout(() => { els.scrubberLabel.hidden = true; }, 1200);
});


/* ---------------- multi-select + organize ---------------- */

const selectedIds = new Set();
let selectMode = false;
let lastSelectedIdx = null; // for shift-click ranges in `visible`

function toast(msg, undoFn = null) {
  els.toastText.textContent = msg;
  els.toast.hidden = false;
  els.toastUndo.hidden = !undoFn;
  els.toastUndo.onclick = () => { els.toast.hidden = true; undoFn?.(); };
  clearTimeout(els.toast._t);
  els.toast._t = setTimeout(() => { els.toast.hidden = true; }, undoFn ? 7000 : 3500);
}
function setSelectMode(on) {
  selectMode = on;
  document.body.classList.toggle('select-mode', on);
  els.selectBtn.classList.toggle('active', on);
  els.selectBtn.setAttribute('aria-pressed', String(on));
  els.actionBar.hidden = !on;
  if (!on) { selectedIds.clear(); lastSelectedIdx = null; refreshTileSelection(); }
  updateActionBar();
}
function updateActionBar() {
  const n = selectedIds.size;
  els.selCount.textContent = `${n} selected`;
  const inTrash = state.view === 'trash';
  $('#actHide').textContent = inTrash ? '↩ Restore' : '🗑 Hide';
  for (const id of ['actFolder', 'actFav', 'actHide', 'actDownload', 'actShare', 'actClear'])
    $('#' + id).disabled = n === 0;
  if (n) {
    const sel = [...selectedIds].map(itemById).filter(Boolean);
    $('#actFav').textContent = sel.every(isFav) ? '☆ Unfavorite' : '★ Favorite';
  }
}
function refreshTileSelection() {
  document.querySelectorAll('.tile[data-id]').forEach((t) => {
    const on = selectedIds.has(t.dataset.id);
    t.classList.toggle('selected', on);
    t.setAttribute('aria-pressed', String(on));
  });
  updateActionBar();
}
function setSelected(id, on) {
  if (on) selectedIds.add(id); else selectedIds.delete(id);
  document.querySelectorAll(`.tile[data-id="${CSS.escape(id)}"]`).forEach((t) => {
    t.classList.toggle('selected', on);
    t.setAttribute('aria-pressed', String(on));
  });
  updateActionBar();
}
const toggleSelected = (id) => setSelected(id, !selectedIds.has(id));

function buildFolderFilter() {
  const cur = state.view;
  els.folderFilter.innerHTML = '<option value="all">All items</option>' +
    org.folders.map((f) => {
      const n = Object.values(org.assignments).filter((l) => l.includes(f.id)).length;
      return `<option value="folder:${escapeHtml(f.id)}">📁 ${escapeHtml(f.name)} (${n})</option>`;
    }).join('') +
    `<option value="trash">🗑 Trash (${Object.keys(org.hidden).length})</option>`;
  els.folderFilter.value = [...els.folderFilter.options].some((o) => o.value === cur) ? cur : 'all';
  state.view = els.folderFilter.value;
  $('#trashCount').textContent = Object.keys(org.hidden).length;
}
function createFolder(name) {
  name = name.trim().slice(0, 60);
  if (!name) return null;
  const existing = org.folders.find((f) => f.name.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  const folder = { id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
                   name, createdAt: new Date().toISOString() };
  org.folders.push(folder); saveOrg(); buildFolderFilter();
  return folder;
}
function addSelectedToFolder(folder) {
  let added = 0;
  for (const id of selectedIds) {
    const list = org.assignments[id] || (org.assignments[id] = []);
    if (!list.includes(folder.id)) { list.push(folder.id); added++; }
  }
  saveOrg(); buildFolderFilter(); render();
  toast(`Added ${added} item${added === 1 ? '' : 's'} to “${folder.name}”`);
}
function folderRowHtml(f, { addMode }) {
  const n = Object.values(org.assignments).filter((l) => l.includes(f.id)).length;
  return `<div class="folder-row">
    <button class="folder-main" data-folder="${escapeHtml(f.id)}">${addMode ? '📁' : '📂'} ${escapeHtml(f.name)}
      <span class="month-count">${n} item${n === 1 ? '' : 's'}</span></button>
    <button class="icon-btn folder-tool" data-rename="${escapeHtml(f.id)}" aria-label="Rename ${escapeHtml(f.name)}" title="Rename">✎</button>
    <button class="icon-btn folder-tool" data-delete-folder="${escapeHtml(f.id)}" aria-label="Delete folder ${escapeHtml(f.name)}" title="Delete folder (items are kept)">🗑</button>
  </div>`;
}
function renderFolderLists() {
  const empty = '<p class="sheet-note">No folders yet — create one below.</p>';
  els.folderList.innerHTML = org.folders.length
    ? org.folders.map((f) => folderRowHtml(f, { addMode: true })).join('') : empty;
  els.organizeFolderList.innerHTML = org.folders.length
    ? org.folders.map((f) => folderRowHtml(f, { addMode: false })).join('') : empty;
  $('#folderSheetNote').textContent =
    `${selectedIds.size} selected item${selectedIds.size === 1 ? '' : 's'} — tap a folder to add.`;
  $('#removeFromFolder').hidden = !state.view.startsWith('folder:');
  $('#trashCount').textContent = Object.keys(org.hidden).length;
}
function openSheet(dlg) {
  renderFolderLists();
  if (typeof dlg.showModal === 'function') { if (!dlg.open) dlg.showModal(); }
  else dlg.setAttribute('open', '');
}
const closeSheet = (dlg) => { if (dlg.open) dlg.close(); else dlg.removeAttribute('open'); };

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const selectedItems = () => [...selectedIds].map(itemById).filter(Boolean);

function wireOrganize() {
  els.selectBtn.addEventListener('click', () => setSelectMode(!selectMode));
  els.folderFilter.addEventListener('change', () => {
    state.view = els.folderFilter.value; selectedIds.clear(); refreshTileSelection(); render();
  });
  els.organizeBtn.addEventListener('click', () => openSheet(els.organizeSheet));
  document.querySelectorAll('[data-close]').forEach((b) =>
    b.addEventListener('click', () => closeSheet(b.closest('dialog'))));
  for (const dlg of [els.folderSheet, els.organizeSheet])
    dlg.addEventListener('click', (e) => { if (e.target === dlg) closeSheet(dlg); });

  $('#actDone').addEventListener('click', () => setSelectMode(false));
  $('#actClear').addEventListener('click', () => { selectedIds.clear(); refreshTileSelection(); });
  $('#actFolder').addEventListener('click', () => openSheet(els.folderSheet));
  $('#actFav').addEventListener('click', () => {
    const sel = selectedItems(), target = !sel.every(isFav);
    const before = { ...org.favorites };
    sel.forEach((i) => { org.favorites[i.id] = target; });
    saveOrg(); render(); refreshTileSelection();
    toast(target ? `Favorited ${sel.length}` : `Unfavorited ${sel.length}`,
      () => { org.favorites = before; saveOrg(); render(); refreshTileSelection(); });
  });
  $('#actHide').addEventListener('click', () => {
    const sel = selectedItems(), restoring = state.view === 'trash';
    const before = { ...org.hidden };
    sel.forEach((i) => {
      if (restoring) delete org.hidden[i.id];
      else org.hidden[i.id] = new Date().toISOString();
    });
    saveOrg(); buildFolderFilter(); selectedIds.clear(); render(); refreshTileSelection();
    toast(restoring ? `Restored ${sel.length} from trash`
                    : `Hid ${sel.length} — in Trash, originals kept`,
      () => { org.hidden = before; saveOrg(); buildFolderFilter(); render(); });
  });
  $('#actDownload').addEventListener('click', async () => {
    const sel = selectedItems();
    toast(`Downloading ${sel.length} original${sel.length === 1 ? '' : 's'} — allow multiple downloads if asked`);
    for (const item of sel) { // sequential so presign + browser keep up
      const a = document.createElement('a');
      a.href = resolveMediaUrl(item.originalUrl || item.thumbUrl, { download: true });
      a.download = item.filename || 'download';
      document.body.append(a); a.click(); a.remove();
      await new Promise((r) => setTimeout(r, 650));
    }
  });
  $('#actShare').addEventListener('click', async () => {
    const sel = selectedItems();
    const payload = { exportedAt: new Date().toISOString(), count: sel.length,
      items: sel.map((i) => ({ id: i.id, filename: i.filename, takenAt: i.takenAt, type: i.type })) };
    const text = sel.map((i) => `${i.filename} (${i.takenAt.slice(0, 10)})`).join('\n');
    if (navigator.share) {
      try { await navigator.share({ title: `Photo Diary selection (${sel.length})`, text }); return; }
      catch { /* user cancelled or unsupported payload: fall through to file */ }
    }
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      'photo-diary-selection.json');
    toast('Selection list downloaded as JSON');
  });

  const onFolderListClick = (addMode) => (e) => {
    const rename = e.target.closest('[data-rename]');
    const del = e.target.closest('[data-delete-folder]');
    const main = e.target.closest('[data-folder]');
    if (rename) {
      const f = folderById(rename.dataset.rename);
      const name = prompt('Rename folder', f.name)?.trim().slice(0, 60);
      if (name) { f.name = name; saveOrg(); buildFolderFilter(); renderFolderLists(); }
    } else if (del) {
      const f = folderById(del.dataset.deleteFolder);
      if (!confirm(`Delete folder “${f.name}”? Items themselves are kept.`)) return;
      org.folders = org.folders.filter((x) => x.id !== f.id);
      for (const id of Object.keys(org.assignments)) {
        org.assignments[id] = org.assignments[id].filter((x) => x !== f.id);
        if (!org.assignments[id].length) delete org.assignments[id];
      }
      if (state.view === 'folder:' + f.id) state.view = 'all';
      saveOrg(); buildFolderFilter(); renderFolderLists(); render();
      toast(`Folder “${f.name}” deleted — items kept`);
    } else if (main) {
      const f = folderById(main.dataset.folder);
      if (addMode) { addSelectedToFolder(f); closeSheet(els.folderSheet); }
      else {
        state.view = 'folder:' + f.id; buildFolderFilter(); closeSheet(els.organizeSheet); render();
      }
    }
  };
  els.folderList.addEventListener('click', onFolderListClick(true));
  els.organizeFolderList.addEventListener('click', onFolderListClick(false));
  $('#newFolderForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = createFolder($('#newFolderName').value);
    $('#newFolderName').value = '';
    if (f) { addSelectedToFolder(f); closeSheet(els.folderSheet); }
  });
  $('#orgNewFolderForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (createFolder($('#orgNewFolderName').value)) renderFolderLists();
    $('#orgNewFolderName').value = '';
  });
  $('#removeFromFolder').addEventListener('click', () => {
    const fid = state.view.slice(7);
    for (const id of selectedIds) {
      if (org.assignments[id]) {
        org.assignments[id] = org.assignments[id].filter((x) => x !== fid);
        if (!org.assignments[id].length) delete org.assignments[id];
      }
    }
    saveOrg(); buildFolderFilter(); selectedIds.clear(); closeSheet(els.folderSheet);
    render(); refreshTileSelection(); toast('Removed from folder');
  });
  $('#viewTrash').addEventListener('click', () => {
    state.view = 'trash'; buildFolderFilter(); closeSheet(els.organizeSheet); render();
  });
  $('#exportOrg').addEventListener('click', () => {
    downloadBlob(new Blob([JSON.stringify(org, null, 2)], { type: 'application/json' }),
      'photo-diary-organize.json');
    toast('Organization exported — keep it with your backups');
  });
  $('#importOrg').addEventListener('change', async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const incoming = sanitizeOrg(JSON.parse(await file.text()));
      if (!confirm(`Replace current organization with the imported file?\n` +
        `${incoming.folders.length} folders, ${Object.keys(incoming.hidden).length} hidden, ` +
        `${Object.keys(incoming.favorites).length} favorite overrides.`)) return;
      org = incoming; saveOrg(); buildFolderFilter(); renderFolderLists(); render();
      toast('Organization imported');
    } catch (err) { toast(`Import failed: ${err.message}`); }
  });
  els.lbFav.addEventListener('click', () => {
    const item = lbList[current]; if (!item) return;
    org.favorites[item.id] = !isFav(item); saveOrg(); showCurrent(); render();
  });
}

/* Long-press a tile to enter select mode; drag across tiles to paint a
   selection; shift-click for a range. Vertical touch scroll still works
   (tiles keep touch-action: pan-y) — drag sideways/diagonally to select. */
let pressTimer = null, dragSelect = null, suppressTileClickUntil = 0;
function tileFromEvent(e) { return e.target.closest?.('.tile[data-id]'); }
function onTilePointerDown(e) {
  const tile = tileFromEvent(e);
  if (!tile || e.button > 0) return;
  if (selectMode) {
    dragSelect = { target: !selectedIds.has(tile.dataset.id), moved: false, startId: tile.dataset.id };
    return;
  }
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    setSelectMode(true);
    setSelected(tile.dataset.id, true);
    dragSelect = { target: true, moved: true, startId: tile.dataset.id };
    suppressTileClickUntil = Date.now() + 600;
    navigator.vibrate?.(15);
  }, 450);
}
function onTilePointerMove(e) {
  if (!dragSelect) { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 12) clearTimeout(pressTimer); return; }
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.tile[data-id]');
  if (el && el.dataset.id !== dragSelect.startId) {
    dragSelect.moved = true;
    setSelected(el.dataset.id, dragSelect.target);
    suppressTileClickUntil = Date.now() + 600;
  }
}
function onTilePointerUp() {
  clearTimeout(pressTimer);
  if (dragSelect?.moved) suppressTileClickUntil = Date.now() + 600;
  dragSelect = null;
}
for (const root of [els.timeline, els.onThisDay]) {
  root.addEventListener('pointerdown', onTilePointerDown);
  root.addEventListener('pointermove', onTilePointerMove);
  root.addEventListener('pointerup', onTilePointerUp);
  root.addEventListener('pointercancel', onTilePointerUp);
  root.addEventListener('contextmenu', (e) => { if (tileFromEvent(e)) e.preventDefault(); });
}
wireOrganize();

/* ---------------- events ---------------- */

function tileClick(e) {
  const monthSel = e.target.closest('[data-select-month]');
  if (monthSel) {
    if (!selectMode) setSelectMode(true);
    const monthItems = visible.filter((i) => i.takenAt.startsWith(monthSel.dataset.selectMonth));
    const allOn = monthItems.every((i) => selectedIds.has(i.id));
    monthItems.forEach((i) => allOn ? selectedIds.delete(i.id) : selectedIds.add(i.id));
    refreshTileSelection();
    return;
  }
  const play = e.target.closest('.month-play');
  if (play) {
    const monthItems = visible.filter((i) => i.takenAt.startsWith(play.dataset.month));
    startSlideshow(monthItems, 0, play);
    return;
  }
  const tile = e.target.closest('.tile');
  if (!tile) return;
  if (Date.now() < suppressTileClickUntil) return; // long-press / drag-select
  if (selectMode) {
    const idx = Number(tile.dataset.idx);
    if (e.shiftKey && lastSelectedIdx != null && tile.dataset.list === 'visible') {
      const [a, b] = [Math.min(lastSelectedIdx, idx), Math.max(lastSelectedIdx, idx)];
      visible.slice(a, b + 1).forEach((i) => selectedIds.add(i.id));
      refreshTileSelection();
    } else toggleSelected(tile.dataset.id);
    lastSelectedIdx = idx;
    return;
  }
  const list = tile.dataset.list === 'otd' ? otdItems : visible;
  openLightbox(Number(tile.dataset.idx), tile, list);
}
els.timeline.addEventListener('click', tileClick);
els.onThisDay.addEventListener('click', tileClick);
els.slideshowBtn.addEventListener('click', () => startSlideshow(visible, 0));
els.lbSlideshow.addEventListener('click', () => {
  if (show.active) stopSlideshow();
  else startSlideshow(lbList.length ? lbList : visible, Math.max(0, current));
});
let searchTimer = null;
els.search.addEventListener('input', () => {
  state.query = els.search.value.trim();
  els.clearSearch.hidden = !state.query;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, 120);
});
els.clearSearch.addEventListener('click', () => {
  els.search.value = ''; state.query = ''; els.clearSearch.hidden = true; render();
  els.search.focus();
});
els.typeFilters.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-type]');
  if (!btn) return;
  state.type = btn.dataset.type;
  els.typeFilters.querySelectorAll('.chip').forEach((c) => {
    c.classList.toggle('active', c === btn);
    c.setAttribute('aria-pressed', String(c === btn));
  });
  render();
});
els.year.addEventListener('change', () => { state.year = els.year.value; render(); });
$('#resetFilters').addEventListener('click', () => {
  state.query = ''; state.type = 'all'; state.year = 'all'; state.view = 'all';
  els.search.value = ''; els.year.value = 'all'; els.folderFilter.value = 'all'; els.clearSearch.hidden = true;
  els.typeFilters.querySelectorAll('.chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.type === 'all');
    c.setAttribute('aria-pressed', String(c.dataset.type === 'all'));
  });
  render();
});

$('#lbClose').addEventListener('click', closeLightbox);
$('#lbPrev').addEventListener('click', () => step(-1));
$('#lbNext').addEventListener('click', () => step(1));
els.lbInfo.addEventListener('click', () => setInfo(!infoOpen()));
$('#lbMetaClose').addEventListener('click', () => { setInfo(false); els.lbInfo.focus({ preventScroll: true }); });
els.lbImg.addEventListener('click', () => {
  if (Date.now() < suppressClickUntil) return; // was a pinch/pan/double-tap
  if (show.active) { setSlideshowPaused(!show.paused); return; }
  if (infoOpen()) setInfo(false);
  else if (zoom.scale <= 1.01) els.lightbox.classList.toggle('chrome-hidden');
});
els.lightbox.addEventListener('click', (e) => {
  if (e.target === els.lightbox) closeLightbox();
});
document.addEventListener('keydown', (e) => {
  if (els.lightbox.hidden) {
    if (e.key === 'Escape' && selectMode) { setSelectMode(false); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && selectMode &&
        document.activeElement !== els.search) {
      e.preventDefault();
      visible.forEach((i) => selectedIds.add(i.id));
      refreshTileSelection();
      return;
    }
    if (e.key === '/' && document.activeElement !== els.search) {
      e.preventDefault(); els.search.focus();
    }
    return;
  }
  if (e.key === 'Escape') {
    if (infoOpen()) setInfo(false);
    else if (show.active) stopSlideshow();
    else closeLightbox();
  }
  else if (e.key === ' ' && show.active) { e.preventDefault(); setSlideshowPaused(!show.paused); }
  else if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'Home') { current = 0; showCurrent(); }
  else if (e.key === 'End') { current = lbList.length - 1; showCurrent(); }
  else if (e.key.toLowerCase() === 'i' && !e.metaKey && !e.ctrlKey) setInfo(!infoOpen());
});
// Swipe: left/right = prev/next, down = close. Ignore gestures that start on
// video controls, buttons, or the details panel so they keep working.
let touchStart = null;
els.lightbox.addEventListener('touchstart', (e) => {
  if (e.touches.length > 1 || zoom.scale > 1.01 ||
      e.target.closest('video, button, a, .meta-panel')) { touchStart = null; return; }
  const t = e.touches[0];
  touchStart = { x: t.clientX, y: t.clientY };
}, { passive: true });
els.lightbox.addEventListener('touchend', (e) => {
  if (!touchStart) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touchStart.x, dy = t.clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) step(dx < 0 ? 1 : -1);
  else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.4) {
    if (infoOpen()) setInfo(false);
    else if (show.active) stopSlideshow();
    else closeLightbox();
  }
}, { passive: true });

// Back-to-top button once the timeline is scrolled.
addEventListener('scroll', () => {
  els.toTop.hidden = scrollY < 900;
  positionScrubberThumb();
}, { passive: true });
addEventListener('resize', updateScrubber);
els.toTop.addEventListener('click', () => scrollTo({ top: 0, behavior: 'smooth' }));

load();
