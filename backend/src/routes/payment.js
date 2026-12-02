const express = require('express');
const { cekStatusBayar, buatPayment, notifikasiPayment, statusPayment } = require('../controllers/paymentController');

const router = express.Router();

router.get('/check', cekStatusBayar);
router.post('/create', buatPayment);
router.post('/notification', notifikasiPayment);
router.get('/status/:invoiceNumber', statusPayment);

module.exports = router;
