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
  const videoRef   = useRef(null);

  const handleLogoClick = () => {
    if (startedRef.current) return;
    startedRef.current = true;

    setPhase('mascot');

    // Tunggu video selesai lalu fade out + sembunyikan
    // Video durasi ~2.58s, beri hold lalu fade ke menfess
    const video = videoRef.current;
    if (video) {
      video.onended = () => {
        setPhase('closing');
        setTimeout(() => setVisible(false), 800);
      };
    }
  };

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
              loop={false}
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
