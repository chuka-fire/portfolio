// Vercel Edge Middleware — basic-auth gate for the Photo Diary only.
//
// Drop this file at the ROOT of the existing Vercel project (next to
// package.json / vercel.json). The matcher below scopes it to /diary and
// /api/diary/*, so the public portfolio pages are never touched.
//
// Credentials come from environment variables set in the Vercel dashboard
// (Project → Settings → Environment Variables):
//   DIARY_USER      e.g. chuka
//   DIARY_PASSWORD  a long random password (password manager, never in git)
//
// If either variable is missing the diary fails CLOSED (503) rather than
// silently serving photos without a password.
//
// No dependencies; runs in the Edge runtime (no Node APIs used).

export const config = {
  matcher: ['/diary', '/diary/:path*', '/api/diary/:path*'],
};

/**
 * Constant-time-ish string comparison: always scans the full length of the
 * longer string and never exits early on a mismatch, so response timing
 * doesn't reveal how many leading characters were correct.
 */
export function timingSafeEqualStr(a, b) {
  const left = String(a ?? '');
  const right = String(b ?? '');
  const len = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < len; i++) {
    diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/** Parse an `Authorization: Basic ...` header into { user, password } or null. */
export function parseBasicAuth(header) {
  if (!header || typeof header !== 'string') return null;
  const match = /^Basic\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  let decoded;
  try {
    decoded = atob(match[1].trim());
  } catch {
    return null;
  }
  const colon = decoded.indexOf(':');
  if (colon < 0) return null;
  // Password may itself contain colons; only the first one separates.
  return { user: decoded.slice(0, colon), password: decoded.slice(colon + 1) };
}

/**
 * Decide access. Returns one of:
 *   'ok'             credentials match
 *   'unauthorized'   missing/wrong credentials
 *   'misconfigured'  DIARY_USER / DIARY_PASSWORD not set (fail closed)
 */
export function checkAuth(authorizationHeader, env) {
  const expectedUser = env?.DIARY_USER;
  const expectedPassword = env?.DIARY_PASSWORD;
  if (!expectedUser || !expectedPassword) return 'misconfigured';
  const given = parseBasicAuth(authorizationHeader);
  if (!given) return 'unauthorized';
  // Compare both fields unconditionally (no short-circuit on username).
  const userOk = timingSafeEqualStr(given.user, expectedUser);
  const passwordOk = timingSafeEqualStr(given.password, expectedPassword);
  return userOk && passwordOk ? 'ok' : 'unauthorized';
}

export default function middleware(request) {
  const result = checkAuth(request.headers.get('authorization'), process.env);

  if (result === 'ok') return; // continue to the diary page / API route

  if (result === 'misconfigured') {
    return new Response(
      'Photo Diary is not configured yet (DIARY_USER / DIARY_PASSWORD missing).',
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return new Response('Authentication required', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Photo Diary", charset="UTF-8"',
      'Cache-Control': 'no-store',
    },
  });
}
