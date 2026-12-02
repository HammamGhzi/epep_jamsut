// ── Cadangan pencarian lagu ──────────────────────────────────────────────────
// Instance harkat menerima halaman YouTube tanpa ytcfg, jadi INNERTUBE_API_KEY
// kosong dan ytmusic-api selalu 400 di sana. Selama YouTube masih mengirim
// halaman itu, pencarian diteruskan ke instance menfs yang memakai endpoint
// sama dan terbukti 200. Frontend tetap memanggil harkat.
//
// MUSIC_FALLBACK_URL boleh diarahkan ke backend lain; default menfs.
const BASE = (process.env.MUSIC_FALLBACK_URL || 'https://menfs.onrender.com/api').replace(/\/+$/, '');

let hostCadangan = null;
try {
  hostCadangan = new URL(BASE).host;
} catch {
  // URL salah: cadangan dimatikan, jangan sampai crash saat boot.
  hostCadangan = null;
}

/**
 * Ambil hasil pencarian dari backend cadangan.
 * @returns {Promise<Array|null>} null kalau tidak bisa dipakai.
 */
async function cariCadangan(q, hostSendiri, timeoutMs) {
  // Jangan pernah memanggil diri sendiri: menfs juga menjalankan kode ini.
  if (!hostCadangan || hostCadangan === hostSendiri) return null;
  try {
    const res = await fetch(`${BASE}/music/search?q=${encodeURIComponent(q)}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.error(`Cari musik cadangan: HTTP ${res.status}`);
      return null;
    }
    const body = await res.json();
    return Array.isArray(body && body.data) ? body.data : null;
  } catch (err) {
    console.error('Cari musik cadangan error:', err.message);
    return null;
  }
}

module.exports = { cariCadangan };
