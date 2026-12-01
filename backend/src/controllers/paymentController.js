const crypto = require('crypto');
const prisma = require('../lib/prisma');

const DONGTUBE_BASE_URL = 'https://dongtube.us.ci';
const HARGA_MENFES = 1000; // Rp 1.000
const GRATIS_PER_HARI = 1; // Kiriman pertama gratis

function hashIp(ip) {
  if (!ip) return null;
  return crypto.createHash('sha256').update(ip + process.env.JWT_SECRET).digest('hex').substring(0, 16);
}

function awalHariIniWib() {
  const now = new Date();
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
  const nowWib = now.getTime() + WIB_OFFSET_MS;
  return new Date(nowWib - (nowWib % (24 * 60 * 60 * 1000)) - WIB_OFFSET_MS);
}

/**
 * Tanya status invoice ke Dongtube. null kalau tidak bisa dipastikan
 * (jaringan/API error) supaya pemanggil tidak menebak status.
 */
async function cekDongtube(invoiceNumber) {
  const apiKey = process.env.DONGTUBE_API_KEY;
  if (!apiKey) return null;
  try {
    const r = await fetch(
      `${DONGTUBE_BASE_URL}/api/v1/invoice/status?invoice_id=${invoiceNumber}`,
      { headers: { 'X-API-Key': apiKey }, signal: AbortSignal.timeout(5000) }
    );
    const d = await r.json();
    if (d.status === 'paid') return { status: 'SUCCESS', paidAt: new Date() };
    if (d.status === 'expired') return { status: 'EXPIRED' };
    return null;
  } catch (err) {
    console.error(`[Payment] Gagal cek status ${invoiceNumber}:`, err.message);
    return null;
  }
}

/**
 * Webhook bisa hilang (redeploy/restart tepat saat pembayaran lunas). Setiap
 * kali payment PENDING dicek ulang, sinkronkan dari Dongtube supaya pembeli
 * yang sudah bayar tidak disuruh bayar lagi.
 */
async function sinkronPayment(payment) {
  if (payment.status !== 'PENDING') return payment.status;
  const baru = await cekDongtube(payment.invoiceNumber);
  if (!baru) return payment.status;
  await prisma.payment.update({ where: { id: payment.id }, data: baru });
  console.log(`[Payment] ${payment.invoiceNumber} → ${baru.status} (sinkron)`);
  return baru.status;
}

/**
 * GET /api/payment/check
 * Cek apakah IP perlu bayar untuk kiriman berikutnya
 */
