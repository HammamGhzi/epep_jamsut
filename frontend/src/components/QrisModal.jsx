import { useState, useEffect, useCallback } from 'react';
import { paymentAPI } from '../api';

export default function QrisModal({ invoiceId, qrisImage, expiredAt, sessionId, onSukses, onTutup }) {
  const [status, setStatus] = useState('PENDING'); // PENDING | SUCCESS | EXPIRED
  const [sisaDetik, setSisaDetik] = useState(0);

  // Hitung countdown
  useEffect(() => {
    if (!expiredAt) return;
    const hitung = () => {
      const sisa = Math.max(0, Math.floor((new Date(expiredAt) - Date.now()) / 1000));
      setSisaDetik(sisa);
      if (sisa <= 0) setStatus('EXPIRED');
    };
    hitung();
    const timer = setInterval(hitung, 1000);
    return () => clearInterval(timer);
  }, [expiredAt]);

  // Poll status pembayaran setiap 8 detik
  const pollStatus = useCallback(async () => {
    if (status !== 'PENDING' || !invoiceId) return;
    try {
      const res = await paymentAPI.cekStatusInvoice(invoiceId, sessionId);
      if (res.status === 'SUCCESS') {
        setStatus('SUCCESS');
        setTimeout(() => onSukses(), 1500);
      } else if (res.status === 'EXPIRED') {
        setStatus('EXPIRED');
      }
    } catch (err) {
      // Abaikan error 429 — tunggu interval berikutnya
    }
  }, [invoiceId, sessionId, status, onSukses]);

  useEffect(() => {
    if (status !== 'PENDING') return;
    const timer = setInterval(pollStatus, 8000);
    return () => clearInterval(timer);
  }, [pollStatus, status]);

  const menit = Math.floor(sisaDetik / 60);
  const detik = sisaDetik % 60;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="bg-white dark:bg-ink-800 rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden">
        {/* Header */}
        <div className="bg-brand-700 px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-white font-semibold text-sm">Bayar via QRIS</p>
            <p className="text-brand-200 text-xs">Scan untuk kirim menfes ke-2</p>
          </div>
          <button onClick={onTutup} className="text-white/70 hover:text-white text-xl leading-none">×</button>
        </div>

        <div className="p-5 flex flex-col items-center gap-4">
          {status === 'PENDING' && (
            <>
              {/* QR Code */}
              <div className="border-2 border-parchment-200 dark:border-ink-600 rounded-xl p-2">
                <img
                  src={qrisImage}
                  alt="QRIS"
                  className="w-52 h-52 object-contain"
                />
              </div>

              {/* Nominal */}
              <div className="text-center">
                <p className="text-xs text-ink-400 dark:text-ink-300">Total bayar</p>
                <p className="text-2xl font-bold text-brand-700 dark:text-brand-400">Rp 1.000</p>
              </div>

              {/* Countdown */}
              <div className="flex items-center gap-2 text-sm text-ink-500 dark:text-ink-300">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                  <path fillRule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-13a.75.75 0 0 0-1.5 0v5c0 .414.336.75.75.75h4a.75.75 0 0 0 0-1.5h-3.25V5Z" clipRule="evenodd" />
                </svg>
                <span>
                  Berlaku {menit}:{String(detik).padStart(2, '0')}
                </span>
              </div>

              {/* Loading indicator */}
              <div className="flex flex-col items-center gap-2">
                <div className="flex items-center gap-2 text-xs text-ink-400 dark:text-ink-400">
                  <span className="w-2 h-2 bg-brand-400 rounded-full animate-pulse" />
                  Menunggu pembayaran...
                </div>
                <p className="text-xs text-ink-400 dark:text-ink-400 text-center px-4">
                  Status diperbarui otomatis. Jika sudah bayar, harap tunggu maksimal 1 menit.
                </p>
                <button
                  onClick={pollStatus}
                  className="text-xs px-3 py-1.5 rounded-lg border border-brand-300 dark:border-brand-600
                             text-brand-700 dark:text-brand-300 hover:bg-brand-50 dark:hover:bg-brand-900
                             transition-colors"
                >
                  Refresh status
                </button>
              </div>
            </>
          )}

          {status === 'SUCCESS' && (
            <div className="flex flex-col items-center gap-3 py-6">
              <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-9 h-9 text-green-600">
                  <path fillRule="evenodd" d="M2.25 12c0-5.385 4.365-9.75 9.75-9.75s9.75 4.365 9.75 9.75-4.365 9.75-9.75 9.75S2.25 17.385 2.25 12Zm13.36-1.814a.75.75 0 1 0-1.06-1.06l-3.5 3.5-1.5-1.5a.75.75 0 0 0-1.06 1.06l2 2a.75.75 0 0 0 1.06 0l4.06-4Z" clipRule="evenodd" />
                </svg>
              </div>
              <p className="font-semibold text-green-700 dark:text-green-400">Pembayaran berhasil!</p>
              <p className="text-xs text-ink-400 text-center">Menfesmu akan segera dikirim...</p>
            </div>
          )}

          {status === 'EXPIRED' && (
            <div className="flex flex-col items-center gap-3 py-6">
              <div className="w-16 h-16 rounded-full bg-red-100 flex items-center justify-center">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-9 h-9 text-red-500">
                  <path fillRule="evenodd" d="M12 2.25c-5.385 0-9.75 4.365-9.75 9.75s4.365 9.75 9.75 9.75 9.75-4.365 9.75-9.75S17.385 2.25 12 2.25Zm-1.72 6.97a.75.75 0 1 0-1.06 1.06L10.94 12l-1.72 1.72a.75.75 0 1 0 1.06 1.06L12 13.06l1.72 1.72a.75.75 0 1 0 1.06-1.06L13.06 12l1.72-1.72a.75.75 0 1 0-1.06-1.06L12 10.94l-1.72-1.72Z" clipRule="evenodd" />
                </svg>
              </div>
              <p className="font-semibold text-red-600 dark:text-red-400">QR Code kedaluwarsa</p>
              <button
                onClick={onTutup}
                className="text-sm px-4 py-2 rounded-xl bg-brand-700 text-white hover:bg-brand-800 transition-colors"
              >
                Coba lagi
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
