const express = require('express');

const router = express.Router();

router.get('/', (req, res) => {
  res.render('index', {
    pageTitle: "Chuka Okoro — Business Operations & AI Automation, Berlin",
    canonicalPath: '/',
    pageDescription: "A friendly tour of Chuka Okoro's work: Atlas House, a WhatsApp AI assistant, booking platforms and operational automation. Berlin-based."
  });
});

router.get('/projects/swingpay', (req, res) => {
  res.render('swingpay', {
    pageTitle: "SwingPay — Chuka Okoro",
    canonicalPath: '/projects/swingpay',
    pageDescription: "SwingPay is a fintech simulation by Chuka Okoro: wallet, transfers, referrals, admin dashboard and an audit trail for every movement of money."
  });
});

module.exports = router;
