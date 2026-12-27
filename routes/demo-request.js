const express = require('express');
const crypto = require('crypto');
const net = require('net');
const tls = require('tls');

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
  const name =
    typeof body.name === 'string'
      ? body.name.replace(/[\r\n]+/g, ' ').trim()
      : '';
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

// Forwarding: the server sends the submission itself over authenticated
// SMTP (Purelymail) to DEMO_REQUEST_TO_EMAIL. No third-party form relay
// sees the visitor's details or the destination inbox.
//
// Required Vercel environment variables (server-side only, never in repo
// or client code):
//   SMTP_HOST  e.g. smtp.purelymail.com
//   SMTP_PORT  465 (implicit TLS, default) or 587 (STARTTLS)
//   SMTP_USER  full mailbox address, e.g. hello@chukaokoro.com
//   SMTP_PASS  mailbox / app password (secret)
//   DEMO_REQUEST_TO_EMAIL  destination inbox
//   DEMO_REQUEST_FROM_EMAIL  optional; defaults to SMTP_USER
// If any required variable is missing the endpoint returns an honest 503
// rather than pretending the message was sent.

function smtpConfig() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const to = process.env.DEMO_REQUEST_TO_EMAIL;
  const from = process.env.DEMO_REQUEST_FROM_EMAIL || user;
  const port = Number(process.env.SMTP_PORT || 465);
  if (!host || !user || !pass || !to || !from) return null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port, user, pass, to, from };
}

function headerSafe(value) {
  return String(value).replace(/[\r\n]+/g, ' ').trim();
}

function buildMessage(cfg, submission) {
  const subject = headerSafe(
    `Portfolio operation enquiry from ${submission.name}`
  );
  const lines = [
    `From: ${headerSafe(cfg.from)}`,
    `To: ${headerSafe(cfg.to)}`,
    `Reply-To: ${headerSafe(submission.email)}`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${submission.id}@chukaokoro.com>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    `Name: ${headerSafe(submission.name)}`,
    `Email: ${headerSafe(submission.email)}`,
    '',
    submission.message,
    '',
    `Received: ${submission.receivedAt}`,
  ];
  // Dot-stuff lines beginning with '.' per RFC 5321 section 4.5.2.
  return (
    lines
      .join('\r\n')
      .replace(/\r\n|\r|\n/g, '\r\n')
      .split('\r\n')
      .map((line) => (line.startsWith('.') ? `.${line}` : line))
      .join('\r\n') + '\r\n.\r\n'
  );
}

// Minimal SMTP client over Node's built-in net/tls: no extra dependency.
// Supports implicit TLS (465) and STARTTLS (587), AUTH LOGIN.
function sendSmtp(cfg, submission) {
  return new Promise((resolve, reject) => {
    const implicitTls = cfg.port === 465;
    let socket = implicitTls
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
      : net.connect({ host: cfg.host, port: cfg.port });
    let buffer = '';
    let step = 0;
    let settled = false;

    const timer = setTimeout(() => fail(new Error('SMTP timeout')), 15000);

    function fail(err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch (_) {
        /* ignore */
      }
      reject(err);
    }

    function done() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.end();
      } catch (_) {
        /* ignore */
      }
      resolve('smtp');
    }

    function send(line) {
      socket.write(`${line}\r\n`);
    }

    // Each step waits for the expected reply code, then sends the next line.
    const steps = [
      { expect: 220, send: () => send('EHLO chukaokoro.com') },
      {
        expect: 250,
        send: () => {
          if (implicitTls) return send('AUTH LOGIN');
          send('STARTTLS');
        },
      },
    ];
    if (!implicitTls) {
      steps.push(
        {
          expect: 220,
          send: () => {
            socket.removeAllListeners('data');
            socket = tls.connect(
              { socket, servername: cfg.host },
              () => {
                socket.on('data', onData);
                send('EHLO chukaokoro.com');
              }
            );
            socket.on('error', fail);
          },
        },
        { expect: 250, send: () => send('AUTH LOGIN') }
      );
    }
    steps.push(
      {
        expect: 334,
        send: () => send(Buffer.from(cfg.user).toString('base64')),
      },
      {
        expect: 334,
        send: () => send(Buffer.from(cfg.pass).toString('base64')),
      },
      { expect: 235, send: () => send(`MAIL FROM:<${cfg.from}>`) },
      { expect: 250, send: () => send(`RCPT TO:<${cfg.to}>`) },
      { expect: 250, send: () => send('DATA') },
      {
        expect: 354,
        send: () => socket.write(buildMessage(cfg, submission)),
      },
      { expect: 250, send: () => send('QUIT') },
      { expect: 221, send: () => done() }
    );

    function onData(chunk) {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        // Multiline replies use "250-..." until a final "250 ..." line.
        if (/^\d{3}-/.test(line)) continue;
        const code = Number(line.slice(0, 3));
        const current = steps[step];
        if (!current) return done();
        if (code !== current.expect) {
          return fail(
            new Error(`SMTP expected ${current.expect}, got: ${line}`)
          );
        }
        step += 1;
        try {
          current.send();
        } catch (err) {
          return fail(err);
        }
        if (settled) return;
      }
    }

    socket.on('data', onData);
    socket.on('error', fail);
    socket.on('close', () => {
      if (!settled) fail(new Error('SMTP connection closed early'));
    });
  });
}

async function forward(submission) {
  const cfg = smtpConfig();
  if (!cfg) throw new Error('SMTP environment not configured');
  return sendSmtp(cfg, submission);
}

router.post(
  '/',
  express.json({ limit: '16kb' }),
  express.urlencoded({ extended: false, limit: '16kb' }),
  async (req, res) => {
    const body = req.body || {};
    // Honeypot: real visitors never see or fill this field. Accept quietly
    // so bots learn nothing, but send nothing.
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
      await forward(submission);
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
// Exported for tests only.
module.exports._test = { validate, smtpConfig, buildMessage, sendSmtp };
