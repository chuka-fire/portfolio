const express = require('express');

const router = express.Router();

router.get('/', (req, res) => {
  res.render('index', {
    pageTitle: "Chuka Okoro — Business Operations & AI Automation, Berlin"
  });
});

router.get('/projects/swingpay', (req, res) => {
  res.render('swingpay', {
    pageTitle: "SwingPay — Chuka Okoro"
  });
});

module.exports = router;
