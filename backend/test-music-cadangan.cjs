/**
 * Uji cadangan pencarian lagu tanpa YouTube/DB: menfs tiruan = HTTP lokal.
 * Dijalankan sebelum `npm run test:music` supaya jalur cadangan tidak
 * bergantung pada nasib instance YouTube.
 */
const http = require('http');
const assert = require('assert');

(async () => {
  const hasilContoh = [{ videoId: 'dQw4w9WgXcQ', title: 'Uji', artist: 'Artis', duration: 1, thumb: null }];
  let urlTerakhir = '';

  const server = http.createServer((req, res) => {
    urlTerakhir = req.url;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: hasilContoh }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const hostCadangan = `127.0.0.1:${port}`;

  process.env.MUSIC_FALLBACK_URL = `http://${hostCadangan}/api/`;
  const { cariCadangan } = require('./src/lib/musicCadangan');

  // Host sendiri: jangan pernah memanggil diri sendiri (cegah loop di menfs).
  assert.strictEqual(await cariCadangan('manusia', hostCadangan, 2000), null);
  assert.strictEqual(urlTerakhir, '');

  const hasil = await cariCadangan('manusia', 'harkatnekatt.onrender.com', 2000);
  assert.deepStrictEqual(hasil, hasilContoh);
  assert.strictEqual(urlTerakhir, '/api/music/search?q=manusia');

  // Query di-encode, bukan ditempel mentah ke URL.
  await cariCadangan('angin dewa', 'harkatnekatt.onrender.com', 2000);
  assert.strictEqual(urlTerakhir, '/api/music/search?q=angin%20dewa');

  // Cadangan mati: null (bukan throw), supaya controller bisa balas 502.
  await new Promise((r) => server.close(r));
  assert.strictEqual(await cariCadangan('manusia', 'harkatnekatt.onrender.com', 500), null);

  console.log('OK  cadangan pencarian lagu (5 cek)');
})().catch((err) => {
  console.error('GAGAL  cadangan pencarian lagu:', err.message);
  process.exit(1);
});
