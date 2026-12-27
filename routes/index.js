const express = require('express');
const saipemOgBase64 = require('./saipem-og-data');

const router = express.Router();

router.get('/', (req, res) => {
  res.render('index', {
    pageTitle: "Chuka Okoro — Business Operations & AI Automation, Berlin",
    canonicalPath: '/',
    pageDescription: "A friendly tour of Chuka Okoro's work: Atlas House, a WhatsApp AI assistant, booking platforms and operational automation. Berlin-based."
  });
});

// Short paths for LinkedIn Featured etc.: land on the homepage section.
for (const section of ['melody', 'saipem', 'atlas-house', 'swingpay']) {
  router.get(`/${section}`, (req, res) => {
    res.redirect(302, `/?section=${section}`);
  });
}

router.get('/projects/swingpay', (req, res) => {
  res.render('swingpay', {
    pageTitle: "SwingPay — Chuka Okoro",
    canonicalPath: '/projects/swingpay',
    pageDescription: "SwingPay is a fintech simulation by Chuka Okoro: wallet, transfers, referrals, admin dashboard and an audit trail for every movement of money."
  });
});

router.get('/experience/saipem', (req, res) => {
  res.render('saipem', {
    pageTitle: "Saipem Experience — Chuka Okoro",
    canonicalPath: '/experience/saipem',
    pageDescription: "Chuka Okoro at Saipem: Deputy Technical Manager (Oct 2022 — Dec 2024) and Technical Officer (Apr 2018 — Sep 2021). Fleet cost reporting, forecasting and delivery tracking for industrial projects in Nigeria.",
    ogImage: '/img/redesign/saipem-og.jpg',
    ogImageAlt: 'Chuka in safety helmet and goggles at a Saipem construction site'
  });
});

// Real JPEG for social preview cards (LinkedIn Featured etc.).
const saipemOgImage = Buffer.from(saipemOgBase64, 'base64');
router.get('/img/redesign/saipem-og.jpg', (req, res) => {
  res.set({
    'Content-Type': 'image/jpeg',
    'Content-Length': saipemOgImage.length,
    'Cache-Control': 'public, max-age=31536000, immutable'
  });
  res.send(saipemOgImage);
});

module.exports = router;
