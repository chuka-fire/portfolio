const express = require('express');

const router = express.Router();

router.get('/', (req, res) => {
  res.render('index', {
    pageTitle: "Chuka's Portfolio"
  });
});

router.get('/projects/swingpay', (req, res) => {
  res.render('swingpay', {
    pageTitle: "Chuka's SwingPay"
  });
});

module.exports = router;
