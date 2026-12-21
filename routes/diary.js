// Photo Diary routes — basic auth + Backblaze B2 presigned URLs.
//
// Mounted in app.js BEFORE express.static, so diary files under
// public/diary/ are never served without authentication:
//
//   app.use('/diary', diaryAuth);
//   app.use('/api/diary', diaryAuth);
//   app.get('/api/diary/presign', presignHandler);
//
// Presign route:
//   GET /api/diary/presign?key=media/2025/IMG_0001.jpg
//   GET /api/diary/presign?key=media/2025/IMG_0001.jpg&redirect=1
//   GET /api/diary/presign?key=media/2025/IMG_0001.jpg&redirect=1&download=1
//
// Without redirect=1 it returns JSON { url, expiresIn } (handy for testing).
// With redirect=1 it 302-redirects to the presigned URL, which is what the
// diary <img>/<video>/download links use (app.js adds the parameter).
// download=1 additionally signs a Content-Disposition: attachment header so
// the browser saves the file under its original name.
//
// Security:
//   - Basic auth from env DIARY_USER / DIARY_PASSWORD; fails closed (503)
//     when they are unset, so the diary can never go public by accident.
//   - The presign handler re-checks auth (defense in depth — this endpoint
//     must never be an open URL minter).
//   - Only keys under media/, thumbs/ or data/ in the bucket (data/index.json
//     is the diary index — it lives in B2, never in the public repo);
//     traversal rejected.
//   - B2 credentials stay server-side in env vars, never in the browser:
//       B2_KEY_ID, B2_APPLICATION_KEY   (bucket-scoped, READ-ONLY key)
//       B2_BUCKET                       e.g. chuka-photo-diary
//       B2_ENDPOINT                     e.g. s3.eu-central-003.backblazeb2.com
//       B2_REGION    (optional; parsed from the endpoint when omitted)
//   - Presigned URLs expire after 10 minutes.
//
// Dependency-free: SigV4 signing implemented with node:crypto only.
// See DIARY.md for setup, publishing real photos, and rollback.

'use strict';

const crypto = require('node:crypto');

const EXPIRES_SECONDS = 600; // 10 minutes
const ALLOWED_PREFIXES = ['media/', 'thumbs/', 'data/'];

/* ---------------- basic auth ---------------- */

function timingSafeEqualStr(a, b) {
  const left = Buffer.from(String(a ?? ''), 'utf8');
  const right = Buffer.from(String(b ?? ''), 'utf8');
  // Hash first so timingSafeEqual always compares equal-length buffers and
  // length differences don't short-circuit.
  const leftHash = crypto.createHash('sha256').update(left).digest();
  const rightHash = crypto.createHash('sha256').update(right).digest();
  return crypto.timingSafeEqual(leftHash, rightHash) && left.length === right.length;
}

function checkAuth(authorizationHeader, env) {
  const expectedUser = env && env.DIARY_USER;
  const expectedPassword = env && env.DIARY_PASSWORD;
  if (!expectedUser || !expectedPassword) return 'misconfigured';
  const match = /^Basic\s+(.+)$/i.exec(String(authorizationHeader || '').trim());
  if (!match) return 'unauthorized';
  let decoded;
  try {
    decoded = Buffer.from(match[1].trim(), 'base64').toString('utf8');
  } catch {
    return 'unauthorized';
  }
  const colon = decoded.indexOf(':');
  if (colon < 0) return 'unauthorized';
  const userOk = timingSafeEqualStr(decoded.slice(0, colon), expectedUser);
  const passwordOk = timingSafeEqualStr(decoded.slice(colon + 1), expectedPassword);
  return userOk && passwordOk ? 'ok' : 'unauthorized';
}

/* ---------------- key validation ---------------- */

/**
 * A key is acceptable only if it is a clean relative path under media/, thumbs/ or data/: no leading slash, no backslashes, no empty/dot/dot-dot segments.
 * Returns the normalized key, or null when rejected.
 */
function validateKey(rawKey) {
  if (typeof rawKey !== 'string' || rawKey.length === 0 || rawKey.length > 1024) return null;
  if (rawKey.includes('\\') || rawKey.includes('\0')) return null;
  if (rawKey.startsWith('/') || rawKey.includes('//')) return null;
  if (!ALLOWED_PREFIXES.some((prefix) => rawKey.startsWith(prefix))) return null;
  const segments = rawKey.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) return null;
  // Under data/ only the diary index itself is signable.
  if (rawKey.startsWith('data/') && rawKey !== 'data/index.json') return null;
  return rawKey;
}

/* ---------------- SigV4 presigning ---------------- */

