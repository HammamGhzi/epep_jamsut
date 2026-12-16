/**
 * Uji kuota hybrid (signed deviceToken + kombinasi ipHash & fpHash).
 */
const path = require('path');
const Module = require('module');

const ROOT = __dirname;
process.env.JWT_SECRET = 'kunci-uji-device-quota';
process.env.PAYMENT_ENABLED = 'true';

const barisMenfes = [];

const prismaPalsu = {
  menfes: {
    count: async ({ where }) => {
      const awal = where?.createdAt?.gte || new Date(0);
      const orList = where?.OR || [];
      return barisMenfes.filter((row) => {
        if (where?.berbayar !== undefined && row.berbayar !== where.berbayar) return false;
        if (row.createdAt < awal) return false;
        if (orList.length === 0) return true;
        return orList.some((cond) =>
          Object.entries(cond).every(([k, v]) => row[k] === v)
        );
      }).length;
    },
    create: async ({ data }) => {
      const row = { id: `m-${barisMenfes.length + 1}`, createdAt: new Date(), ...data };
      barisMenfes.push(row);
      return row;
    },
  },
  payment: {
    findMany: async () => [],
    findFirst: async () => null,
    updateMany: async () => ({ count: 0 }),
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
const { cekStatusBayar } = require(path.join(ROOT, 'src/controllers/paymentController'));

const hasil = [];
function check(nama, pass) {
  hasil.push({ nama, pass });
  console.log(`${pass ? 'OK   ' : 'GAGAL'}  ${nama}`);
}

function buatRes() {
  return {
    kode: 200,
    cookiesSet: {},
    status(c) { this.kode = c; return this; },
    json(b) { this.body = b; return this; },
    cookie(nama, val) { this.cookiesSet[nama] = val; },
  };
}

(async () => {
  // 1. User A kirim menfes pertama kali (HP 1, IP seluler 1)
  const r1 = buatRes();
  await submitMenfes({
    body: { message: 'menfes pertama dari hp 1' },
    ip: '114.10.1.1',
    headers: { 'x-device-fp': 'fp-android-samsung-a55' },
  }, r1);
  const tokenHp1 = r1.body?.deviceToken;
  check('kiriman pertama sukses 201 dan dapat deviceToken', r1.kode === 201 && Boolean(tokenHp1));

  // 2. User A refresh di data seluler (IP CGNAT berubah ke 114.10.9.9), tapi bawa deviceToken
  const rCekCgnat = buatRes();
  await cekStatusBayar({
    ip: '114.10.9.9',
    headers: { 'x-device-token': tokenHp1, 'x-device-fp': 'fp-android-samsung-a55' },
    query: {},
  }, rCekCgnat);
  check('IP CGNAT berubah + deviceToken sama -> wajib bayar', rCekCgnat.body?.perluBayar === true);

  const rSubmitCgnat = buatRes();
  await submitMenfes({
    body: { message: 'menfes kedua setelah refresh cgnat' },
    ip: '114.10.9.9',
    headers: { 'x-device-token': tokenHp1, 'x-device-fp': 'fp-android-samsung-a55' },
  }, rSubmitCgnat);
  check('submit kedua saat IP CGNAT berubah ditolak 429 perluBayar', rSubmitCgnat.kode === 429 && rSubmitCgnat.body?.perluBayar === true);

  // 3. User B di WiFi kampus yang SAMA (IP 114.10.1.1 sama, tapi deviceToken & fp beda)
  const rWifiLain = buatRes();
  await submitMenfes({
    body: { message: 'menfes dari teman satu wifi kampus' },
    ip: '114.10.1.1',
    headers: { 'x-device-fp': 'fp-iphone-13-safari' },
  }, rWifiLain);
  check('user lain di WiFi kampus yang sama tetap dapat 1x gratis', rWifiLain.kode === 201);

  // 4. User C pakai iPhone seri sama (fp sama dengan User B), tapi jaringan/IP berbeda
  const rIphoneBedaNet = buatRes();
  await submitMenfes({
    body: { message: 'menfes iphone seri sama tapi beda jaringan' },
    ip: '182.1.2.3',
    headers: { 'x-device-fp': 'fp-iphone-13-safari' },
  }, rIphoneBedaNet);
  check('iPhone seri sama di jaringan berbeda tetap dapat 1x gratis', rIphoneBedaNet.kode === 201);

  // 5. User A buka Incognito (tanpa deviceToken), IP & fp masih sama dengan kiriman #1
  const rIncognito = buatRes();
  await submitMenfes({
    body: { message: 'coba tembus lewat incognito' },
    ip: '114.10.1.1',
    headers: { 'x-device-fp': 'fp-android-samsung-a55' },
  }, rIncognito);
  check('Incognito (tanpa token) di HP & IP sama ditolak 429', rIncognito.kode === 429 && rIncognito.body?.perluBayar === true);

  // 6. Rolling 24 jam: kiriman gratis 24 jam 1 menit lalu + kiriman berbayar 5 jam lalu -> gratis lagi!
  barisMenfes[0].createdAt = new Date(Date.now() - (24 * 60 + 1) * 60 * 1000);
  barisMenfes.push({
    id: 'm-paid',
    createdAt: new Date(Date.now() - 5 * 60 * 60 * 1000),
    ipHash: barisMenfes[0].ipHash,
    deviceHash: barisMenfes[0].deviceHash,
    fpHash: barisMenfes[0].fpHash,
    berbayar: true,
  });
  const rRolling24 = buatRes();
  await cekStatusBayar({
    ip: '114.10.1.1',
    headers: { 'x-device-token': tokenHp1, 'x-device-fp': 'fp-android-samsung-a55' },
    query: {},
  }, rRolling24);
  check('rolling 24 jam lewat + ada kiriman berbayar -> gratis lagi', rRolling24.body?.perluBayar === false && rRolling24.body?.sisaGratis === 1);

  const gagal = hasil.filter((h) => !h.pass);
  if (gagal.length > 0) process.exit(1);
})();
