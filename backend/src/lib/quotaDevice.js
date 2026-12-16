const crypto = require('crypto');

const NAMA_COOKIE_DEVICE = 'hf_dev';
const FORMAT_TOKEN = /^[a-f0-9]{32}\.[a-f0-9]{16}$/;
const UMUR_COOKIE_MS = 365 * 24 * 60 * 60 * 1000;

function kunciRahasia() {
  return process.env.JWT_SECRET || '';
}

function hashNilai(nilai) {
  if (!nilai) return null;
  return crypto
    .createHash('sha256')
    .update(String(nilai) + kunciRahasia())
    .digest('hex')
    .substring(0, 16);
}

function hashIp(ip) {
  return hashNilai(ip);
}

function batas24JamLalu() {
  return new Date(Date.now() - 24 * 60 * 60 * 1000);
}

function tandaTanganId(id) {
  return crypto
    .createHmac('sha256', kunciRahasia())
    .update(id)
    .digest('hex')
    .substring(0, 16);
}

function verifikasiDeviceToken(token) {
  if (typeof token !== 'string') return null;
  const trimmed = token.trim();
  if (!FORMAT_TOKEN.test(trimmed)) return null;
  const [id, sig] = trimmed.split('.');
  const expected = tandaTanganId(id);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return id;
}

function ambilCookie(req, nama) {
  const header = req?.headers?.cookie;
  if (typeof header !== 'string' || !header) return null;
  for (const bagian of header.split(';')) {
    const idx = bagian.indexOf('=');
    if (idx === -1) continue;
    if (bagian.slice(0, idx).trim() === nama) {
      try {
        return decodeURIComponent(bagian.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Ambil identitas pengirim untuk pengecekan kuota hybrid:
 * - Lapis 1: signed deviceToken (dari HttpOnly cookie atau header X-Device-Token)
 * - Lapis 2: kombinasi ipHash + fpHash (fingerprint browser)
 */
function bacaIdentitasKuota(req, fields = null) {
  const ipHash = hashIp(req?.ip);

  const kandidatToken = [
    ambilCookie(req, NAMA_COOKIE_DEVICE),
    req?.headers?.['x-device-token'],
    fields?.deviceToken,
    req?.query?.deviceToken,
  ];
  let deviceToken = null;
  let deviceId = null;
  for (const kandidat of kandidatToken) {
    const id = verifikasiDeviceToken(kandidat);
    if (id) {
      deviceToken = String(kandidat).trim();
      deviceId = id;
      break;
    }
  }

  const rawFp =
    req?.headers?.['x-device-fp'] ||
    fields?.deviceFp ||
    req?.query?.fp ||
    '';
  const fpClean = typeof rawFp === 'string' ? rawFp.trim().substring(0, 128) : '';
  const fpHash = fpClean.length >= 8 ? hashNilai(`fp:${fpClean}`) : null;

  return {
    ipHash,
    deviceToken,
    deviceHash: deviceId ? hashNilai(`dev:${deviceId}`) : null,
    fpHash,
  };
}

/**
 * Terbitkan signed deviceToken kalau belum ada, dan pasang sebagai HttpOnly cookie.
 * Token juga dikembalikan supaya frontend bisa menyimpannya di localStorage
 * sebagai cadangan bila third-party cookie diblokir (mis. Safari ITP).
 */
function terbitkanDeviceToken(req, res, identitas) {
  const token = identitas.deviceToken || (() => {
    const id = crypto.randomBytes(16).toString('hex');
    return `${id}.${tandaTanganId(id)}`;
  })();

  if (!identitas.deviceToken && typeof res?.cookie === 'function') {
    const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER_EXTERNAL_URL);
    res.cookie(NAMA_COOKIE_DEVICE, token, {
      httpOnly: true,
      sameSite: isProd ? 'none' : 'lax',
      secure: isProd,
      maxAge: UMUR_COOKIE_MS,
      path: '/',
    });
  }

  const id = verifikasiDeviceToken(token);
  return {
    deviceToken: token,
    deviceHash: id ? hashNilai(`dev:${id}`) : null,
  };
}

/**
 * Hitung jumlah kiriman gratis dalam 24 jam terakhir dengan logika Smart Hybrid:
 * - Hanya menghitung kiriman gratis (berbayar: false) supaya kiriman berbayar
 *   tidak ikut menunda waktu reset 24 jam jatah gratis berikutnya.
 * - Cocok deviceHash (tahan gonta-ganti IP CGNAT seluler)
 * - ATAU cocok ipHash + fpHash sekaligus (tahan Incognito/hapus cookie tanpa
 *   memblokir user lain di WiFi kampus bersama)
 * - Fallback ipHash saja bila client tidak mengirim fingerprint
 */
async function hitungKirimanHariIni(prisma, { awal, ipHash, deviceHash, fpHash }) {
  const kondisi = [];
  if (deviceHash) kondisi.push({ deviceHash });
  if (ipHash && fpHash) {
    kondisi.push({ ipHash, fpHash });
  } else if (ipHash) {
    kondisi.push({ ipHash });
  }

  if (kondisi.length === 0) return 0;

  return prisma.menfes.count({
    where: {
      berbayar: false,
      createdAt: { gte: awal },
      OR: kondisi,
    },
  });
}

module.exports = {
  hashIp,
  batas24JamLalu,
  bacaIdentitasKuota,
  terbitkanDeviceToken,
  hitungKirimanHariIni,
};
