/**
 * Zero-cost Cloudflare Worker for automated $49 XYZ Architect Pro license minting.
 *
 * Supports:
 *  - POST /webhook/lemonsqueezy  (Lemon Squeezy `order_created` webhook)
 *  - POST /webhook/stripe        (Stripe `checkout.session.completed` webhook)
 *
 * Required Environment Secrets (set via `wrangler secret put`):
 *  - XYZICON_LICENSE_PRIVATE_KEY  (PKCS8 base64url Ed25519 private key from `pnpm mint:license -- --init`)
 *  - LEMONSQUEEZY_WEBHOOK_SECRET  (Required for /webhook/lemonsqueezy HMAC-SHA256 X-Signature verification)
 *  - STRIPE_WEBHOOK_SECRET        (Required for /webhook/stripe Stripe-Signature verification)
 *  - RESEND_API_KEY               (Sends branded receipt + 1-click unlock link to buyer)
 *
 * Optional Environment Variables:
 *  - RESEND_FROM                  (Sender address)
 *  - APP_BASE_URL                 (Defaults to https://xyzicon.com)
 *  - XYZICON_LICENSE_KID          (Key ID for rotation, defaults to "v1")
 *  - LEMONSQUEEZY_PRODUCT_ID      (Optional: restrict minting to a specific Lemon Squeezy product ID)
 *  - ALLOW_TEST_MODE              (Set "true" only in staging to accept Lemon Squeezy test_mode orders)
 */

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface Env {
  XYZICON_LICENSE_PRIVATE_KEY: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  APP_BASE_URL?: string;
  XYZICON_LICENSE_KID?: string;
  LEMONSQUEEZY_WEBHOOK_SECRET?: string;
  LEMONSQUEEZY_PRODUCT_ID?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  ALLOW_TEST_MODE?: string;
  PROCESSED_EVENTS?: KVNamespaceLike;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STRIPE_TOLERANCE_SECONDS = 300;
const processedInMemory = new Set<string>();

function b64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function verifyHmacSha256Hex(secret: string, message: string, signatureHex: string): Promise<boolean> {
  const sigBytes = hexToBytes(signatureHex);
  if (!sigBytes) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes as unknown as BufferSource,
    new TextEncoder().encode(message)
  );
}

async function verifyStripeSignature(secret: string, header: string | null, rawBody: string): Promise<boolean> {
  if (!header) return false;
  let timestamp: string | null = null;
  const v1Signatures: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=', 2).map((s) => s.trim());
    if (k === 't' && v) timestamp = v;
    if (k === 'v1' && v) v1Signatures.push(v);
  }
  if (!timestamp || v1Signatures.length === 0) return false;

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > STRIPE_TOLERANCE_SECONDS) return false;

  const signedPayload = `${timestamp}.${rawBody}`;
  for (const sig of v1Signatures) {
    if (await verifyHmacSha256Hex(secret, signedPayload, sig)) {
      return true;
    }
  }
  return false;
}

async function isDuplicateEvent(env: Env, eventKey: string): Promise<boolean> {
  if (processedInMemory.has(eventKey)) return true;
  if (env.PROCESSED_EVENTS) {
    const existing = await env.PROCESSED_EVENTS.get(eventKey);
    if (existing) {
      processedInMemory.add(eventKey);
      return true;
    }
  }
  return false;
}

async function markEventProcessed(env: Env, eventKey: string): Promise<void> {
  processedInMemory.add(eventKey);
  if (env.PROCESSED_EVENTS) {
    await env.PROCESSED_EVENTS.put(eventKey, new Date().toISOString(), { expirationTtl: 60 * 60 * 24 * 30 });
  }
}

