const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const prisma = require('../lib/prisma');
const igPublish = require('./igPublish');
const igApi = require('./instagramApi');
const { hapusFoto } = require('../lib/cloudinary');

const UPLOAD_DIR = path.resolve(__dirname, '..', '..', 'uploads', 'ig');
const UMUR_TOKEN_MS = 2 * 60 * 60 * 1000; // 2 jam
const AWAL_TOMBOL = 'igpub:';
const tokenDipakai = new Map(); // jti -> exp

function sudahDipakai(jti) {
  if (!jti) return false;
  const exp = tokenDipakai.get(jti);
  if (!exp) return false;
  if (Date.now() > exp) { tokenDipakai.delete(jti); return false; }
  return true;
}
function tandaiDipakai(jti, exp) {
  if (!jti) return;
  tokenDipakai.set(jti, exp || (Date.now() + UMUR_TOKEN_MS));
  if (tokenDipakai.size > 500) {
    const now = Date.now();
    for (const [k, v] of tokenDipakai) if (v <= now) tokenDipakai.delete(k);
  }
}

function tanda(payload) {
  return crypto.createHmac('sha256', process.env.JWT_SECRET)
    .update(payload)
    .digest('base64url');
}

function buatToken({ id, files }) {
  const exp = Date.now() + UMUR_TOKEN_MS;
  const payload = Buffer.from(JSON.stringify({
    id,
    files,
    jti: crypto.randomBytes(12).toString('hex'),
    exp,
  })).toString('base64url');
  return `${payload}.${tanda(payload)}`;
}

function kesalahanToken(pesan) {
  return Object.assign(new Error(pesan), { kode: 'TOKEN_SALAH' });
}

function bacaToken(token) {
  const bagian = String(token || '').split('.');
  if (bagian.length !== 2) throw kesalahanToken('Tautan tidak lengkap.');

  const [payload, tandaDiterima] = bagian;
  const tandaDiharapkan = tanda(payload);
  const a = Buffer.from(tandaDiterima);
  const b = Buffer.from(tandaDiharapkan);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw kesalahanToken('Tautan tidak valid atau sudah diubah.');
  }

  let isi;
  try {
    isi = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw kesalahanToken('Tautan tidak bisa dibaca.');
  }
  if (!isi?.id || !Array.isArray(isi.files) || isi.files.length === 0) {
    throw kesalahanToken('Isi tautan tidak lengkap.');
  }
  if (!Number.isFinite(isi.exp) || Date.now() > isi.exp) {
    throw kesalahanToken('Tautan sudah kedaluwarsa. Silakan Export WA lagi.');
  }
  if (sudahDipakai(isi.jti)) {
    throw kesalahanToken('Tautan ini sudah dipakai. Silakan Export WA lagi.');
  }
  return isi;
}

async function ambilBuffer(ref) {
  const s = String(ref || '');
  if (/^https:\/\//.test(s)) {
    const res = await fetch(s);
    if (!res.ok) throw new Error(`Gagal ambil kartu (${res.status}).`);
    return { buffer: Buffer.from(await res.arrayBuffer()), mimeType: res.headers.get('content-type') || 'image/jpeg' };
  }
  const aman = s.replace(/[^a-zA-Z0-9_.-]/g, '');
  const buffer = await fs.readFile(path.join(UPLOAD_DIR, aman));
  return { buffer, mimeType: 'image/jpeg' };
}

function bersihkanKartu(files) {
  for (const ref of files || []) {
    const s = String(ref || '');
    if (/^https:\/\//.test(s)) hapusFoto(s).catch(() => {});
    else {
      const aman = s.replace(/[^a-zA-Z0-9_.-]/g, '');
      fs.unlink(path.join(UPLOAD_DIR, aman)).catch(() => {});
    }
  }
}

async function terbitkanDariToken(token) {
  const { id, files, jti, exp } = bacaToken(token);

  if (!igApi.isConfigured()) {
    const err = new Error('Instagram belum dikonfigurasi di server.');
    err.kode = 'BELUM_KONFIRMASI';
    throw err;
  }

  const menfes = await prisma.menfes.findUnique({
    where: { id },
    select: { status: true, message: true },
  });
  if (!menfes) {
    const err = new Error('Menfes tidak ditemukan.');
    err.kode = 'NOT_FOUND';
    throw err;
  }
  if (menfes.status !== 'APPROVED') {
    const err = new Error(`Hanya menfes APPROVED yang boleh diposting. Status: ${menfes.status}.`);
    err.kode = 'BUKAN_APPROVED';
    throw err;
  }

  const buffers = [];
  for (const nama of files) {
    try {
      buffers.push(await ambilBuffer(nama));
    } catch {
      const err = new Error(
        'Kartu hasil Export WA sudah tidak ada. Silakan Export WA lagi.'
      );
      err.kode = 'KARTU_HILANG';
      throw err;
    }
  }

  // Caption otomatis sesuai permintaan: isi menfes, baris kosong, lalu -katt.
  const hasil = await igPublish.terbitkan({
    menfesId: id,
    buffers,
    caption: `${menfes.message || ''}\n\n-katt`,
  });
  tandaiDipakai(jti, exp);
  bersihkanKartu(files);
  return hasil;
}

module.exports = {
  AWAL_TOMBOL,
  buatToken,
  bacaToken,
  terbitkanDariToken,
};