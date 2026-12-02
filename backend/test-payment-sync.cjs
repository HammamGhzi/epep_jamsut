/**
 * Uji sinkronisasi payment saat webhook tidak sampai.
 *
 * Kasus nyata: invoice sudah "Berhasil" di Dongtube tapi baris DB masih PENDING
 * karena Render redeploy tepat saat callback dikirim. Tanpa sinkronisasi,
 * pembeli yang sudah bayar disuruh bayar lagi.
 */
const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const ROOT = __dirname;
process.env.JWT_SECRET = 'kunci-uji-payment';
process.env.DONGTUBE_API_KEY = 'kunci-palsu';

const ipHash = crypto
  .createHash('sha256')
  .update('1.2.3.4' + process.env.JWT_SECRET)
  .digest('hex')
  .substring(0, 16);

let jumlahKiriman = 1;
let payments = [];
let panggilanFetch = 0;
let balasanFetch = { status: 'paid' };

const prismaPalsu = {
  menfes: { count: async () => jumlahKiriman },
  payment: {
    findMany: async ({ where }) =>
      payments.filter((p) => p.ipHash === where.ipHash && p.status === where.status),
    findFirst: async ({ where }) => {
      if (where.sessionId) {
        return payments.find((p) => p.sessionId === where.sessionId && p.usedAt === null) || null;
      }
      return payments.find(
        (p) => p.ipHash === where.ipHash && p.status === 'SUCCESS' && p.usedAt === null
      ) || null;
    },
    findUnique: async ({ where }) =>
      payments.find((p) => p.invoiceNumber === where.invoiceNumber) || null,
    update: async ({ where, data }) => {
      const baris = payments.find((p) => p.id === where.id);
      Object.assign(baris, data);
      return baris;
    },
  },
};

const asliLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === '../lib/prisma' || req === './lib/prisma') return prismaPalsu;
  return asliLoad.call(this, req, parent, isMain);
};

global.fetch = async () => {
  panggilanFetch += 1;
  if (balasanFetch instanceof Error) throw balasanFetch;
  return { json: async () => balasanFetch };
};

const { cekStatusBayar, statusPayment } = require(
  path.join(ROOT, 'src/controllers/paymentController')
);

const hasil = [];
function check(nama, pass) {
  hasil.push({ nama, pass });
  console.log(`${pass ? 'OK   ' : 'GAGAL'}  ${nama}`);
}
const res = () => ({
  status(c) { this.kode = c; return this; },
  json(b) { this.body = b; return this; },
});

(async () => {
  // 1. Invoice lunas tapi webhook hilang: /check harus menyelamatkannya.
  payments = [
    { id: 'p1', invoiceNumber: 'INV-lunas', ipHash, status: 'PENDING', usedAt: null, paidAt: null },
  ];
  balasanFetch = { status: 'paid' };
  panggilanFetch = 0;
  let r = res();
  await cekStatusBayar({ ip: '1.2.3.4' }, r);
  check('payment PENDING yang sudah lunas dibaca sebagai sudah bayar',
    r.body?.sudahBayar === true);
  check('status payment diperbarui jadi SUCCESS', payments[0].status === 'SUCCESS');
  check('paidAt terisi saat sinkron', payments[0].paidAt instanceof Date);

  // 2. Dongtube tidak bisa dihubungi: jangan crash, jangan menebak.
  payments = [
    { id: 'p2', invoiceNumber: 'INV-gagal', ipHash, status: 'PENDING', usedAt: null, paidAt: null },
  ];
  balasanFetch = new Error('timeout');
  r = res();
  await statusPayment({ params: { invoiceNumber: 'INV-gagal' }, ip: '1.2.3.4' }, r);
  check('error Dongtube tidak mengubah status', r.body?.status === 'PENDING');
  check('error Dongtube tidak menggagalkan response', r.kode === undefined);

  // 3. SUCCESS tidak perlu ditanya ulang ke Dongtube.
  payments = [
    { id: 'p3', invoiceNumber: 'INV-sukses', ipHash, status: 'SUCCESS', usedAt: null, paidAt: new Date() },
  ];
  panggilanFetch = 0;
  r = res();
  await statusPayment({ params: { invoiceNumber: 'INV-sukses' }, ip: '1.2.3.4' }, r);
  check('payment SUCCESS tidak memanggil Dongtube', panggilanFetch === 0);
  check('payment SUCCESS dikembalikan apa adanya', r.body?.status === 'SUCCESS');

  // 4. Browser pindah IP (WiFi → seluler): sessionId tetap boleh membaca status.
  payments = [
    { id: 'p4', invoiceNumber: 'INV-sesi', ipHash: 'ip-lain', sessionId: 'sesi-ok', status: 'SUCCESS', usedAt: null, paidAt: new Date() },
  ];
  r = res();
  await statusPayment(
    { params: { invoiceNumber: 'INV-sesi' }, query: { sessionId: 'sesi-ok' }, ip: '1.2.3.4' },
    r
  );
  check('sessionId yang cocok boleh baca status walau IP berbeda', r.body?.status === 'SUCCESS');

  r = res();
  await statusPayment(
    { params: { invoiceNumber: 'INV-sesi' }, query: { sessionId: 'sesi-palsu' }, ip: '1.2.3.4' },
    r
  );
  check('sessionId yang salah tetap 404', r.kode === 404);

  // 5. /check dengan sessionId: invoice lunas tetap terbaca walau IP berubah,
  // jadi user tidak disuruh membuat/membayar invoice kedua.
  payments = [
    { id: 'p5', invoiceNumber: 'INV-lain-ip', ipHash: 'ip-lain', sessionId: 'sesi-ok', status: 'SUCCESS', usedAt: null, paidAt: new Date() },
  ];
  r = res();
  await cekStatusBayar({ ip: '1.2.3.4', query: { sessionId: 'sesi-ok' } }, r);
  check('/check mengakui sudah bayar lewat sessionId walau IP berbeda', r.body?.sudahBayar === true);

  const gagal = hasil.filter((h) => !h.pass).length;
  console.log(`\n${hasil.length - gagal}/${hasil.length} lulus`);
  process.exit(gagal ? 1 : 0);
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
