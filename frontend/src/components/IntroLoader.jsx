import { useEffect, useRef, useState } from 'react';
import './IntroLoader.css';

// phase:
//  'logo'    — logo muncul, nunggu klik
//  'mascot'  — maskot jalan (video)
//  'closing' — fade out

export default function IntroLoader() {
  const [visible, setVisible] = useState(true);
  const [phase,   setPhase]   = useState('logo');
  const startedRef = useRef(false);
  const videoRef = useRef(null);

  const tutup = () => {
    setPhase('closing');
    setTimeout(() => setVisible(false), 400);
  };

  const handleLogoClick = () => {
    if (startedRef.current) return;
    startedRef.current = true;
    setPhase('mascot');
  };

  const handleVideoEnd = () => tutup();

  // Kalau video gagal autoplay (Instagram browser, WebView), langsung tutup
  const handleVideoError = () => tutup();

  useEffect(() => {
    if (phase !== 'mascot' || !videoRef.current) return;

    // Coba play manual — kalau browser blokir autoplay, promise-nya reject
    const playPromise = videoRef.current.play();
    if (playPromise !== undefined) {
      playPromise.catch(() => {
        // Autoplay diblokir — skip video, langsung tutup
        tutup();
      });
    }

    // Safety timeout: kalau video jalan tapi onEnded tidak fire (bug browser),
    // tutup paksa setelah 10 detik
    const timeout = setTimeout(tutup, 10000);
    return () => clearTimeout(timeout);
  }, [phase]);

  if (!visible) return null;

  return (
    <div className={`intro-loader intro-loader--${phase}`} role="status" aria-label="Memuat halaman">

      {/* ── FASE LOGO ─────────────────────────────────────────────────── */}
      {(phase === 'logo') && (
        <div className="intro-logo" onClick={handleLogoClick}>
          <img
            src="/template/logo-dark.png"
            alt="Harkat Nekat"
            className="intro-logo__img"
            draggable={false}
          />
          <p className="intro-logo__sub">Klik untuk melanjutkan</p>
        </div>
      )}

      {/* ── FASE MASKOT ───────────────────────────────────────────────── */}
      {(phase === 'mascot' || phase === 'closing') && (
        <>
          <div className="mascot-wrap" style={{ background: '#1a0808' }}>
            <video
              ref={videoRef}
              src="/maskot.webm"
              autoPlay
              playsInline
              muted
              loop={false}
              onEnded={handleVideoEnd}
              onError={handleVideoError}
              className="mascot-img"
              style={{ objectFit: 'contain' }}
            />
          </div>
          <span className="intro-loader__dots" aria-hidden="true">
            <i /><i /><i />
          </span>
        </>
      )}

    </div>
  );
}
