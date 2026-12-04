/**
 * Zero-cost Cloudflare Worker for automated $49 XYZ Architect Pro license minting.
 *
 * Routes:
 *  - POST /webhook/lemonsqueezy  Lemon Squeezy `order_created` (mint) and `order_refunded` (revoke)
 *  - POST /webhook/stripe        Stripe `checkout.session.completed` (mint) and `charge.refunded` (revoke)
 *  - POST /resend                Self-service lost-key recovery: re-emails the key for a purchase email
 *  - GET  /revocations           Public list of SHA-256 fingerprints of refunded license keys
 *  - GET  /health
 *
 * Required Environment Secrets (set via `wrangler secret put`):
 *  - XYZICON_LICENSE_PRIVATE_KEY  (PKCS8 base64url Ed25519 private key from `pnpm mint:license -- --init`)
 *  - LEMONSQUEEZY_WEBHOOK_SECRET  (Required for /webhook/lemonsqueezy HMAC-SHA256 X-Signature verification)
 *  - STRIPE_WEBHOOK_SECRET        (Required for /webhook/stripe Stripe-Signature verification)
 *  - RESEND_API_KEY               (Sends branded receipt + 1-click unlock link to buyer)
 *
 * KV namespace binding `LICENSE_KV` (strongly recommended): stores processed webhook events, one
 * record per buyer email (issue date, key fingerprints, orders) and the revocation list. Without it,
 * minting still works but refunds, recovery and cross-isolate idempotency are disabled.
 *
 * Optional Environment Variables:
 *  - RESEND_FROM                  (Sender address)
 *  - APP_BASE_URL                 (Defaults to https://xyzicon.com)
 *  - ALLOWED_ORIGINS              (Comma-separated origins allowed to call /resend; defaults to APP_BASE_URL)
 *  - XYZICON_LICENSE_KID          (Key ID for rotation, defaults to "v1")
 *  - LEMONSQUEEZY_PRODUCT_ID      (Optional: restrict minting to a specific Lemon Squeezy product ID)
 *  - STRIPE_PAYMENT_LINK_IDS      (Optional, comma-separated `plink_...` ids: only checkouts from these links mint keys)
 *  - ALLOW_TEST_MODE              (Set "true" only in staging to accept Lemon Squeezy test_mode orders)
 */

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface Env {
  XYZICON_LICENSE_PRIVATE_KEY: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  APP_BASE_URL?: string;
  ALLOWED_ORIGINS?: string;
  SUPPORT_EMAIL?: string;
  XYZICON_LICENSE_KID?: string;
  LEMONSQUEEZY_WEBHOOK_SECRET?: string;
  LEMONSQUEEZY_PRODUCT_ID?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PAYMENT_LINK_IDS?: string;
  ALLOW_TEST_MODE?: string;
  LICENSE_KV?: KVNamespaceLike;
}

/** One record per buyer email. Keys are re-derivable: Ed25519 signing is deterministic. */
export interface LicenseRecord {
  email: string;
  issuedAt: string;
  kid: string;
  /** SHA-256 hex of every license key string issued to this email. */
  fingerprints: string[];
  /** Order reference (`ls:<orderId>` / `stripe:<paymentIntent>`) → status. */
  orders: Record<string, 'active' | 'refunded'>;
  /**
   * Order reference → ISO time the license email was accepted by Resend. An active order without an
   * entry here was paid but not yet delivered (the provider retries; `/resend` also works for it).
   */
  delivered?: Record<string, string>;
  updatedAt: string;
}

