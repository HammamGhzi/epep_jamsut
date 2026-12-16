const crypto = require('crypto');
const prisma = require('../lib/prisma');
const {
  hashIp,
  batas24JamLalu,
  bacaIdentitasKuota,
  terbitkanDeviceToken,
  hitungKirimanHariIni,
} = require('../lib/quotaDevice');

const DONGTUBE_BASE_URL = 'https://dongtube.mom';
const HARGA_MENFES = 1000; // Rp 1.000
const GRATIS_PER_HARI = 1; // Kiriman pertama gratis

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

    const awal = batas24JamLalu();
    const identitas = bacaIdentitasKuota(req);
    const { ipHash, fpHash } = identitas;
    const { deviceToken, deviceHash } = terbitkanDeviceToken(req, res, identitas);
    if (!ipHash && !deviceHash) return res.json({ perluBayar: false, sudahBayar: false, deviceToken });

    // Webhook bisa hilang — sinkronkan dulu invoice PENDING milik IP ini supaya
    // pembayaran yang sudah lunas tidak terbaca sebagai "belum bayar".
    if (ipHash) {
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
    }

    const jumlahKiriman = await hitungKirimanHariIni(prisma, {
      awal,
      ipHash,
      deviceHash,
      fpHash,
    });

    if (jumlahKiriman < GRATIS_PER_HARI) {
      return res.json({
        perluBayar: false,
        sudahBayar: false,
        sisaGratis: GRATIS_PER_HARI - jumlahKiriman,
        deviceToken,
      });
    }

    // Kuota gratis sudah habis. Token sesi didahulukan supaya invoice yang
    // sudah dibayar tetap terbaca walau IP publik berubah antara bayar dan kirim.
    const sessionId = typeof req.query?.sessionId === 'string' ? req.query.sessionId : '';
    if (sessionId) {
      const paymentSesi = await prisma.payment.findFirst({ where: { sessionId } });
      if (paymentSesi) {
        const status = await sinkronPayment(paymentSesi);
        // sinkronPayment hanya menulis DB; paidAt lokal bisa masih null.
        const pm = status === 'SUCCESS' && !paymentSesi.paidAt
          ? await prisma.payment.findUnique({ where: { id: paymentSesi.id } })
          : paymentSesi;
        if (status === 'SUCCESS' && pm.paidAt && pm.paidAt >= awal && pm.usedAt === null) {
          return res.json({ perluBayar: false, sudahBayar: true, paymentId: pm.id, sessionId });
        }
        if (status === 'PENDING' && pm.expiredAt > new Date()) {
          return res.json({
            perluBayar: true,
            sudahBayar: false,
            invoiceId: pm.invoiceNumber,
            qrisImage: pm.checkoutUrl,
            expiredAt: pm.expiredAt,
            sessionId,
          });
        }
      }
    }

    // Cek payment SUCCESS hari ini yang belum dipakai
    const paymentSukses = await prisma.payment.findFirst({
      where: { ipHash, status: 'SUCCESS', paidAt: { gte: awal }, usedAt: null },
      orderBy: { paidAt: 'desc' },
    });

    if (paymentSukses) {
      return res.json({
        perluBayar: false,
        sudahBayar: true,
        paymentId: paymentSukses.id,
        sessionId: paymentSukses.sessionId,
      });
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
        sessionId: paymentPending.sessionId,
      });
    }

    return res.json({ perluBayar: true, sudahBayar: false, deviceToken });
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
    const sessionId = crypto.randomBytes(24).toString('hex');
    await prisma.payment.create({
      data: {
        invoiceNumber: data.invoice_id,
        sessionId,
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
      sessionId,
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
    const rawBody = Buffer.isBuffer(req.rawBody) ? req.rawBody : null;

    // Verifikasi signature: kalau API key aktif, signature WAJIB ada dan benar.
    if (apiKey) {
      if (!rawBody) {
        console.warn('[Payment] Raw body webhook tidak tersedia, webhook ditolak');
        return res.sendStatus(401);
      }
      const expected = 'sha256=' + crypto
        .createHmac('sha256', apiKey)
        .update(rawBody)
        .digest('hex');
      const received = String(req.headers['x-signature'] || '');
      const a = Buffer.from(expected);
      const b = Buffer.from(received);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        console.warn('[Payment] Signature tidak valid/kosong, abaikan webhook');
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
    const sessionId = typeof req.query?.sessionId === 'string' ? req.query.sessionId : '';

    const payment = await prisma.payment.findUnique({ where: { invoiceNumber } });
    // Pemilik invoice: IP yang membuatnya, atau browser yang memegang
    // sessionId (IP bisa berubah setelah halaman dibuka, mis. WiFi → seluler).
    const pemilik = payment && (payment.ipHash === ipHash || (sessionId && payment.sessionId === sessionId));
    if (!pemilik) {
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
 * Tandai invoice dipakai tepat satu kali. `updateMany` + syarat usedAt null
 * membuat dua submit bersamaan tidak bisa memakai invoice yang sama.
 * Return invoiceNumber, atau null kalau invoice sudah keburu dipakai.
 */
async function klaimPayment(payment) {
  const hasil = await prisma.payment.updateMany({
    where: { id: payment.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  return hasil.count === 1 ? payment.invoiceNumber : null;
}

async function lepasKlaimPayment(invoiceNumber) {
  if (!invoiceNumber) return;
  await prisma.payment.updateMany({
    where: { invoiceNumber, usedAt: { not: null } },
    data: { usedAt: null },
  });
}

module.exports = { cekStatusBayar, buatPayment, notifikasiPayment, statusPayment, klaimPayment, lepasKlaimPayment };
