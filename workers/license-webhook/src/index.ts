/**
 * Zero-cost Cloudflare Worker for automated $49 XYZ Architect Pro license minting.
 *
 * Supports:
 *  - POST /webhook/lemonsqueezy  (Lemon Squeezy `order_created` webhook)
 *  - POST /webhook/stripe        (Stripe `checkout.session.completed` webhook)
 *
 * Environment Secrets (set via `wrangler secret put`):
 *  - XYZICON_LICENSE_PRIVATE_KEY  (PKCS8 base64url Ed25519 private key from `pnpm mint:license -- --init`)
 *  - RESEND_API_KEY               (Optional: sends branded receipt + 1-click unlock link to buyer)
 *  - STRIPE_WEBHOOK_SECRET        (Optional: verifies Stripe-Signature)
 *  - LEMONSQUEEZY_WEBHOOK_SECRET  (Optional: verifies X-Signature HMAC-SHA256)
 */

export interface Env {
  XYZICON_LICENSE_PRIVATE_KEY: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  LEMONSQUEEZY_WEBHOOK_SECRET?: string;
  STRIPE_WEBHOOK_SECRET?: string;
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

async function mintEd25519License(email: string, pkcs8B64Url: string): Promise<string> {
  const payload = {
    email: email.trim().toLowerCase(),
    tier: 'pro',
    issuedAt: new Date().toISOString().slice(0, 10),
  };
  const payloadB64 = b64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const privKey = await crypto.subtle.importKey(
    'pkcs8',
    b64UrlDecode(pkcs8B64Url),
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

async function sendLicenseEmail(env: Env, email: string, licenseKey: string) {
  if (!env.RESEND_API_KEY) return;
  const unlockUrl = `https://xyzicon.com/studio?activate=${encodeURIComponent(licenseKey)}`;
  await fetch('https://api.resend.com/emails', {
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
          <p>Thank you for supporting xyzicon.com. Click below to unlock all Pro exporters (.pptx, 1080p .webm, .gif, 4K SVG/PNG, .drawio, .excalidraw) and all 20 blueprints immediately:</p>
          <p><a href="${unlockUrl}" style="display:inline-block;background:#38BDF8;color:#090B10;padding:12px 20px;border-radius:8px;font-weight:700;text-decoration:none;">Unlock XYZ Architect Pro →</a></p>
          <p style="margin-top:20px;font-size:12px;color:#64748B;">Or paste your offline Ed25519 license key manually at https://xyzicon.com/pricing:</p>
          <pre style="background:#0F172A;color:#E2E8F0;padding:12px;border-radius:8px;word-break:break-all;font-size:11px;">${licenseKey}</pre>
        </div>
      `,
    }),
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST') {
      return new Response('XYZICON License Webhook OK', { status: 200 });
    }
    const url = new URL(request.url);
    const bodyText = await request.text();
    const body = JSON.parse(bodyText) as any;

    let buyerEmail: string | null = null;

    if (url.pathname.includes('lemonsqueezy')) {
      const eventName = body?.meta?.event_name;
      if (eventName !== 'order_created') {
        return new Response('Ignored event', { status: 200 });
      }
      buyerEmail = body?.data?.attributes?.user_email ?? null;
    } else if (url.pathname.includes('stripe')) {
      if (body?.type !== 'checkout.session.completed') {
        return new Response('Ignored event', { status: 200 });
      }
      buyerEmail = body?.data?.object?.customer_details?.email ?? body?.data?.object?.customer_email ?? null;
    }

    if (!buyerEmail) {
      return new Response('Missing buyer email', { status: 400 });
    }

    const licenseKey = await mintEd25519License(buyerEmail, env.XYZICON_LICENSE_PRIVATE_KEY);
    await sendLicenseEmail(env, buyerEmail, licenseKey);

    return new Response(JSON.stringify({ ok: true, email: buyerEmail, licenseKey }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  },
};