interface RevocationList {
  fingerprints: string[];
  updatedAt: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STRIPE_TOLERANCE_SECONDS = 300;
const EVENT_TTL_SECONDS = 60 * 60 * 24 * 30;
const RESEND_EMAIL_COOLDOWN_SECONDS = 15 * 60;
const RESEND_IP_WINDOW_SECONDS = 60 * 60;
const RESEND_IP_MAX = 10;
const REVOKED_KEY = 'revoked';
const processedInMemory = new Set<string>();

/** Test hook: clears the per-isolate idempotency cache. */
export function __resetMemoryForTests(): void {
  processedInMemory.clear();
}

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

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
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

// ---------------------------------------------------------------------------
// KV helpers
// ---------------------------------------------------------------------------

async function kvGetJson<T>(env: Env, key: string): Promise<T | null> {
  if (!env.LICENSE_KV) return null;
  const raw = await env.LICENSE_KV.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function kvPutJson(env: Env, key: string, value: unknown, ttl?: number): Promise<void> {
  if (!env.LICENSE_KV) return;
  await env.LICENSE_KV.put(key, JSON.stringify(value), ttl ? { expirationTtl: ttl } : undefined);
}

async function isDuplicateEvent(env: Env, eventKey: string): Promise<boolean> {
  if (processedInMemory.has(eventKey)) return true;
  if (env.LICENSE_KV && (await env.LICENSE_KV.get(`evt:${eventKey}`))) {
    processedInMemory.add(eventKey);
    return true;
  }
  return false;
}

async function markEventProcessed(env: Env, eventKey: string): Promise<void> {
  processedInMemory.add(eventKey);
  if (env.LICENSE_KV) {
    await env.LICENSE_KV.put(`evt:${eventKey}`, new Date().toISOString(), { expirationTtl: EVENT_TTL_SECONDS });
  }
}

function licenseRecordKey(email: string): string {
  return `lic:${email}`;
}

function orderIndexKey(orderRef: string): string {
  return `ord:${orderRef}`;
}

async function unrevokeFingerprints(env: Env, fingerprints: string[]): Promise<void> {
  const list = await kvGetJson<RevocationList>(env, REVOKED_KEY);
  if (!list || !fingerprints.some((fp) => list.fingerprints.includes(fp))) return;
  const drop = new Set(fingerprints);
  await kvPutJson(env, REVOKED_KEY, {
    fingerprints: list.fingerprints.filter((fp) => !drop.has(fp)),
    updatedAt: new Date().toISOString(),
  });
}

async function revokeFingerprints(env: Env, fingerprints: string[]): Promise<void> {
  const list = (await kvGetJson<RevocationList>(env, REVOKED_KEY)) ?? { fingerprints: [], updatedAt: '' };
  const set = new Set(list.fingerprints);
  for (const fp of fingerprints) set.add(fp);
  await kvPutJson(env, REVOKED_KEY, { fingerprints: [...set].sort(), updatedAt: new Date().toISOString() });
}

// ---------------------------------------------------------------------------
// Minting & email
// ---------------------------------------------------------------------------

export async function mintEd25519License(
  email: string,
  pkcs8B64Url: string,
  kid = 'v1',
  issuedAt = new Date().toISOString().slice(0, 10)
): Promise<string> {
  const payload = {
    email: email.trim().toLowerCase(),
    tier: 'pro',
    issuedAt,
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

async function sendLicenseEmail(
  env: Env,
  email: string,
  licenseKey: string,
  opts: { recovery?: boolean } = {}
): Promise<void> {
  if (!env.RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY is not configured');
  }
  const baseUrl = (env.APP_BASE_URL || 'https://xyzicon.com').replace(/\/+$/, '');
  // Use URL hash fragment (#activate=...) so the license key is never sent to servers or Referer headers
  const unlockUrl = `${baseUrl}/studio#activate=${encodeURIComponent(licenseKey)}`;
  const intro = opts.recovery
    ? '<p>You asked us to resend your XYZ Architect Pro license. Click below to unlock Pro in this browser:</p>'
    : '<p>Thank you for supporting xyzicon.com. Click below to unlock all Pro exports (.pptx, .webm, .gif, 4K PNG, SVG, .drawio, .excalidraw) and every Pro blueprint immediately:</p>';
  const supportEmail = env.SUPPORT_EMAIL || 'support@xyzicon.com';
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.RESEND_FROM || 'XYZ Architecture Studio <licenses@xyzicon.com>',
      to: [email],
      reply_to: supportEmail,
      subject: opts.recovery
        ? 'Your XYZ Architect Pro License Key (resent)'
        : 'Your XYZ Architect Pro License Key (1-Click Unlock)',
      html: `
        <div style="font-family: Inter, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
          <h2>${opts.recovery ? 'Your XYZ Architect Pro license' : 'Welcome to XYZ Architect Pro'}</h2>
          ${intro}
          <p><a href="${unlockUrl}" style="display:inline-block;background:#38BDF8;color:#090B10;padding:12px 20px;border-radius:8px;font-weight:700;text-decoration:none;">Unlock XYZ Architect Pro →</a></p>
          <p style="margin-top:20px;font-size:12px;color:#64748B;">Or paste your offline Ed25519 license key manually at ${baseUrl}/pricing:</p>
          <pre style="background:#0F172A;color:#E2E8F0;padding:12px;border-radius:8px;word-break:break-all;font-size:11px;">${licenseKey}</pre>
          <p style="margin-top:20px;font-size:12px;color:#64748B;">Your license is for one person on any of their devices and includes commercial use and future updates (<a href="${baseUrl}/terms">terms</a>). Not happy? Reply within 14 days for a full refund (<a href="${baseUrl}/refunds">refund policy</a>).</p>
          <p style="font-size:12px;color:#64748B;">Lost this email later? Request it again at ${baseUrl}/pricing, or reply to this message to reach ${supportEmail}.</p>
        </div>
      `,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Resend API error (${res.status}): ${errText.slice(0, 200)}`);
  }
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

async function handlePaidOrder(env: Env, orderRef: string, eventKey: string, rawEmail: string): Promise<Response> {
  if (!env.XYZICON_LICENSE_PRIVATE_KEY) {
    return new Response('Signing key not configured', { status: 500 });
  }
  const email = rawEmail.trim().toLowerCase();

  if (await isDuplicateEvent(env, eventKey)) {
    return json({ ok: true, duplicate: true });
  }
  const existing = await kvGetJson<LicenseRecord>(env, licenseRecordKey(email));
  // Records written before `delivered` existed were only ever saved after a successful send.
  if (existing?.orders[orderRef] === 'active' && (!existing.delivered || existing.delivered[orderRef])) {
    processedInMemory.add(eventKey);
    return json({ ok: true, duplicate: true });
  }
  if (existing?.orders[orderRef] === 'refunded') {
    // A late retry of a purchase that has since been refunded: never re-issue.
    await markEventProcessed(env, eventKey);
    return json({ ok: true, ignored: 'refunded' });
  }

  const kid = env.XYZICON_LICENSE_KID || 'v1';
  const issuedAt = new Date().toISOString().slice(0, 10);
  let licenseKey: string;
  try {
    licenseKey = await mintEd25519License(email, env.XYZICON_LICENSE_PRIVATE_KEY, kid, issuedAt);
  } catch (err) {
    console.error(`License minting failed for order ${orderRef}:`, err);
    return new Response('License minting failed', { status: 500 });
  }

  // Record the paid order BEFORE emailing, so a purchase is never lost when delivery fails:
  // the provider retries the webhook, `/resend` can deliver it, and refunds can still revoke it.
  let record: LicenseRecord | null = null;
  if (env.LICENSE_KV) {
    const fp = await sha256Hex(licenseKey);
    record = existing ?? { email, issuedAt, kid, fingerprints: [], orders: {}, delivered: {}, updatedAt: '' };
    record.delivered ??= {};
    record.issuedAt = issuedAt;
    record.kid = kid;
    if (!record.fingerprints.includes(fp)) record.fingerprints.push(fp);
    record.orders[orderRef] = 'active';
    record.updatedAt = new Date().toISOString();
    await kvPutJson(env, licenseRecordKey(email), record);
    await env.LICENSE_KV.put(orderIndexKey(orderRef), email);
    // Same email + same day re-derives the same key, which may be on the list from an earlier refund.
    await unrevokeFingerprints(env, [fp]);
  }

  try {
    await sendLicenseEmail(env, email, licenseKey);
  } catch (err) {
    console.error(`License delivery FAILED for order ${orderRef} (${email}); recorded as undelivered:`, err);
    return new Response('License delivery failed', { status: 502 });
  }

  if (record) {
    record.delivered![orderRef] = new Date().toISOString();
    record.updatedAt = new Date().toISOString();
    await kvPutJson(env, licenseRecordKey(email), record);
  }
  await markEventProcessed(env, eventKey);
  return json({ ok: true });
}

async function handleRefund(env: Env, orderRef: string, eventKey: string, fallbackEmail: unknown): Promise<Response> {
  if (!env.LICENSE_KV) {
    console.warn(`Refund for ${orderRef} ignored: LICENSE_KV is not bound, so keys cannot be revoked.`);
    return json({ ok: true, revoked: false, reason: 'kv_not_configured' });
  }
  if (await isDuplicateEvent(env, eventKey)) {
    return json({ ok: true, duplicate: true });
  }

  const indexed = await env.LICENSE_KV.get(orderIndexKey(orderRef));
  const email =
    indexed ?? (typeof fallbackEmail === 'string' && fallbackEmail ? fallbackEmail.trim().toLowerCase() : null);
  const record = email ? await kvGetJson<LicenseRecord>(env, licenseRecordKey(email)) : null;
  if (!record) {
    console.warn(`Refund for ${orderRef}: no license record found.`);
    await markEventProcessed(env, eventKey);
    return json({ ok: true, revoked: false, reason: 'no_record' });
  }

  record.orders[orderRef] = 'refunded';
  record.updatedAt = new Date().toISOString();
  const stillActive = Object.values(record.orders).some((s) => s === 'active');
  await kvPutJson(env, licenseRecordKey(record.email), record);
  if (!stillActive) {
    await revokeFingerprints(env, record.fingerprints);
  }
  await markEventProcessed(env, eventKey);
  return json({ ok: true, revoked: !stillActive });
}

function corsHeadersFor(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || env.APP_BASE_URL || 'https://xyzicon.com')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (!origin || !allowed.includes(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const RESEND_GENERIC_MESSAGE =
  'If a Pro license exists for that email, it is on its way. Check your inbox (and spam folder) in a few minutes.';

async function handleResend(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
  const cors = corsHeadersFor(request, env);
  let email: string | null = null;
  try {
    const body = (await request.json()) as { email?: unknown };
    if (typeof body?.email === 'string') email = body.email.trim().toLowerCase();
  } catch {
    // fall through to validation error
  }
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return json({ ok: false, error: 'Please enter a valid email address.' }, 400, cors);
  }
  if (!env.LICENSE_KV) {
    return json({ ok: false, error: 'Self-service recovery is not available right now.' }, 503, cors);
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipKey = `rl:resend:ip:${ip}`;
  const ipCount = Number((await env.LICENSE_KV.get(ipKey)) || '0');
  if (ipCount >= RESEND_IP_MAX) {
    return json({ ok: false, error: 'Too many requests. Please try again later.' }, 429, cors);
  }
  await env.LICENSE_KV.put(ipKey, String(ipCount + 1), { expirationTtl: RESEND_IP_WINDOW_SECONDS });

  const emailKey = `rl:resend:email:${await sha256Hex(email)}`;
  if (await env.LICENSE_KV.get(emailKey)) {
    return json({ ok: true, message: RESEND_GENERIC_MESSAGE }, 202, cors);
  }
  await env.LICENSE_KV.put(emailKey, '1', { expirationTtl: RESEND_EMAIL_COOLDOWN_SECONDS });

  const deliver = async () => {
    const record = await kvGetJson<LicenseRecord>(env, licenseRecordKey(email!));
    if (!record || !Object.values(record.orders).some((s) => s === 'active')) return;
    if (!env.XYZICON_LICENSE_PRIVATE_KEY) return;
    const kid = env.XYZICON_LICENSE_KID || 'v1';
    // Deterministic Ed25519: same email + issuedAt + kid reproduces the original key.
    const licenseKey = await mintEd25519License(record.email, env.XYZICON_LICENSE_PRIVATE_KEY, kid, record.issuedAt);
    const fp = await sha256Hex(licenseKey);
    if (!record.fingerprints.includes(fp)) {
      record.fingerprints.push(fp);
      record.kid = kid;
      record.updatedAt = new Date().toISOString();
      await kvPutJson(env, licenseRecordKey(record.email), record);
    }
    await sendLicenseEmail(env, record.email, licenseKey, { recovery: true });
  };
  const task = deliver().catch((err) => console.error('License resend failed:', err));
  // Respond identically whether or not a license exists; deliver in the background when possible.
  if (ctx) ctx.waitUntil(task);
  else await task;

  return json({ ok: true, message: RESEND_GENERIC_MESSAGE }, 202, cors);
}

async function handleRevocations(env: Env): Promise<Response> {
  const list = (await kvGetJson<RevocationList>(env, REVOKED_KEY)) ?? { fingerprints: [], updatedAt: '' };
  return json(list, 200, {
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=3600',
  });
}

async function handleWebhook(request: Request, env: Env, provider: 'lemonsqueezy' | 'stripe'): Promise<Response> {
  const bodyText = await request.text();

  // 1. Verify cryptographic webhook signature before parsing untrusted JSON
  if (provider === 'lemonsqueezy') {
    if (!env.LEMONSQUEEZY_WEBHOOK_SECRET) {
      return new Response('Webhook secret not configured', { status: 500 });
    }
    const sig = request.headers.get('X-Signature');
    if (!sig || !(await verifyHmacSha256Hex(env.LEMONSQUEEZY_WEBHOOK_SECRET, bodyText, sig))) {
      return new Response('Invalid signature', { status: 401 });
    }
  } else {
    if (!env.STRIPE_WEBHOOK_SECRET) {
      return new Response('Webhook secret not configured', { status: 500 });
    }
    const sig = request.headers.get('Stripe-Signature');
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

  // 3. Route by event type
  if (provider === 'lemonsqueezy') {
    const eventName = body?.meta?.event_name;
    if (eventName !== 'order_created' && eventName !== 'order_refunded') {
      return new Response('Ignored event', { status: 200 });
    }
    if (body?.meta?.test_mode === true && env.ALLOW_TEST_MODE !== 'true') {
      return new Response('Ignored test_mode order', { status: 200 });
    }
    const attrs = body?.data?.attributes ?? {};
    if (env.LEMONSQUEEZY_PRODUCT_ID) {
      const productId = String(attrs.first_order_item?.product_id ?? '');
      if (productId !== env.LEMONSQUEEZY_PRODUCT_ID) {
        return new Response('Ignored unrelated product', { status: 200 });
      }
    }
    const orderId = body?.data?.id;
    if (!orderId) return new Response('Missing order id', { status: 400 });
    const orderRef = `ls:${orderId}`;
    // `meta.webhook_id` is not a per-delivery id, so dedupe on event name + order id.
    const eventKey = `ls:${eventName}:${orderId}`;

    if (eventName === 'order_refunded') {
      // Lemon Squeezy sends `order_refunded` for full and partial refunds; only revoke on full.
      if (attrs.refunded !== true && attrs.status !== 'refunded') {
        return new Response('Ignored partial refund', { status: 200 });
      }
      return handleRefund(env, orderRef, eventKey, attrs.user_email);
    }

    if (attrs.status !== 'paid') {
      return new Response('Ignored unpaid order', { status: 200 });
    }
    const email = attrs.user_email;
    if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
      return new Response('Missing or invalid buyer email', { status: 400 });
    }
    return handlePaidOrder(env, orderRef, eventKey, email);
  }

  // Stripe
  const obj = body?.data?.object ?? {};
  if (!body?.id) return new Response('Missing event id', { status: 400 });
  const eventKey = `stripe:${body.id}`;

  if (body.type === 'charge.refunded') {
    if (obj.refunded !== true) {
      return new Response('Ignored partial refund', { status: 200 });
    }
    if (!obj.payment_intent) return new Response('Ignored refund without payment_intent', { status: 200 });
    return handleRefund(env, `stripe:${obj.payment_intent}`, eventKey, obj.billing_details?.email ?? obj.receipt_email);
  }

  if (body.type !== 'checkout.session.completed' && body.type !== 'checkout.session.async_payment_succeeded') {
    return new Response('Ignored event', { status: 200 });
  }
  const allowedLinks = (env.STRIPE_PAYMENT_LINK_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowedLinks.length > 0 && !allowedLinks.includes(String(obj.payment_link ?? ''))) {
    return new Response('Ignored checkout for another product', { status: 200 });
  }
  // `paid`: card and other instant methods. `no_payment_required`: 100%-off promotion codes.
  // Delayed methods (bank debits) complete as `unpaid`, then send `async_payment_succeeded`.
  if (obj.payment_status !== 'paid' && obj.payment_status !== 'no_payment_required') {
    return new Response('Ignored unpaid session (awaiting async payment)', { status: 200 });
  }
  const email = obj.customer_details?.email ?? obj.customer_email;
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
    return new Response('Missing or invalid buyer email', { status: 400 });
  }
  return handlePaidOrder(env, `stripe:${obj.payment_intent ?? obj.id}`, eventKey, email);
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'GET' && (path === '/' || path === '/health')) {
      return new Response('XYZICON License Webhook OK', { status: 200 });
    }
    if (request.method === 'GET' && path === '/revocations') {
      return handleRevocations(env);
    }
    if (path === '/resend') {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeadersFor(request, env) });
      }
      if (request.method === 'POST') return handleResend(request, env, ctx);
      return new Response('Method Not Allowed', { status: 405 });
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }
    if (path === '/webhook/lemonsqueezy') return handleWebhook(request, env, 'lemonsqueezy');
    if (path === '/webhook/stripe') return handleWebhook(request, env, 'stripe');
    return new Response('Not Found', { status: 404 });
  },
};
