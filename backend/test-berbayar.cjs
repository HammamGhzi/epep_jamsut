/**
 * Uji label Gratis/Berbayar di dashboard admin.
 *
 * Flag HARUS berasal dari payment yang benar-benar dikonsumsi saat submit,
 * bukan dari urutan baris di halaman admin (yang bisa berubah karena filter
 * atau paging). Test ini menukar prisma & service, tidak menyentuh DB.
 */
const path = require('path');
const Module = require('module');

const ROOT = __dirname;
process.env.JWT_SECRET = 'kunci-uji-berbayar';
process.env.PAYMENT_ENABLED = 'true';

let jumlahHariIni = 0;
let paymentTersedia = null;
let barisDibuat = null;
let barisAdmin = [];
const paymentDipakai = [];

const prismaPalsu = {
  menfes: {
    count: async () => jumlahHariIni,
    findMany: async () => barisAdmin,
    create: async ({ data }) => {
      barisDibuat = data;
      return { id: 'uji', ...data };
    },
  },
  payment: {
    findFirst: async () => paymentTersedia,
    update: async ({ data }) => paymentDipakai.push(data),
    findMany: async () => [],
  },
};

const asliLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === '../lib/prisma' || req === './lib/prisma') return prismaPalsu;
  if (req === '../services/telegramBot') return { notifyNewMenfes: async () => {} };
  if (req === '../services/waBot') return { notifyNewMenfesWa: async () => {} };
  if (req === '../lib/cloudinary') {
    return {
      unggahFoto: async () => ({ url: '' }),
      unggahVideo: async () => ({ url: '' }),
      hapusFoto: async () => {},
      hapusVideo: async () => {},
    };
  }
  if (req === './siteController' || req === '../controllers/siteController') {
    return { statusBuka: async () => true, JAM_BUKA: [] };
  }
  return asliLoad.call(this, req, parent, isMain);
};

const { submitMenfes } = require(path.join(ROOT, 'src/controllers/menfesController'));
const { getAllMenfes } = require(path.join(ROOT, 'src/controllers/adminController'));

const hasil = [];
function check(nama, pass) {
  hasil.push({ nama, pass });
  console.log(`${pass ? 'OK   ' : 'GAGAL'}  ${nama}`);
}
const res = () => ({ status(c) { this.kode = c; return this; }, json(b) { this.body = b; return this; } });

(async () => {
  // 1. Kiriman pertama dalam hari itu = gratis.
  jumlahHariIni = 0;
  paymentTersedia = null;
  barisDibuat = null;
  await submitMenfes({ body: { message: 'menfes uji gratis' }, ip: '1.2.3.4' }, res());
  check('kiriman pertama ditandai gratis', barisDibuat?.berbayar === false);

  // 2. Kiriman ke-2 memakai invoice SUCCESS = berbayar.
  jumlahHariIni = 1;
  paymentTersedia = { id: 'p-uji', status: 'SUCCESS' };
  paymentDipakai.length = 0;
  barisDibuat = null;
  await submitMenfes({ body: { message: 'menfes uji bayar' }, ip: '1.2.3.4' }, res());
  check('kiriman yang memakai payment ditandai berbayar', barisDibuat?.berbayar === true);
  check('payment benar-benar ditandai terpakai', paymentDipakai.length === 1);

  // 3. Admin membaca flag dari DB, bukan menyimpulkan dari urutan halaman.
  barisAdmin = [
    { id: 'a', berbayar: true },
    { id: 'b', berbayar: false },
  ];
  const r = res();
  await getAllMenfes({ query: { page: '1', limit: '2' } }, r);
  check('admin mengembalikan flag berbayar apa adanya',
    r.body?.data?.[0]?.berbayar === true && r.body?.data?.[1]?.berbayar === false);

  const gagal = hasil.filter((h) => !h.pass).length;
  console.log(`\n${hasil.length - gagal}/${hasil.length} lulus`);
  process.exit(gagal ? 1 : 0);
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
