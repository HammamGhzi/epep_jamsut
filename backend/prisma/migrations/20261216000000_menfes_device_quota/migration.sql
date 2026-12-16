-- Penanda kuota harian hybrid: device token bertanda tangan (tahan IP seluler
-- berubah) + kombinasi ipHash & fpHash (tahan Incognito / hapus storage).
ALTER TABLE "Menfes" ADD COLUMN "deviceHash" TEXT;
ALTER TABLE "Menfes" ADD COLUMN "fpHash" TEXT;

CREATE INDEX "Menfes_deviceHash_createdAt_idx" ON "Menfes"("deviceHash", "createdAt");
CREATE INDEX "Menfes_ipHash_fpHash_createdAt_idx" ON "Menfes"("ipHash", "fpHash", "createdAt");