async function mintEd25519License(email: string, pkcs8B64Url: string, kid = 'v1'): Promise<string> {
  const payload = {
    email: email.trim().toLowerCase(),
    tier: 'pro',
    issuedAt: new Date().toISOString().slice(0, 10),
    kid,
  };
  const payloadB64 = b64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const privKey = await crypto.subtle.importKey(
    'pkcs8',
    b64UrlDecode(pkcs8B64Url) as unknown as BufferSource,
    { name: 'Ed25519' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign(
    { name: 'Ed25519' },
    privKey,
    new TextEncoder().encode(payloadB64)
  );
  return `XYZPRO-${payloadB64}.${b64UrlEncode(new Uint8Array(sigBuf))}`;
}

async function sendLicenseEmail(env: Env, email: string, licenseKey: string): Promise<void> {
  if (!env.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY is not configured');
  }
  const baseUrl = (env.APP_BASE_URL || 'https://xyzicon.com').replace(/\/+$/, '');
  // Use URL hash fragment (#activate=...) so the license key is never sent to servers or Referer headers
  const unlockUrl = `${baseUrl}/studio#activate=${encodeURIComponent(licenseKey)}`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.RESEND_FROM || 'XYZ Architecture Studio <licenses@xyzicon.com>',
      to: [email],
      subject: 'Your XYZ Architect Pro License Key (1-Click Unlock)',
      html: `
        <div style="font-family: Inter, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
          <h2>Welcome to XYZ Architect Pro</h2>
          <p>Thank you for supporting xyzicon.com. Click below to unlock all Pro exporters (.pptx, 1080p .webm, .gif, 4K SVG/PNG, .drawio, .excalidraw) and all 24 blueprints immediately:</p>
          <p><a href="${unlockUrl}" style="display:inline-block;background:#38BDF8;color:#090B10;padding:12px 20px;border-radius:8px;font-weight:700;text-decoration:none;">Unlock XYZ Architect Pro →</a></p>
          <p style="margin-top:20px;font-size:12px;color:#64748B;">Or paste your offline Ed25519 license key manually at ${baseUrl}/pricing:</p>
          <pre style="background:#0F172A;color:#E2E8F0;padding:12px;border-radius:8px;word-break:break-all;font-size:11px;">${licenseKey}</pre>
        </div>
      `,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Resend API error (${res.status}): ${errText.slice(0, 200)}`);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      return new Response('XYZICON License Webhook OK', { status: 200 });
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const isLemonSqueezy = url.pathname === '/webhook/lemonsqueezy';
    const isStripe = url.pathname === '/webhook/stripe';
    if (!isLemonSqueezy && !isStripe) {
      return new Response('Not Found', { status: 404 });
    }

    const bodyText = await request.text();

    // 1. Verify cryptographic webhook signature before parsing untrusted JSON
    if (isLemonSqueezy) {
      if (!env.LEMONSQUEEZY_WEBHOOK_SECRET) {
        return new Response('Webhook secret not configured', { status: 500 });
      }
      const sig = request.headers.get('X-Signature') || request.headers.get('x-signature');
      if (!sig || !(await verifyHmacSha256Hex(env.LEMONSQUEEZY_WEBHOOK_SECRET, bodyText, sig))) {
        return new Response('Invalid signature', { status: 401 });
      }
    } else if (isStripe) {
      if (!env.STRIPE_WEBHOOK_SECRET) {
        return new Response('Webhook secret not configured', { status: 500 });
      }
      const sig = request.headers.get('Stripe-Signature') || request.headers.get('stripe-signature');
      if (!(await verifyStripeSignature(env.STRIPE_WEBHOOK_SECRET, sig, bodyText))) {
        return new Response('Invalid signature', { status: 401 });
      }
    }

    // 2. Parse JSON safely
    let body: any;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return new Response('Invalid JSON payload', { status: 400 });
    }

    // 3. Validate event type, payment status, product, and extract event ID + buyer email
    let buyerEmail: string | null = null;
    let eventKey: string | null = null;

    if (isLemonSqueezy) {
      const eventName = body?.meta?.event_name;
      if (eventName !== 'order_created') {
        return new Response('Ignored event', { status: 200 });
      }
      if (body?.meta?.test_mode === true && env.ALLOW_TEST_MODE !== 'true') {
        return new Response('Ignored test_mode order', { status: 200 });
      }
      if (body?.data?.attributes?.status !== 'paid') {
        return new Response('Ignored unpaid order', { status: 200 });
      }
      if (env.LEMONSQUEEZY_PRODUCT_ID) {
        const productId = String(body?.data?.attributes?.first_order_item?.product_id ?? '');
        if (productId !== env.LEMONSQUEEZY_PRODUCT_ID) {
          return new Response('Ignored unrelated product', { status: 200 });
        }
      }
      buyerEmail = body?.data?.attributes?.user_email ?? null;
      const rawEventId = body?.meta?.webhook_id ?? body?.data?.id;
      eventKey = rawEventId ? `ls:${rawEventId}` : null;
    } else if (isStripe) {
      if (body?.type !== 'checkout.session.completed') {
        return new Response('Ignored event', { status: 200 });
      }
      if (body?.data?.object?.payment_status !== 'paid') {
        return new Response('Ignored unpaid session', { status: 200 });
      }
      buyerEmail = body?.data?.object?.customer_details?.email ?? body?.data?.object?.customer_email ?? null;
      eventKey = body?.id ? `stripe:${body.id}` : null;
    }

    if (!buyerEmail || typeof buyerEmail !== 'string' || !EMAIL_RE.test(buyerEmail.trim())) {
      return new Response('Missing or invalid buyer email', { status: 400 });
    }

    if (!env.XYZICON_LICENSE_PRIVATE_KEY) {
      return new Response('Signing key not configured', { status: 500 });
    }

    // 4. Deduplicate retries
    if (eventKey && (await isDuplicateEvent(env, eventKey))) {
      return new Response(JSON.stringify({ ok: true, duplicate: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 5. Mint license and deliver email (never expose the key in the HTTP response)
    try {
      const normalizedEmail = buyerEmail.trim().toLowerCase();
      const licenseKey = await mintEd25519License(
        normalizedEmail,
        env.XYZICON_LICENSE_PRIVATE_KEY,
        env.XYZICON_LICENSE_KID || 'v1'
      );
      await sendLicenseEmail(env, normalizedEmail, licenseKey);
      if (eventKey) {
        await markEventProcessed(env, eventKey);
      }
      return new Response(JSON.stringify({ ok: true, email: normalizedEmail }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (err) {
      console.error('License minting or delivery failed:', err);
      return new Response('License delivery failed', { status: 502 });
    }
  },
};
