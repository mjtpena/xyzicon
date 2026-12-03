#!/usr/bin/env node
/**
 * Fails a production deploy when the build would ship a site that can't take or honour payments.
 * Run in CI before `pnpm run build` on main (see .github/workflows/deploy.yml).
 *
 *   PUBLIC_CHECKOUT_URL     required: https checkout link (Stripe Payment Link or Lemon Squeezy)
 *   PUBLIC_LICENSE_PUBKEY   required: raw 32-byte Ed25519 public key (base64url), not the dev key
 *   PUBLIC_LICENSE_API_URL  recommended: license worker URL (lost-key resend + refund revocation)
 */

// Public half of the dev keypair committed in scripts/generate-license-key.ts. Anyone can sign
// keys for it, so a production build must never trust it.
const DEV_PUBLIC_KEY = 'hLtDjWpI60ln26RPQq9xWOATZwRaCDQ-Z_ffQZHGkxI';

const errors = [];
const warnings = [];
const env = process.env;

const checkout = (env.PUBLIC_CHECKOUT_URL || '').trim();
if (!checkout) {
  errors.push('PUBLIC_CHECKOUT_URL is not set: the Buy buttons would not reach a checkout.');
} else {
  try {
    const url = new URL(checkout);
    if (url.protocol !== 'https:') errors.push(`PUBLIC_CHECKOUT_URL must be https (got ${url.protocol}).`);
  } catch {
    errors.push('PUBLIC_CHECKOUT_URL is not a valid URL.');
  }
}

const pubkey = (env.PUBLIC_LICENSE_PUBKEY || '').trim();
if (!pubkey) {
  errors.push('PUBLIC_LICENSE_PUBKEY is not set: every paying customer would fail to activate.');
} else if (pubkey === DEV_PUBLIC_KEY) {
  errors.push('PUBLIC_LICENSE_PUBKEY is the committed dev key: anyone could mint valid Pro licenses.');
} else if (!/^[A-Za-z0-9_-]{43}$/.test(pubkey) || Buffer.from(pubkey, 'base64url').length !== 32) {
  errors.push('PUBLIC_LICENSE_PUBKEY must be a raw 32-byte Ed25519 public key in base64url (43 characters).');
}

if (env.PUBLIC_LICENSE_PUBKEYS) {
  try {
    const map = JSON.parse(env.PUBLIC_LICENSE_PUBKEYS);
    if (Object.values(map).includes(DEV_PUBLIC_KEY)) {
      errors.push('PUBLIC_LICENSE_PUBKEYS contains the committed dev key.');
    }
  } catch {
    errors.push('PUBLIC_LICENSE_PUBKEYS is not valid JSON.');
  }
}

const api = (env.PUBLIC_LICENSE_API_URL || '').trim();
if (!api) {
  warnings.push(
    'PUBLIC_LICENSE_API_URL is not set: "Resend my key" falls back to emailing support, and refunded keys keep working.'
  );
} else if (!api.startsWith('https://')) {
  errors.push('PUBLIC_LICENSE_API_URL must be an https URL.');
}

const gh = (kind, msg) => (env.GITHUB_ACTIONS ? `::${kind}::${msg}` : `${kind.toUpperCase()}: ${msg}`);
for (const w of warnings) console.log(gh('warning', w));
for (const e of errors) console.log(gh('error', e));
if (errors.length > 0) {
  console.log(`Release config check failed (${errors.length} problem${errors.length === 1 ? '' : 's'}).`);
  process.exit(1);
}
console.log('Release config OK: checkout URL and license public key are set.');
