const express = require('express');
const crypto = require('crypto');

const router = express.Router();

// Simple per-instance rate limit: 5 submissions per IP per 15 minutes.
// (Serverless instances do not share this map; it is a basic brake, not a
// distributed limiter.)
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const hits = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 10000) hits.clear();
  return false;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validate(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!name || name.length > 100) return { error: 'Please enter your name.' };
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return { error: 'Please enter a valid email address.' };
  }
  if (!message || message.length > 5000) {
    return { error: 'Please enter a message (up to 5,000 characters).' };
  }
  return { value: { name, email, message } };
}

// Forwarding, in order:
// 1. DEMO_REQUEST_WEBHOOK_URL — POST the submission as JSON to that endpoint.
//    Optional bearer token via DEMO_REQUEST_WEBHOOK_TOKEN. Success only 2xx.
// 2. Otherwise FormSubmit AJAX relay forwards it as email to
//    DEMO_REQUEST_TO_EMAIL (server-side only; never sent to the browser).
//    The default inbox below is assembled from parts to avoid plain-text
//    scraping; set the env var in Vercel to change it without a code edit.
//    Success only when the relay confirms acceptance.
async function store(submission) {
  const webhook = process.env.DEMO_REQUEST_WEBHOOK_URL;
  if (webhook) {
    const headers = { 'content-type': 'application/json' };
    if (process.env.DEMO_REQUEST_WEBHOOK_TOKEN) {
      headers.authorization = `Bearer ${process.env.DEMO_REQUEST_WEBHOOK_TOKEN}`;
    }
    const res = await fetch(webhook, {
      method: 'POST',
      headers,
      body: JSON.stringify(submission),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`webhook responded ${res.status}`);
    return 'webhook';
  }
  const to =
    process.env.DEMO_REQUEST_TO_EMAIL ||
    ['chuka.okoro.careers', 'gmail.com'].join('@');
  const res = await fetch(
    `https://formsubmit.co/ajax/${encodeURIComponent(to)}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        name: submission.name,
        email: submission.email,
        message: submission.message,
        _replyto: submission.email,
        _subject: `Portfolio operation enquiry from ${submission.name}`,
        _template: 'table',
        _captcha: 'false',
      }),
      signal: AbortSignal.timeout(10000),
    }
  );
  const data = await res.json().catch(() => ({}));
  const accepted = data.success === true || data.success === 'true';
  if (!res.ok || !accepted) {
    throw new Error(
      `relay responded ${res.status}: ${data.message || 'not accepted'}`
    );
  }
  return 'email-relay';
}

router.post(
  '/',
  express.json({ limit: '16kb' }),
  express.urlencoded({ extended: false, limit: '16kb' }),
  async (req, res) => {
    const body = req.body || {};
    // Honeypot: real visitors never see or fill this field. Accept quietly
    // so bots learn nothing, but store nothing.
    if (typeof body.website === 'string' && body.website.trim()) {
      return res.status(200).json({ ok: true });
    }
    if (rateLimited(req.ip || 'unknown')) {
      return res
        .status(429)
        .json({ ok: false, error: 'Too many messages. Please try again later.' });
    }
    const { value, error } = validate(body);
    if (error) return res.status(400).json({ ok: false, error });

    const submission = {
      id: crypto.randomUUID(),
      receivedAt: new Date().toISOString(),
      ...value,
    };
    try {
      await store(submission);
    } catch (err) {
      console.error('demo-request forward failed:', err.message);
      return res.status(503).json({
        ok: false,
        error:
          'Your message could not be sent just now. Please try again in a little while.',
      });
    }
    return res.status(201).json({ ok: true });
  }
);

module.exports = router;
