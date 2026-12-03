#!/usr/bin/env tsx
/**
 * XYZICON Pro License Key Generator (Ed25519)
 *
 * Usage:
 *   XYZICON_LICENSE_PRIVATE_KEY=... PUBLIC_LICENSE_PUBKEY=... pnpm mint:license -- --email architect@acme.com
 *   pnpm mint:license -- --email dev@example.com --dev   (dev key; only `pnpm dev` builds accept it)
 *   pnpm mint:license -- --init   (prints a fresh production Ed25519 keypair)
 */

import crypto from 'node:crypto';

// Development-only signing key (override via XYZICON_LICENSE_PRIVATE_KEY in production)
const DEFAULT_DEV_PRIV_PKCS8 = 'MC4CAQAwBQYDK2VwBCIEILj7DazLcQCEZ_wFUmOQ21kHb0XMaOAwVmvieM4gtOfj';
const DEFAULT_DEV_PUB_RAW = 'hLtDjWpI60ln26RPQq9xWOATZwRaCDQ-Z_ffQZHGkxI';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface LicensePayload {
  email: string;
  tier: 'pro';
  issuedAt: string;
  kid?: string;
}

function resolveSigningKey(override?: string, allowDevKey = false): string {
  const key = override || process.env.XYZICON_LICENSE_PRIVATE_KEY;
  if (key) return key;
  if (!allowDevKey || process.env.NODE_ENV === 'production') {
    throw new Error(
      'XYZICON_LICENSE_PRIVATE_KEY is not set. Set it to mint a real customer key, or pass --dev for a key that only dev builds accept.'
    );
  }
  return DEFAULT_DEV_PRIV_PKCS8;
}

export function mintLicenseKey(
  email: string,
  privPkcs8Base64Url?: string,
  kid = process.env.XYZICON_LICENSE_KID || 'v1',
  allowDevKey = false
): string {
  const normalized = email.trim().toLowerCase();
  if (!EMAIL_RE.test(normalized)) {
    throw new Error(`Invalid email address: ${email}`);
  }
  const payload: LicensePayload = {
    email: normalized,
    tier: 'pro',
    issuedAt: new Date().toISOString().slice(0, 10),
    kid,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const privKey = crypto.createPrivateKey({
    key: Buffer.from(resolveSigningKey(privPkcs8Base64Url, allowDevKey), 'base64url'),
    format: 'der',
    type: 'pkcs8',
  });
  const sig = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privKey);
  return `XYZPRO-${payloadB64}.${sig.toString('base64url')}`;
}

export function verifyLicenseKeyNode(
  licenseKey: string,
  pubRawBase64Url = process.env.PUBLIC_LICENSE_PUBKEY || DEFAULT_DEV_PUB_RAW
): { valid: boolean; payload?: LicensePayload; error?: string } {
  const trimmed = licenseKey.trim();
  if (!trimmed.startsWith('XYZPRO-')) {
    return { valid: false, error: 'Key must start with XYZPRO-' };
  }
  const rest = trimmed.slice('XYZPRO-'.length);
  const parts = rest.split('.');
  if (parts.length !== 2) {
    return { valid: false, error: 'Malformed license key format' };
  }
  const [payloadB64, sigB64] = parts;
  try {
    // Wrap 32-byte raw Ed25519 public key in SPKI DER prefix
    const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
    const rawPub = Buffer.from(pubRawBase64Url, 'base64url');
    const pubKey = crypto.createPublicKey({
      key: Buffer.concat([spkiPrefix, rawPub]),
      format: 'der',
      type: 'spki',
    });
    const ok = crypto.verify(
      null,
      Buffer.from(payloadB64, 'utf8'),
      pubKey,
      Buffer.from(sigB64, 'base64url')
    );
    if (!ok) return { valid: false, error: 'Invalid cryptographic signature' };
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as LicensePayload;
    if (payload.tier !== 'pro' || typeof payload.email !== 'string' || !EMAIL_RE.test(payload.email)) {
      return { valid: false, error: 'Invalid license payload' };
    }
    return { valid: true, payload };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'License verification error',
    };
  }
}

if (process.argv[1]?.endsWith('generate-license-key.ts')) {
  const args = process.argv.slice(2);
  if (args.includes('--init')) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubSpki = publicKey.export({ type: 'spki', format: 'der' });
    const rawPub = pubSpki.subarray(pubSpki.length - 32).toString('base64url');
    const privPkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url');
    console.log('PUBLIC_LICENSE_PUBKEY=' + rawPub);
    console.log('XYZICON_LICENSE_PRIVATE_KEY=' + privPkcs8);
  } else {
    const emailIdx = args.indexOf('--email');
    const email = emailIdx >= 0 && args[emailIdx + 1] ? args[emailIdx + 1] : 'architect@enterprise.com';
    const dev = args.includes('--dev');
    const key = mintLicenseKey(email, undefined, undefined, dev);
    const check = verifyLicenseKeyNode(key);
    if (dev) console.log('NOTE: signed with the committed DEV key; only `pnpm dev` builds accept it.');
    console.log('Minted XYZ Architect Pro License Key:');
    console.log(key);
    console.log('Verified:', check);
  }
}