// Strict RFC 3986 encoding as SigV4 requires (encodeURIComponent leaves
// !'()* unescaped; those must be encoded too).
function uriEncode(value, encodeSlash = true) {
  let out = '';
  for (const ch of String(value)) {
    if (/^[A-Za-z0-9\-._~]$/.test(ch)) out += ch;
    else if (ch === '/' && !encodeSlash) out += ch;
    else {
      for (const byte of Buffer.from(ch, 'utf8')) {
        out += '%' + byte.toString(16).toUpperCase().padStart(2, '0');
      }
    }
  }
  return out;
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function deriveSigningKey(secret, dateStamp, region, service) {
  const kDate = hmac('AWS4' + secret, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

/** "s3.eu-central-003.backblazeb2.com" -> "eu-central-003" (or null). */
function regionFromEndpoint(endpoint) {
  const match = /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i.exec(endpoint || '');
  return match ? match[1] : null;
}

function normalizeEndpoint(raw) {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

/**
 * Build a presigned GET URL for one B2 object (virtual-hosted style:
 * https://<bucket>.<endpoint>/<key>?...). Pure function — `now` is
 * injectable so tests are deterministic.
 */
function presignUrl({ key, bucket, endpoint, region, keyId, applicationKey, download, now }) {
  const host = `${bucket}.${endpoint}`;
  const date = now instanceof Date ? now : new Date();
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;

  const params = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${keyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(EXPIRES_SECONDS),
    'X-Amz-SignedHeaders': 'host',
  };
  if (download) {
    const filename = key.split('/').pop().replace(/["\r\n]/g, '_');
    params['response-content-disposition'] = `attachment; filename="${filename}"`;
  }

  const canonicalQuery = Object.keys(params)
    .sort()
    .map((name) => `${uriEncode(name)}=${uriEncode(params[name])}`)
    .join('&');
  const canonicalUri = '/' + uriEncode(key, false);
  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQuery,
    `host:${host}`,
    '',
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = deriveSigningKey(applicationKey, dateStamp, region, 's3');
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/* ---------------- Express basic-auth middleware ---------------- */

/**
 * Protects /diary and /api/diary. Fails closed: without DIARY_USER and
 * DIARY_PASSWORD set in the environment, every diary request gets a 503
 * instead of the files.
 */
function diaryAuth(req, res, next) {
  const auth = checkAuth(req.headers && req.headers.authorization, process.env);
  if (auth === 'misconfigured') {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.end('Photo Diary is not configured yet (DIARY_USER / DIARY_PASSWORD).');
  }
  if (auth !== 'ok') {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Photo Diary", charset="UTF-8"');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.end('Authentication required');
  }
  return next();
}

/* ---------------- presign HTTP handler ---------------- */

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function presignHandler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  const auth = checkAuth(req.headers && req.headers.authorization, process.env);
  if (auth === 'misconfigured') {
    return sendJson(res, 503, { error: 'Diary auth is not configured' });
  }
  if (auth !== 'ok') {
    res.setHeader('WWW-Authenticate', 'Basic realm="Photo Diary", charset="UTF-8"');
    return sendJson(res, 401, { error: 'Authentication required' });
  }

  const url = new URL(req.url, 'http://localhost');
  const key = validateKey(url.searchParams.get('key'));
  if (!key) {
    return sendJson(res, 400, { error: 'Invalid key (must be under media/, thumbs/ or data/)' });
  }

  const bucket = process.env.B2_BUCKET;
  const endpoint = normalizeEndpoint(process.env.B2_ENDPOINT);
  const keyId = process.env.B2_KEY_ID;
  const applicationKey = process.env.B2_APPLICATION_KEY;
  const region = process.env.B2_REGION || regionFromEndpoint(endpoint);
  if (!bucket || !endpoint || !keyId || !applicationKey || !region) {
    return sendJson(res, 503, { error: 'Backblaze B2 is not configured' });
  }

  const signedUrl = presignUrl({
    key,
    bucket,
    endpoint,
    region,
    keyId,
    applicationKey,
    download: url.searchParams.get('download') === '1',
    now: new Date(),
  });

  if (url.searchParams.get('redirect') === '1') {
    res.statusCode = 302;
    res.setHeader('Location', signedUrl);
    res.setHeader('Cache-Control', 'no-store');
    return res.end();
  }
  return sendJson(res, 200, { url: signedUrl, expiresIn: EXPIRES_SECONDS });
}

module.exports = { diaryAuth, presignHandler };
// Exported for unit tests.
module.exports.presignUrl = presignUrl;
module.exports.validateKey = validateKey;
module.exports.checkAuth = checkAuth;
module.exports.regionFromEndpoint = regionFromEndpoint;
module.exports.EXPIRES_SECONDS = EXPIRES_SECONDS;
