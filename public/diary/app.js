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
// thumbUrl / originalUrl are opaque to the UI: local paths for sample data,
// and in production either thumbs/... paths inside this protected folder or
// /api/diary/presign?key=media/... URLs, which the serverless function turns
// into short-lived B2 presigned URLs (see ../README.md). resolveMediaUrl()
// below adds redirect=1 (and download=1 for the download button) to presign
// URLs so <img>/<video> tags follow them straight to B2.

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
};

let items = [];        // all items, newest first
let visible = [];      // after search/filters — lightbox navigates this list
let current = -1;      // index into visible while lightbox is open
const state = { query: '', type: 'all', year: 'all' };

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

// Presign-endpoint URLs return JSON by default; media tags need the 302
// redirect to B2 instead. Any other URL (sample files, local thumbs) is
// passed through untouched.
function resolveMediaUrl(url, { download = false } = {}) {
  if (!url) return url;
  if (!url.startsWith('/api/diary/presign')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + 'redirect=1' + (download ? '&download=1' : '');
}

async function load() {
  try {
    const res = await fetch('data/index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching data/index.json`);
    const data = await res.json();
    items = (data.items || []).slice().sort((a, b) => b.takenAt.localeCompare(a.takenAt));
    els.sampleBadge.hidden = !(data.sample || items.some((i) => i.sample));
    buildYearFilter();
    buildStats();
    render();
  } catch (err) {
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
  if (state.type === 'photo' && item.type !== 'photo') return false;
  if (state.type === 'video' && item.type !== 'video') return false;
  if (state.type === 'favorite' && !item.favorite) return false;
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
    return `<section class="month">
      <div class="month-head"><h2>${escapeHtml(label)}</h2>
      <span class="month-count">${entries.length} item${entries.length === 1 ? '' : 's'}</span></div>
      <div class="grid">${tiles}</div></section>`;
  }).join('');
}

function tileHtml(item, idx) {
  const ar = item.width && item.height ? (item.width / item.height).toFixed(3) : '1.333';
  const badge = item.type === 'video'
    ? `<span class="badge">▶ ${fmtDuration(item.durationSec)}</span>` : '';
  const fav = item.favorite ? '<span class="fav" title="Favorite">★</span>' : '';
  const caption = item.description || item.filename;
  return `<button class="tile" style="--ar:${ar}" data-idx="${idx}"
      aria-label="${escapeHtml(caption)}, ${escapeHtml(fmtDate(item.takenAt))}">
    <img src="${escapeHtml(resolveMediaUrl(item.thumbUrl))}" alt="" loading="lazy" decoding="async">
    ${fav}${badge}
    <span class="tile-caption">${escapeHtml(caption)}</span>
  </button>`;
}

/* ---------------- lightbox ---------------- */

function openLightbox(idx) {
  current = idx;
  els.lightbox.hidden = false;
  document.body.style.overflow = 'hidden';
  showCurrent();
  $('#lbClose').focus();
}
function closeLightbox() {
  els.lightbox.hidden = true;
  document.body.style.overflow = '';
  els.lbVideo.pause();
  els.lbVideo.removeAttribute('src');
  current = -1;
}
function step(delta) {
  if (!visible.length) return;
  current = (current + delta + visible.length) % visible.length;
  showCurrent();
}
function showCurrent() {
  const item = visible[current];
  if (!item) return;
  const isVideo = item.type === 'video';
  // Judge playability by filename: presign URLs hide the extension in ?key=.
  const playable = isVideo && item.originalUrl &&
    /\.(mp4|webm|mov)$/i.test(item.filename || item.originalUrl);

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
  els.lbCounter.textContent = `${current + 1} / ${visible.length}`;
  els.lbDownload.href = resolveMediaUrl(item.originalUrl || item.thumbUrl, { download: true });
  els.lbDownload.setAttribute('download', item.filename || 'download');
  renderMeta(item);
  // Preload neighbours so arrow-key browsing feels instant.
  for (const d of [-1, 1]) {
    const n = visible[(current + d + visible.length) % visible.length];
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
  if (item.favorite) rows.push(['Favorite', '★ Yes']);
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

/* ---------------- events ---------------- */

els.timeline.addEventListener('click', (e) => {
  const tile = e.target.closest('.tile');
  if (tile) openLightbox(Number(tile.dataset.idx));
});
els.search.addEventListener('input', () => {
  state.query = els.search.value.trim();
  els.clearSearch.hidden = !state.query;
  render();
});
els.clearSearch.addEventListener('click', () => {
  els.search.value = ''; state.query = ''; els.clearSearch.hidden = true; render();
  els.search.focus();
});
els.typeFilters.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-type]');
  if (!btn) return;
  state.type = btn.dataset.type;
  els.typeFilters.querySelectorAll('.chip').forEach((c) =>
    c.classList.toggle('active', c === btn));
  render();
});
els.year.addEventListener('change', () => { state.year = els.year.value; render(); });
$('#resetFilters').addEventListener('click', () => {
  state.query = ''; state.type = 'all'; state.year = 'all';
  els.search.value = ''; els.year.value = 'all'; els.clearSearch.hidden = true;
  els.typeFilters.querySelectorAll('.chip').forEach((c) =>
    c.classList.toggle('active', c.dataset.type === 'all'));
  render();
});

$('#lbClose').addEventListener('click', closeLightbox);
$('#lbPrev').addEventListener('click', () => step(-1));
$('#lbNext').addEventListener('click', () => step(1));
$('#lbInfo').addEventListener('click', () => { els.lbMeta.hidden = !els.lbMeta.hidden; });
els.lightbox.addEventListener('click', (e) => {
  if (e.target === els.lightbox) closeLightbox();
});
document.addEventListener('keydown', (e) => {
  if (els.lightbox.hidden) {
    if (e.key === '/' && document.activeElement !== els.search) {
      e.preventDefault(); els.search.focus();
    }
    return;
  }
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key.toLowerCase() === 'i') els.lbMeta.hidden = !els.lbMeta.hidden;
});
// Basic swipe support on touch devices.
let touchX = null;
els.lightbox.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
els.lightbox.addEventListener('touchend', (e) => {
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 60) step(dx < 0 ? 1 : -1);
  touchX = null;
}, { passive: true });

load();
