import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { __resetMemoryForTests, sha256Hex, type Env, type KVNamespaceLike, type LicenseRecord } from '../src/index.ts';

class MemoryKV implements KVNamespaceLike {
  store = new Map<string, string>();
  async get(key: string) {
    return this.store.get(key) ?? null;
  }
  async put(key: string, value: string) {
    this.store.set(key, value);
  }
}

const LS_SECRET = 'ls-test-secret';
const STRIPE_SECRET = 'whsec_test';
let sentEmails: { to: string; subject: string; html: string }[] = [];
const realFetch = globalThis.fetch;
let privateKey = '';

function b64url(bytes: ArrayBuffer): string {
  return Buffer.from(bytes).toString('base64url');
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Buffer.from(sig).toString('hex');
}

function makeEnv(kv: KVNamespaceLike | null = new MemoryKV()): Env {
  return {
    XYZICON_LICENSE_PRIVATE_KEY: privateKey,
    RESEND_API_KEY: 're_test',
    APP_BASE_URL: 'https://xyzicon.com',
    LEMONSQUEEZY_WEBHOOK_SECRET: LS_SECRET,
    STRIPE_WEBHOOK_SECRET: STRIPE_SECRET,
    LICENSE_KV: kv ?? undefined,
  };
}

async function lsRequest(payload: unknown, secret = LS_SECRET): Promise<Request> {
  const body = JSON.stringify(payload);
  return new Request('https://worker.test/webhook/lemonsqueezy', {
    method: 'POST',
    headers: { 'X-Signature': await hmacHex(secret, body), 'Content-Type': 'application/json' },
    body,
  });
}

async function stripeRequest(payload: unknown, tsOffset = 0): Promise<Request> {
  const body = JSON.stringify(payload);
  const t = Math.floor(Date.now() / 1000) + tsOffset;
  const sig = await hmacHex(STRIPE_SECRET, `${t}.${body}`);
  return new Request('https://worker.test/webhook/stripe', {
    method: 'POST',
    headers: { 'Stripe-Signature': `t=${t},v1=${sig}` },
    body,
  });
}

function lsOrder(orderId: string, email: string, event = 'order_created', attrs: Record<string, unknown> = {}) {
  return {
    // Same webhook_id on every delivery: must not be used as the dedupe key.
    meta: { event_name: event, webhook_id: 'wh_config_1', test_mode: false },
    data: { type: 'orders', id: orderId, attributes: { status: 'paid', user_email: email, ...attrs } },
  };
}

function lastKeyFromEmail(): string {
  const html = sentEmails.at(-1)!.html;
  const m = html.match(/XYZPRO-[A-Za-z0-9_.-]+/);
  assert.ok(m, 'license key in email');
  return m[0];
}

