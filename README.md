# XYZ Architecture Studio (`xyzicon.com`)

**Turn cloud icons, Terraform, Bicep, Docker Compose, Mermaid, and MCP prompts into animated 2D & 3D isometric architecture slides in 30 seconds — 100% client-side.**

🌐 **Live App**: [https://xyzicon.com](https://xyzicon.com)

## What's Inside This Monorepo

| Workspace | Purpose |
| --- | --- |
| `apps/web` (`@xyzicon/web`) | Astro + React + Tailwind v4 static site: 1,700+ searchable cloud & AI icons, interactive 2D/3D XYZ Architecture Studio, 24 reference blueprints, and client-side exporters (`.pptx`, `.webm`, `.gif`, `.svg`, `.png`, `.drawio`, `.excalidraw`). |
| `packages/xyzicon-mcp` (`@xyzicon/mcp`) | Open-source Model Context Protocol (MCP) stdio server for Claude Code, Cursor, and Antigravity (`search_cloud_icons`, `generate_architecture_diagram`, `list_reference_blueprints`). |
| `workers/license-webhook` | Zero-cost Cloudflare Worker handling signed Lemon Squeezy & Stripe webhooks to mint offline Ed25519 Pro licenses and email 1-click `#activate=` links via Resend. |
| `scripts/` | Icon catalog ingestion (`ingest-vendor-packs.ts`) and Ed25519 license minting/keypair generation (`generate-license-key.ts`). |
| `stencils/` & `tools/` | Hand-drawn conceptual stencil artwork modules and QA pipeline. |
| `wwwroot/` | Source assets only: raw vendor icon packs (`icons/`), generated stencil packs (`stencils/`), and provider metadata (`data/`, from `generate-metadata.py`). Nothing here is served directly. |

## Quick Start

### Prerequisites

- Node.js **22+** (or >= 20.10)
- `pnpm` **10+**

### Local Development

```bash
pnpm install --frozen-lockfile
pnpm run sync:icons   # generates apps/web/public/icons and apps/web/public/catalog (git-ignored)
pnpm dev
```

### Typecheck, Tests & Production Build

```bash
pnpm run typecheck                  # tsc for apps/web and packages/xyzicon-mcp
pnpm --filter @xyzicon/web check    # astro check
pnpm test                           # web unit tests + node --test tools/*.test.mjs
pnpm run stencils:check             # generated stencil packs are up to date
pnpm run build
```

CI (`.github/workflows/deploy.yml`) runs all of the above before deploying to GitHub Pages.

### Syncing the Icon Catalog

```bash
pnpm run sync:icons
```

`scripts/ingest-vendor-packs.ts` writes three outputs:

- `apps/web/public/icons/<vendor>/<slug>.svg` — optimized standalone SVGs.
- `apps/web/src/data/icons/search-index.json` — the slim index (id, name, category, aliases, tags, color) that is bundled into the site for instant search.
- `apps/web/public/catalog/<vendor>.json` — per-vendor packs with full entries and inlined core SVGs, fetched lazily by `loadIconSvg` / `loadVendorCatalog` in `apps/web/src/lib/catalog`.

## Using `@xyzicon/mcp` with AI Coding Agents

Add to your `mcpServers.json` (Claude Desktop, Cursor, or Antigravity):

```json
{
  "mcpServers": {
    "xyzicon": {
      "command": "npx",
      "args": ["-y", "@xyzicon/mcp"]
    }
  }
}
```

Set `XYZICON_BASE_URL` if testing against a local or staging web instance.

## Selling Pro: launch checklist

Checkout is a Stripe Payment Link. The Cloudflare Worker in `workers/license-webhook` mints an offline Ed25519 key when Stripe reports a payment and emails it with Resend; the site verifies keys in the browser. CI refuses to deploy `main` without a checkout URL and a non-dev public key (`scripts/check-release-config.mjs`).

1. **Keys.** `pnpm run mint:license -- --init` prints a keypair. Store the private key only in the worker (`wrangler secret put XYZICON_LICENSE_PRIVATE_KEY`) and a password manager; put the public key in the GitHub variable `PUBLIC_LICENSE_PUBKEY`.
2. **Email.** Verify `xyzicon.com` in Resend (SPF/DKIM), make sure `support@xyzicon.com` receives mail, then `wrangler secret put RESEND_API_KEY`.
3. **Worker.** In `workers/license-webhook`: `npx wrangler deploy`. The `LICENSE_KV` namespace id is already in `wrangler.toml`.
4. **Stripe webhook.** Add an endpoint `https://<worker>/webhook/stripe` for `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `charge.refunded`, then `wrangler secret put STRIPE_WEBHOOK_SECRET` with its signing secret. Set `STRIPE_PAYMENT_LINK_IDS` in `wrangler.toml` to your Pro Payment Link's `plink_...` id so other products on the account never mint Pro keys.
5. **Stripe Payment Link.** Set *After payment → Redirect* to `https://xyzicon.com/thanks`, turn on email receipts (Settings → Customer emails), and require the customer's email.
6. **GitHub variables.** `PUBLIC_CHECKOUT_URL` (the Payment Link), `PUBLIC_LICENSE_PUBKEY`, and `PUBLIC_LICENSE_API_URL` (the worker URL, enables "Resend my key" and refund revocation). Re-run the deploy workflow.
7. **Test purchase.** In Stripe test mode (or a live purchase you refund), check the email arrives, the unlock link activates Pro, `/pricing` → "Resend my key" works, and a full refund revokes the key within a day.

Lemon Squeezy is also supported (`/webhook/lemonsqueezy`, events `order_created` + `order_refunded`, secret `LEMONSQUEEZY_WEBHOOK_SECRET`). Run `pnpm run test:worker` for the worker's unit tests. To hand-mint a customer key: `XYZICON_LICENSE_PRIVATE_KEY=... PUBLIC_LICENSE_PUBKEY=... pnpm run mint:license -- --email buyer@example.com`.

Commercial details (seller, ABN, refund window, support address, price) live in `apps/web/src/lib/site.ts` and feed `/pricing`, `/terms`, `/privacy`, `/refunds` and `/thanks`.

## License & Disclaimer

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details. Cloud vendor icons belong to their respective trademark holders and are redistributed for architecture diagramming convenience.

## Contact

Support: support@xyzicon.com • Operated by Datachain Consulting Pty Ltd (ABN 31 639 915 781), Sydney, Australia
Project Link: [https://github.com/mjtpena/xyzicon](https://github.com/mjtpena/xyzicon)
