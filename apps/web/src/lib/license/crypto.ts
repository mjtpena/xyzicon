export interface VerifiedLicense {
  key: string;
  email: string;
  tier: 'pro';
  issuedAt: string;
  kid?: string;
  isDevDemo?: boolean;
}

const STORAGE_KEY = 'xyzicon_pro_license_v1';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Development-only fallback public key (never used in production builds)
const DEV_FALLBACK_PUBLIC_KEY_B64URL = 'hLtDjWpI60ln26RPQq9xWOATZwRaCDQ-Z_ffQZHGkxI';

export const CHECKOUT_URL: string =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.PUBLIC_CHECKOUT_URL) ||
  'https://xyzicon.lemonsqueezy.com/checkout/buy/xyz-architect-pro';

export const IS_CHECKOUT_CONFIGURED: boolean = Boolean(
  typeof import.meta !== 'undefined' && (import.meta as any).env?.PUBLIC_CHECKOUT_URL
);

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

/**
 * Resolve candidate Ed25519 public keys (supporting key rotation via PUBLIC_LICENSE_PUBKEYS JSON map
 * or single PUBLIC_LICENSE_PUBKEY). Fails closed in production if no key is configured.
 */
function resolvePublicKeys(customPubKeyB64Url?: string, kid?: string): string[] {
  if (customPubKeyB64Url) return [customPubKeyB64Url];

  const env = typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined;
  const keys: string[] = [];

  if (env?.PUBLIC_LICENSE_PUBKEYS) {
    try {
      const map = JSON.parse(String(env.PUBLIC_LICENSE_PUBKEYS)) as Record<string, string>;
      if (kid && typeof map[kid] === 'string' && map[kid]) {
        keys.push(map[kid]);
      } else {
        for (const val of Object.values(map)) {
          if (typeof val === 'string' && val) keys.push(val);
        }
      }
    } catch {
      // Ignore malformed JSON map and fall through to single key
    }
  }

  if (typeof env?.PUBLIC_LICENSE_PUBKEY === 'string' && env.PUBLIC_LICENSE_PUBKEY.trim()) {
    const primary = env.PUBLIC_LICENSE_PUBKEY.trim();
    if (!keys.includes(primary)) keys.push(primary);
  }

  // Only allow the embedded dev key in local dev mode — production builds fail closed
  if (keys.length === 0 && IS_DEV_MODE) {
    keys.push(DEV_FALLBACK_PUBLIC_KEY_B64URL);
  }

  return keys;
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

  // Peek at payload first to read optional `kid` for key rotation
  let parsed: { email?: unknown; tier?: unknown; issuedAt?: unknown; kid?: unknown };
  try {
    const payloadJson = decodeUtf8(base64UrlToUint8Array(payloadB64));
    parsed = JSON.parse(payloadJson);
  } catch {
    return { valid: false, error: 'Malformed license payload.' };
  }

  if (parsed.tier !== 'pro' || typeof parsed.email !== 'string' || !EMAIL_RE.test(parsed.email.trim())) {
    return { valid: false, error: 'License payload is invalid or missing a valid email/tier.' };
  }

  const kid = typeof parsed.kid === 'string' ? parsed.kid : undefined;
  const candidatePubKeys = resolvePublicKeys(customPubKeyB64Url, kid);
  if (candidatePubKeys.length === 0) {
    return {
      valid: false,
      error: 'License verification key is not configured for this build.',
    };
  }

  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      return { valid: false, error: 'Web Crypto API unavailable in this environment.' };
    }

    const payloadBytes = new TextEncoder().encode(payloadB64);
    const sigBytes = base64UrlToUint8Array(sigB64);

    let verified = false;
    for (const pubKeyB64 of candidatePubKeys) {
      const rawPubBytes = base64UrlToUint8Array(pubKeyB64);
      const cryptoKey = await subtle.importKey(
        'raw',
        rawPubBytes as unknown as BufferSource,
        { name: 'Ed25519' },
        false,
        ['verify']
      );
      if (
        await subtle.verify(
          { name: 'Ed25519' },
          cryptoKey,
          sigBytes as unknown as BufferSource,
          payloadBytes
        )
      ) {
        verified = true;
        break;
      }
    }

    if (!verified) {
      return { valid: false, error: 'License signature verification failed.' };
    }

    return {
      valid: true,
      license: {
        key,
        email: parsed.email.trim().toLowerCase(),
        tier: 'pro',
        issuedAt:
          typeof parsed.issuedAt === 'string' && parsed.issuedAt
            ? parsed.issuedAt
            : new Date().toISOString().slice(0, 10),
        kid,
      },
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotSupportedError') {
      return {
        valid: false,
        error: 'Your browser does not support Web Crypto Ed25519 yet. Please update to a recent Chrome, Edge, Firefox, or Safari.',
      };
    }
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Unable to verify Ed25519 signature.',
    };
  }
}

function isValidStoredShape(obj: unknown): obj is VerifiedLicense {
  if (!obj || typeof obj !== 'object') return false;
  const rec = obj as Record<string, unknown>;
  return (
    typeof rec.key === 'string' &&
    rec.key.length > 0 &&
    typeof rec.email === 'string' &&
    EMAIL_RE.test(rec.email) &&
    rec.tier === 'pro' &&
    typeof rec.issuedAt === 'string'
  );
}

/**
 * Reads stored license shape synchronously. Always follow up with `getVerifiedStoredLicense()`
 * to cryptographically re-verify the signature against tampering.
 */
export function getStoredLicense(): VerifiedLicense | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidStoredShape(parsed)) return null;
    if (parsed.isDevDemo && !IS_DEV_MODE) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Re-verifies the stored license key's Ed25519 signature. Clears tampered/invalid entries.
 */
export async function getVerifiedStoredLicense(
  customPubKeyB64Url?: string
): Promise<VerifiedLicense | null> {
  const stored = getStoredLicense();
  if (!stored) return null;
  const res = await verifyProLicenseKey(stored.key, customPubKeyB64Url);
  if (!res.valid || !res.license) {
    clearStoredLicense();
    return null;
  }
  return res.license;
}

export function saveStoredLicense(license: VerifiedLicense): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(license));
  } catch {
    // Storage may be unavailable in restricted iframes or private mode
  }
  window.dispatchEvent(new CustomEvent('xyzicon:license-changed', { detail: license }));
}

export function clearStoredLicense(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  window.dispatchEvent(new CustomEvent('xyzicon:license-changed', { detail: null }));
}

/**
 * Subscribes to license changes both in the current tab and across browser tabs via `storage` events.
 */
export function subscribeLicenseChanges(onChange: (license: VerifiedLicense | null) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handleCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<VerifiedLicense | null>).detail;
    onChange(detail ?? null);
  };
  const handleStorage = (ev: StorageEvent) => {
    if (ev.key !== STORAGE_KEY) return;
    void getVerifiedStoredLicense().then(onChange);
  };
  window.addEventListener('xyzicon:license-changed', handleCustom);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener('xyzicon:license-changed', handleCustom);
    window.removeEventListener('storage', handleStorage);
  };
}
