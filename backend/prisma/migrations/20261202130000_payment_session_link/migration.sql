-- Token sesi pembayaran: mencocokkan invoice dengan kiriman tanpa IP.
ALTER TABLE "Payment" ADD COLUMN "sessionId" TEXT;

-- Invoice yang dipakai sebuah kiriman (NULL = gratis / baris lama).
ALTER TABLE "Menfes" ADD COLUMN "paymentInvoiceNumber" TEXT;

CREATE UNIQUE INDEX "Payment_sessionId_key" ON "Payment"("sessionId");
