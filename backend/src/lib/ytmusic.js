// ── Akses YouTube Music (unofficial) ─────────────────────────────────────────
// Wrapper tipis di sekitar `ytmusic-api` (scraper komunitas, tak resmi).
// Sengaja dipisah di satu file: kalau library ini pecah karena YouTube
// mengubah API internalnya, cukup ganti isi file ini — controller dan route
// tidak tersentuh.
//
// initialize() dibuat LAZY (saat pencarian pertama) dan hasilnya di-cache
// sebagai promise, supaya:
//   - server tetap bisa start walau YouTube sedang tidak terjangkau;
//   - dua pencarian pertama yang berbarengan tidak memicu dua initialize;
//   - kegagalan initialize melempar error yang bisa ditangkap endpoint dan
//     dibalaskan sebagai 502 (bukan crash saat boot).
const YTMusic = require('ytmusic-api');

const ytm = new YTMusic();
// Axios internal library default-nya timeout 0 (tanpa batas) — YouTube yang
// menggantung akan menahan socket selamanya per pencarian. Dipasang di sini
// (client dibuat sekali di konstruktor) supaya request ikut mati, bukan hanya
// response-nya yang dibuang oleh Promise.race di controller.
if (ytm.client && ytm.client.defaults) {
  ytm.client.defaults.timeout = 10000;
}
let initSekali = null;
let lastFailAt = 0;
const COOLDOWN_MS = 30000; // 30 detik cooldown setelah gagal

function siapkan() {
  if (!initSekali) {
    initSekali = ytm
      .initialize()
      .then((hasil) => {
        if (!hasil) {
          initSekali = null; // biarkan percobaan berikutnya mengulang dari nol
          throw new Error('ytmusic-api initialize() mengembalikan undefined');
        }
        return hasil;
      })
      .catch((err) => {
        initSekali = null;
        throw err;
      });
  }
  return initSekali;
}

/**
 * Cari lagu di YouTube Music berdasarkan kata kunci (tanpa login/cookies).
 * @returns {Promise<Array<{videoId: string, name: string,
 *   artist: {name: string}, duration: number|null, thumbnails: Array<{url: string}>}>}
 */
async function cariLagu(kueri) {
  // Jika masih cooldown setelah gagal terakhir, langsung balik empty
  // daripada memaksa ytmusic-api yang lagi error.
  const sekarang = Date.now();
  if (lastFailAt && sekarang - lastFailAt < COOLDOWN_MS) {
    console.log(`[ytmusic] cooldown aktif hingga ${new Date(
      lastFailAt + COOLDOWN_MS
    ).toISOString()}`);
    return [];
  }

  try {
    await siapkan();
    return ytm.searchSongs(kueri);
  } catch (err) {
    // Catat waktu gagal untuk cooldown, lalu lempar ke controller
    lastFailAt = Date.now();
    throw err;
  }
}

module.exports = { cariLagu };