async function cekStatusBayar(req, res) {
  try {
    // Feature flag
    if (process.env.PAYMENT_ENABLED === 'false') {
      return res.json({ perluBayar: false, sudahBayar: false });
    }

    const ipHash = hashIp(req.ip);
    if (!ipHash) return res.json({ perluBayar: false, sudahBayar: false });

    const awal = awalHariIniWib();

    // Webhook bisa hilang — sinkronkan dulu invoice PENDING milik IP ini supaya
    // pembayaran yang sudah lunas tidak terbaca sebagai "belum bayar".
    const pending = await prisma.payment.findMany({
      where: {
        ipHash,
        status: 'PENDING',
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    for (const pm of pending) await sinkronPayment(pm);

    const jumlahKiriman = await prisma.menfes.count({
      where: { ipHash, createdAt: { gte: awal } },
    });

    if (jumlahKiriman < GRATIS_PER_HARI) {
      return res.json({ perluBayar: false, sudahBayar: false, sisaGratis: GRATIS_PER_HARI - jumlahKiriman });
    }

    // Cek payment SUCCESS hari ini yang belum dipakai
    const paymentSukses = await prisma.payment.findFirst({
      where: { ipHash, status: 'SUCCESS', paidAt: { gte: awal }, usedAt: null },
      orderBy: { paidAt: 'desc' },
    });

    if (paymentSukses) {
      return res.json({ perluBayar: false, sudahBayar: true, paymentId: paymentSukses.id });
    }

    // Cek payment PENDING yang masih aktif
    const paymentPending = await prisma.payment.findFirst({
      where: { ipHash, status: 'PENDING', expiredAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });

    if (paymentPending) {
      return res.json({
        perluBayar: true,
        sudahBayar: false,
        invoiceId: paymentPending.invoiceNumber,
        qrisImage: paymentPending.checkoutUrl,
        expiredAt: paymentPending.expiredAt,
      });
    }

    return res.json({ perluBayar: true, sudahBayar: false });
  } catch (err) {
    console.error('Cek status bayar error:', err);
    res.status(500).json({ error: 'Gagal cek status pembayaran.' });
  }
}

/**
 * POST /api/payment/create
 * Buat invoice QRIS via Dongtube
 */
async function buatPayment(req, res) {
  try {
    if (process.env.PAYMENT_ENABLED === 'false') {
      return res.status(503).json({ error: 'Fitur pembayaran belum aktif.' });
    }

    const ipHash = hashIp(req.ip);
    if (!ipHash) return res.status(400).json({ error: 'IP tidak terdeteksi.' });

    const apiKey = process.env.DONGTUBE_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'Konfigurasi payment belum lengkap.' });

    // Buat invoice QRIS di Dongtube
    const response = await fetch(
      `${DONGTUBE_BASE_URL}/api/v1/invoice?amount=${HARGA_MENFES}`,
      {
        headers: { 'X-API-Key': apiKey },
        signal: AbortSignal.timeout(10000),
      }
    );

    const data = await response.json();

    if (!response.ok || !data.success || !data.invoice_id) {
      console.error('Dongtube error:', data);
      return res.status(502).json({ error: 'Gagal membuat invoice pembayaran.' });
    }

    // qris_image adalah path relatif, gabungkan dengan base URL
    const qrisImage = `${DONGTUBE_BASE_URL}${data.qris_image}`;
    const expiredAt = new Date(data.expired_at);

    // Simpan ke database
    await prisma.payment.create({
      data: {
        invoiceNumber: data.invoice_id,
        ipHash,
        amount: HARGA_MENFES,
        status: 'PENDING',
        checkoutUrl: qrisImage, // simpan URL gambar QRIS di field ini
        expiredAt,
      },
    });

    res.json({
      invoiceId: data.invoice_id,
      qrisImage,
      amount: data.amount,
      expiredAt: data.expired_at,
    });
  } catch (err) {
    console.error('Buat payment error:', err);
    res.status(500).json({ error: 'Gagal membuat pembayaran.' });
  }
}

/**
 * POST /api/payment/notification
 * Webhook dari Dongtube setelah pembayaran lunas
 */
async function notifikasiPayment(req, res) {
  try {
    const apiKey = process.env.DONGTUBE_API_KEY;
    const rawBody = req.rawBody || JSON.stringify(req.body);

    // Verifikasi signature
    if (apiKey) {
      const expected = 'sha256=' + crypto
        .createHmac('sha256', apiKey)
        .update(rawBody)
        .digest('hex');
      const received = req.headers['x-signature'];
      if (received && expected !== received) {
        console.warn('[Payment] Signature tidak valid, abaikan webhook');
        return res.sendStatus(401);
      }
    }

    const { invoice_id, status } = req.body || {};
    if (!invoice_id) return res.status(400).json({ error: 'Invoice ID tidak ada.' });

    const payment = await prisma.payment.findUnique({ where: { invoiceNumber: invoice_id } });
    if (!payment) return res.status(404).json({ error: 'Payment tidak ditemukan.' });

    let newStatus = payment.status;
    let paidAt = payment.paidAt;

    if (status === 'paid') {
      newStatus = 'SUCCESS';
      paidAt = new Date();
    } else if (status === 'expired') {
      newStatus = 'EXPIRED';
    }

    await prisma.payment.update({
      where: { invoiceNumber: invoice_id },
      data: { status: newStatus, paidAt },
    });

    console.log(`[Payment] ${invoice_id} → ${newStatus}`);
    res.sendStatus(200);
  } catch (err) {
    console.error('Notifikasi payment error:', err);
    res.status(500).json({ error: 'Gagal proses notifikasi.' });
  }
}

/**
 * GET /api/payment/status/:invoiceId
 * Poll status payment dari frontend
 */
async function statusPayment(req, res) {
  try {
    const { invoiceNumber } = req.params;
    const ipHash = hashIp(req.ip);

    const payment = await prisma.payment.findUnique({ where: { invoiceNumber } });
    if (!payment || payment.ipHash !== ipHash) {
      return res.status(404).json({ error: 'Payment tidak ditemukan.' });
    }

    // Kalau masih PENDING, cek langsung ke Dongtube
    const status = await sinkronPayment(payment);
    res.json({ status, invoiceNumber });
  } catch (err) {
    console.error('Status payment error:', err);
    res.status(500).json({ error: 'Gagal cek status payment.' });
  }
}

/**
 * POST /api/payment/use
 * Tandai payment sudah dipakai setelah menfes berhasil dikirim
 */
async function gunakanPayment(req, res) {
  try {
    const ipHash = hashIp(req.ip);
    if (!ipHash) return res.status(400).json({ error: 'IP tidak terdeteksi.' });

    const awal = awalHariIniWib();

    // Cari payment SUCCESS yang belum dipakai
    const payment = await prisma.payment.findFirst({
      where: { ipHash, status: 'SUCCESS', paidAt: { gte: awal }, usedAt: null },
      orderBy: { paidAt: 'desc' },
    });

    if (!payment) return res.status(404).json({ error: 'Tidak ada payment yang bisa digunakan.' });

    await prisma.payment.update({
      where: { id: payment.id },
      data: { usedAt: new Date() },
    });

    res.json({ success: true });
  } catch (err) {
    console.error('Gunakan payment error:', err);
    res.status(500).json({ error: 'Gagal menandai payment.' });
  }
}

module.exports = { cekStatusBayar, buatPayment, notifikasiPayment, statusPayment, gunakanPayment };