beforeEach(async () => {
  __resetMemoryForTests();
  sentEmails = [];
  if (!privateKey) {
    const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    privateKey = b64url(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).startsWith('https://api.resend.com/')) {
      const parsed = JSON.parse(String(init?.body));
      sentEmails.push({ to: parsed.to[0], subject: parsed.subject, html: parsed.html });
      return new Response('{"id":"em_1"}', { status: 200 });
    }
    throw new Error(`Unexpected fetch ${String(input)}`);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test('rejects bad Lemon Squeezy signature', async () => {
  const res = await worker.fetch(await lsRequest(lsOrder('1', 'a@b.co'), 'wrong'), makeEnv());
  assert.equal(res.status, 401);
  assert.equal(sentEmails.length, 0);
});

test('two different Lemon Squeezy orders with the same webhook_id both get keys', async () => {
  const env = makeEnv();
  const r1 = await worker.fetch(await lsRequest(lsOrder('1001', 'first@buyer.com')), env);
  const r2 = await worker.fetch(await lsRequest(lsOrder('1002', 'second@buyer.com')), env);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.deepEqual(sentEmails.map((e) => e.to), ['first@buyer.com', 'second@buyer.com']);
  // Response must not echo the buyer email
  assert.ok(!(await r2.text()).includes('second@buyer.com'));
});

test('replayed order delivery is deduplicated across isolates via KV', async () => {
  const env = makeEnv();
  await worker.fetch(await lsRequest(lsOrder('2001', 'dup@buyer.com')), env);
  __resetMemoryForTests(); // simulate a different isolate
  const res = await worker.fetch(await lsRequest(lsOrder('2001', 'dup@buyer.com')), env);
  assert.deepEqual(await res.json(), { ok: true, duplicate: true });
  assert.equal(sentEmails.length, 1);
});

test('full Lemon Squeezy refund revokes the key; partial refund does not', async () => {
  const env = makeEnv();
  await worker.fetch(await lsRequest(lsOrder('3001', 'refund@buyer.com')), env);
  const key = lastKeyFromEmail();

  const partial = await worker.fetch(
    await lsRequest(lsOrder('3001', 'refund@buyer.com', 'order_refunded', { status: 'partial_refund', refunded: false })),
    env
  );
  assert.equal(await partial.text(), 'Ignored partial refund');

  const full = await worker.fetch(
    await lsRequest(lsOrder('3001', 'refund@buyer.com', 'order_refunded', { status: 'refunded', refunded: true })),
    env
  );
  assert.equal(full.status, 200);
  assert.equal((await full.json()).revoked, true);

  const list = await (await worker.fetch(new Request('https://worker.test/revocations'), env)).json();
  assert.ok(list.fingerprints.includes(await sha256Hex(key)));
});

test('Stripe checkout then full charge refund revokes via payment_intent', async () => {
  const env = makeEnv();
  const ok = await worker.fetch(
    await stripeRequest({
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_1', payment_intent: 'pi_1', payment_status: 'paid', customer_details: { email: 'S@Buyer.com' } } },
    }),
    env
  );
  assert.equal(ok.status, 200);
  const key = lastKeyFromEmail();
  const refund = await worker.fetch(
    await stripeRequest({ id: 'evt_2', type: 'charge.refunded', data: { object: { refunded: true, payment_intent: 'pi_1' } } }),
    env
  );
  assert.equal((await refund.json()).revoked, true);
  const list = await (await worker.fetch(new Request('https://worker.test/revocations'), env)).json();
  assert.deepEqual(list.fingerprints, [await sha256Hex(key)]);
});

test('Stripe signature outside tolerance is rejected', async () => {
  const res = await worker.fetch(
    await stripeRequest({ id: 'evt_old', type: 'checkout.session.completed', data: { object: {} } }, -3600),
    makeEnv()
  );
  assert.equal(res.status, 401);
});

test('resend re-delivers the identical key, answers generically, and rate-limits', async () => {
  const env = makeEnv();
  await worker.fetch(await lsRequest(lsOrder('4001', 'lost@buyer.com')), env);
  const original = lastKeyFromEmail();

  const resend = (email: string, ip = '1.2.3.4') =>
    worker.fetch(
      new Request('https://worker.test/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://xyzicon.com', 'CF-Connecting-IP': ip },
        body: JSON.stringify({ email }),
      }),
      env
    );

  const found = await resend('Lost@Buyer.com');
  assert.equal(found.status, 202);
  assert.equal(found.headers.get('Access-Control-Allow-Origin'), 'https://xyzicon.com');
  assert.equal(sentEmails.length, 2);
  assert.match(sentEmails[1].subject, /resent/);
  assert.equal(lastKeyFromEmail(), original);

  const unknown = await resend('nobody@buyer.com');
  assert.equal(unknown.status, 202);
  assert.deepEqual(await unknown.json(), await (await resend('someone@else.com')).json());
  assert.equal(sentEmails.length, 2);

  // Per-email cooldown: no second email
  await resend('lost@buyer.com');
  assert.equal(sentEmails.length, 2);

  // Per-IP limit
  let last: Response | undefined;
  for (let i = 0; i < 12; i++) last = await resend(`x${i}@spam.com`, '9.9.9.9');
  assert.equal(last!.status, 429);

  assert.equal((await resend('not-an-email')).status, 400);
});

test('resend does not deliver refunded licenses', async () => {
  const env = makeEnv();
  await worker.fetch(await lsRequest(lsOrder('5001', 'gone@buyer.com')), env);
  await worker.fetch(await lsRequest(lsOrder('5001', 'gone@buyer.com', 'order_refunded', { refunded: true })), env);
  const before = sentEmails.length;
  await worker.fetch(
    new Request('https://worker.test/resend', { method: 'POST', body: JSON.stringify({ email: 'gone@buyer.com' }) }),
    env
  );
  assert.equal(sentEmails.length, before);
  const rec = JSON.parse((await env.LICENSE_KV!.get('lic:gone@buyer.com'))!) as LicenseRecord;
  assert.equal(rec.orders['ls:5001'], 'refunded');
});

test('without KV, minting still works and refunds are reported as not revoked', async () => {
  const env = makeEnv(null);
  const res = await worker.fetch(await lsRequest(lsOrder('6001', 'nokv@buyer.com')), env);
  assert.equal(res.status, 200);
  assert.equal(sentEmails.length, 1);
  const refund = await worker.fetch(await lsRequest(lsOrder('6001', 'nokv@buyer.com', 'order_refunded', { refunded: true })), env);
  assert.equal((await refund.json()).reason, 'kv_not_configured');
});
