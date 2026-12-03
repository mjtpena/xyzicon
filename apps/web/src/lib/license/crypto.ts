export interface VerifiedLicense {
  key: string;
  email: string;
  tier: 'pro';
  issuedAt: string;
  isDevDemo?: boolean;
}

const STORAGE_KEY = 'xyzicon_pro_license_v1';

// Embedded Ed25519 raw 32-byte public key (base64url) — override via PUBLIC_LICENSE_PUBKEY
const DEFAULT_PUBLIC_KEY_B64URL = 'hLtDjWpI60ln26RPQq9xWOATZwRaCDQ-Z_ffQZHGkxI';

export const CHECKOUT_URL: string =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.PUBLIC_CHECKOUT_URL) ||
  'https://xyzicon.lemonsqueezy.com/checkout/buy/xyz-architect-pro';

export const IS_DEV_MODE: boolean = Boolean(
  typeof import.meta !== 'undefined' && (import.meta as any).env?.DEV
);

export const DEV_DEMO_KEY = 'DEV_DEMO';

function base64UrlToUint8Array(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
  if (typeof atob === 'function') {
    const bin = atob(padded);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  return new Uint8Array(Buffer.from(b64url, 'base64url'));
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export async function verifyProLicenseKey(
  rawKey: string,
  customPubKeyB64Url?: string
): Promise<{ valid: boolean; license?: VerifiedLicense; error?: string }> {
  const key = rawKey.trim();
  if (!key) return { valid: false, error: 'Please enter a license key.' };

  // Documented DEV_DEMO unlock exclusively when running in local dev mode
  if (key === DEV_DEMO_KEY && IS_DEV_MODE) {
    return {
      valid: true,
      license: {
        key: DEV_DEMO_KEY,
        email: 'dev-preview@xyzicon.com',
        tier: 'pro',
        issuedAt: new Date().toISOString().slice(0, 10),
        isDevDemo: true,
      },
    };
  }

  if (!key.startsWith('XYZPRO-')) {
    return { valid: false, error: 'License key must start with XYZPRO-.' };
  }

  const body = key.slice('XYZPRO-'.length);
  const parts = body.split('.');
  if (parts.length !== 2) {
    return { valid: false, error: 'Invalid license format. Expected XYZPRO-<payload>.<signature>.' };
  }

  const [payloadB64, sigB64] = parts;
  const pubKeyB64 =
    customPubKeyB64Url ||
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.PUBLIC_LICENSE_PUBKEY) ||
    DEFAULT_PUBLIC_KEY_B64URL;

  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      return { valid: false, error: 'Web Crypto API unavailable in this environment.' };
    }

    const rawPubBytes = base64UrlToUint8Array(pubKeyB64);
    const cryptoKey = await subtle.importKey(
      'raw',
      rawPubBytes as unknown as BufferSource,
      { name: 'Ed25519' },
      false,
      ['verify']
    );

    const payloadBytes = new TextEncoder().encode(payloadB64);
    const sigBytes = base64UrlToUint8Array(sigB64);

    const verified = await subtle.verify(
      { name: 'Ed25519' },
      cryptoKey,
      sigBytes as unknown as BufferSource,
      payloadBytes
    );

    if (!verified) {
      return { valid: false, error: 'License signature verification failed.' };
    }

    const payloadJson = decodeUtf8(base64UrlToUint8Array(payloadB64));
    const parsed = JSON.parse(payloadJson) as { email?: string; tier?: string; issuedAt?: string };
    if (parsed.tier !== 'pro' || !parsed.email) {
      return { valid: false, error: 'License payload is invalid or missing tier.' };
    }

    return {
      valid: true,
      license: {
        key,
        email: parsed.email,
        tier: 'pro',
        issuedAt: parsed.issuedAt || new Date().toISOString().slice(0, 10),
      },
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Unable to verify Ed25519 signature.',
    };
  }
}

export function getStoredLicense(): VerifiedLicense | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VerifiedLicense;
    if (parsed.isDevDemo && !IS_DEV_MODE) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveStoredLicense(license: VerifiedLicense): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(license));
  window.dispatchEvent(new CustomEvent('xyzicon:license-changed', { detail: license }));
}

export function clearStoredLicense(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new CustomEvent('xyzicon:license-changed', { detail: null }));
}
