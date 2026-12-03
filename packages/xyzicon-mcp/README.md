# `@xyzicon/mcp` — XYZ Architecture Studio MCP Server

Open-source Model Context Protocol (MCP) server for **[xyzicon.com](https://xyzicon.com)**.
It lets AI coding agents (Claude Code, Claude Desktop, Cursor, Antigravity and other MCP clients) search 1,700+ official cloud & AI icons, turn infrastructure-as-code into diagrams, validate and render XYZ DSL, and generate zero-backend 2D / 3D isometric animated architecture diagrams via compressed `xyzicon.com/studio#d=...` URLs.

## Tools

| Tool | What it does |
| --- | --- |
| `search_cloud_icons` | Fuzzy search across AWS, Azure, GCP, Kubernetes, Entra, AI and Generic icons; returns exact ids and URLs. |
| `get_icon_svg` | SVG markup for an icon id or alias. Core icons are bundled; others are fetched from xyzicon.com. Unknown ids return an error with suggestions. |
| `list_vendors` | The seven icon vendors with icon counts and categories. |
| `generate_architecture_diagram` | Structured groups/nodes/edges → Studio `#d=` link + XYZ DSL. |
| `validate_dsl` | Parses XYZ DSL with the Studio parser and returns errors and warnings (plus a Studio link when valid). |
| `import_iac` | Terraform, Bicep, Docker Compose or Mermaid flowchart text → nodes, edges, DSL and a Studio link. |
| `list_reference_blueprints` | All 24 production Cloud & AI reference architectures (filter by category or tier). |
| `get_blueprint` | A blueprint's full graph, DSL and Studio link. Pro blueprints keep the license-gated `?blueprint=` link. |
| `render_svg` | Standalone SVG (ELK auto-layout, icons embedded as data URIs) from DSL, a blueprint slug or a Studio `#d=` URL. |

### Warnings instead of silent fixes

Tools report every repair they make rather than hiding it:

- **Unknown icons** — an id with no catalog match is rendered as `generic/client-web` *and* reported (`get_icon_svg` returns an error). Ids that only fuzzy-match are reported with the icon they matched. Separator differences (`dynamodb` → `aws/dynamo-db`) count as aliases.
- **Duplicate ids** — duplicate node/group ids are errors in `validate_dsl` and warnings (first definition wins) in `generate_architecture_diagram`.
- **Dangling edges** — edges to unknown node ids are dropped with a warning in `generate_architecture_diagram`; in DSL they are reported because Studio adds a placeholder node for them.
- **Long links** — a Studio URL over 8 KB gets a warning, since some chat clients, browsers and link shorteners truncate long links.

## Quick setup (`mcpServers.json`)

### Claude Desktop / Cursor / Antigravity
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

### Claude Code CLI
```bash
claude mcp add xyzicon -- npx -y @xyzicon/mcp
```

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `XYZICON_BASE_URL` | `https://xyzicon.com` | Origin used for Studio links and for fetching non-core icon SVGs. |

## How it reuses the web app

The server does not keep copies of the web app's logic. `scripts/build.mjs` uses esbuild to bundle these modules from `apps/web/src` into `dist/` at build time (see `src/web.ts`):

- `lib/dsl/parser.ts` and `lib/dsl/iac-importer.ts` (DSL and Terraform/Bicep/Compose/Mermaid import)
- `lib/exporters/svg.ts` (SVG export) and `lib/layout/elk.ts` (ELK auto-layout)
- `lib/url-state/codec.ts` (`#d=` encoding) and `lib/studio/types.ts`
- `data/blueprints/index.ts` (the blueprint list and graphs) and `data/icons/*.json` (catalog and core SVGs)

One web module is **not** reused: `lib/catalog/index.ts`, which the modules above import as `../catalog`. It can't be used as-is in Node because it:

1. builds a MiniSearch index (a web-only dependency) for fuzzy lookup,
2. fetches non-core SVGs from the relative URL `/icons/<vendor>/<slug>.svg`, which has no origin in Node, and
3. silently falls back to `generic/client-web` for unknown ids, which is the behaviour these tools need to report.

The build redirects that one import to `src/catalog.ts`. It is a small Node-safe catalog with the same `resolveIconSlug` / `loadIconSvg` API and the same lookup order. It fetches SVGs from the absolute `XYZICON_BASE_URL` and records how each icon was resolved. A compile-time check in that file fails the typecheck if the web catalog's signatures change. The build fails if the web catalog module ends up in the bundle.

## Local development

```bash
pnpm install
pnpm --filter @xyzicon/mcp build       # esbuild → dist/
pnpm --filter @xyzicon/mcp typecheck   # tsc --noEmit (also type-checks the reused web modules)
pnpm --filter @xyzicon/mcp test        # build + node --test (in-memory MCP client and a stdio smoke test)
node packages/xyzicon-mcp/dist/index.js
```

`dist/server.js` (the package's main export) exposes `createServer()` so you can embed the server or connect it to any MCP transport.

## Releasing

Push a tag `mcp-v<version>` that matches `package.json` (for example `mcp-v1.0.0`). `.github/workflows/publish-mcp.yml` then type-checks, builds, tests and runs `npm publish --provenance` using the `NPM_TOKEN` repository secret.
