const express = require('express');
const saipemOgBase64 = require('./saipem-og-data');
const melodyOgBase64 = require('./melody-og-data');
const atlasOgBase64 = require('./atlas-og-data');
const swingpayOgBase64 = require('./swingpay-og-data');
const homeOgBase64 = require('./home-og-data');

const router = express.Router();

router.get('/', (req, res) => {
  res.render('index', {
    pageTitle: "Chuka Okoro — Business Operations & AI Automation, Berlin",
    canonicalPath: '/',
    pageDescription: "A friendly tour of Chuka Okoro's work: Atlas House, a WhatsApp AI assistant, booking platforms and operational automation. Berlin-based.",
    ogImage: '/img/redesign/home-og.jpg',
    ogImageAlt: 'Chuka Okoro at his desk with laptop and AI assistant'
  });
});

// Short paths for LinkedIn Featured etc. Serve the landing page directly
// at the path (200, no redirect — LinkedIn canonicalises redirects, query
// strings and #fragments back to the site root). The page script reads the
// path and scrolls to the matching work section; each path carries its own
// title/description/OG image so preview cards stay distinct.
const sectionPages = {
  'melody': {
    pageTitle: "Melody — WhatsApp AI Assistant | Chuka Okoro",
    pageDescription: "Meet Melody: a WhatsApp AI assistant for booking conversations, built to answer enquiries and guide guests through bookings.",
    ogImage: '/img/redesign/melody-og.jpg',
    ogImageAlt: 'Melody, a friendly WhatsApp AI assistant'
  },
  'saipem': {
    pageTitle: "Saipem Experience — Chuka Okoro",
    pageDescription: "Chuka Okoro at Saipem: Deputy Technical Manager (Oct 2022 — Dec 2024) and Technical Officer (Apr 2018 — Sep 2021). Fleet cost reporting, forecasting and delivery tracking for industrial projects in Nigeria.",
    ogImage: '/img/redesign/saipem-og.jpg',
    ogImageAlt: 'Chuka in safety helmet and goggles at a Saipem construction site'
  },
  'atlas-house': {
    pageTitle: "Atlas House — Chuka Okoro",
    pageDescription: "Atlas House: a direct-booking website and operations system for shortlet apartments, with automated guest confirmations, receipts and reminders.",
    ogImage: '/img/redesign/atlas-og.jpg',
    ogImageAlt: 'Atlas House apartment living room'
  },
  'swingpay': {
    pageTitle: "SwingPay — Chuka Okoro",
    pageDescription: "SwingPay is a fintech simulation by Chuka Okoro: wallet, transfers, referrals, admin dashboard and an audit trail for every movement of money.",
    ogImage: '/img/redesign/swingpay-og.jpg',
    ogImageAlt: 'SwingPay dashboard'
  }
};

for (const [section, meta] of Object.entries(sectionPages)) {
  router.get(`/${section}`, (req, res) => {
    res.render('index', { ...meta, canonicalPath: `/${section}` });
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

// Real JPEGs for social preview cards (LinkedIn Featured etc.).
const ogImages = {
  'saipem-og.jpg': saipemOgBase64,
  'melody-og.jpg': melodyOgBase64,
  'atlas-og.jpg': atlasOgBase64,
  'swingpay-og.jpg': swingpayOgBase64,
  'home-og.jpg': homeOgBase64
};
for (const [name, base64] of Object.entries(ogImages)) {
  const image = Buffer.from(base64, 'base64');
  router.get(`/img/redesign/${name}`, (req, res) => {
    res.set({
      'Content-Type': 'image/jpeg',
      'Content-Length': image.length,
      'Cache-Control': 'public, max-age=31536000, immutable'
    });
    res.send(image);
  });
}

module.exports = router;
