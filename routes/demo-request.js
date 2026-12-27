const express = require('express');
const fs = require('fs');
const path = require('path');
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

// Durable delivery, in order:
// 1. DEMO_REQUEST_WEBHOOK_URL — POST the submission as JSON to that endpoint
//    (e.g. a form-backend / automation webhook). Optional bearer token via
//    DEMO_REQUEST_WEBHOOK_TOKEN. Success only on a 2xx response.
// 2. Otherwise append one JSON line to DEMO_REQUEST_STORE_PATH, or
//    data/demo-requests.jsonl next to the app (gitignored, never served:
//    it lives outside public/). On hosts with a read-only filesystem
//    (e.g. Vercel serverless without a webhook configured) the write fails
//    and the visitor gets an honest error instead of a fake success.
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
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`webhook responded ${res.status}`);
    return 'webhook';
  }
  const file =
    process.env.DEMO_REQUEST_STORE_PATH ||
    path.join(__dirname, '..', 'data', 'demo-requests.jsonl');
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.appendFile(file, JSON.stringify(submission) + '\n', {
    mode: 0o600,
  });
  return 'file';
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
      console.error('demo-request store failed:', err.message);
      return res.status(503).json({
        ok: false,
        error:
          'Your message could not be saved just now. Please try again in a little while.',
      });
    }
    return res.status(201).json({ ok: true });
  }
);

module.exports = router;
