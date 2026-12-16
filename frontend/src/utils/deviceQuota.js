const KUNCI_DEVICE_TOKEN = 'menfesDeviceToken';

export const deviceTokenAPI = {
  ambil: () => {
    try {
      return localStorage.getItem(KUNCI_DEVICE_TOKEN) || undefined;
    } catch {
      return undefined;
    }
  },
  simpan: (token) => {
    if (!token) return;
    try {
      localStorage.setItem(KUNCI_DEVICE_TOKEN, token);
    } catch {
      // Abaikan jika storage diblokir
    }
  },
};

let cacheFingerprint = null;

function infoWebGL() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return String(gl.getParameter(gl.RENDERER) || '');
    return `${gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || ''}|${gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || ''}`;
  } catch {
    return '';
  }
}

async function sha256Hex(teks) {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(teks));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministik jika crypto.subtle tidak tersedia (mis. non-HTTPS LAN)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < teks.length; i += 1) {
    const c = teks.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function ambilFingerprint() {
  if (cacheFingerprint) return cacheFingerprint;
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const sinyal = [
      navigator.userAgent || '',
      navigator.language || '',
      `${screen?.width || 0}x${screen?.height || 0}x${screen?.colorDepth || 0}`,
      tz,
      String(navigator.hardwareConcurrency || ''),
      String(navigator.deviceMemory || ''),
      String(navigator.maxTouchPoints || ''),
      infoWebGL(),
    ].join('||');
    cacheFingerprint = await sha256Hex(sinyal);
    return cacheFingerprint;
  } catch {
    return undefined;
  }
}

export async function headerKuotaDevice() {
  const headers = {};
  const token = deviceTokenAPI.ambil();
  if (token) headers['X-Device-Token'] = token;
  const fp = await ambilFingerprint();
  if (fp) headers['X-Device-FP'] = fp;
  return headers;
}
