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

## Pro Licensing (Offline Ed25519)

Generate a production Ed25519 keypair:

```bash
pnpm run mint:license -- --init
```

- Set `PUBLIC_LICENSE_PUBKEY`, `PUBLIC_CHECKOUT_URL` and `PUBLIC_LICENSE_API_URL` (the deployed worker's URL, e.g. `https://xyzicon-license-webhook.<account>.workers.dev`) in GitHub Actions repository variables for `apps/web`.
- Set `XYZICON_LICENSE_PRIVATE_KEY`, `LEMONSQUEEZY_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_SECRET`, and `RESEND_API_KEY` via `wrangler secret put` in `workers/license-webhook`.
- Create the KV namespace (`npx wrangler kv namespace create LICENSE_KV`) and paste its id into `workers/license-webhook/wrangler.toml`.
- Enable webhook events: Lemon Squeezy `order_created` + `order_refunded`; Stripe `checkout.session.completed` + `charge.refunded`.

The worker also serves `POST /resend` (lost-key recovery, used by the form on `/pricing`) and `GET /revocations` (SHA-256 fingerprints of fully refunded keys). The web app checks that list at most once a day and keeps working offline if the worker is unreachable. Run `pnpm run test:worker` for the worker's unit tests.

## License & Disclaimer

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details. Cloud vendor icons belong to their respective trademark holders and are redistributed for architecture diagramming convenience.

## Contact

Michael John Peña — michael.pena@playtimesolutions.com.au
Project Link: [https://github.com/mjtpena/xyzicon](https://github.com/mjtpena/xyzicon)
