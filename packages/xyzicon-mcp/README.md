# `@xyzicon/mcp` — XYZ Architecture Studio MCP Server

Open-source Model Context Protocol (MCP) server for **[xyzicon.com](https://xyzicon.com)**.
Allows AI coding agents (Claude Code, Claude Desktop, Cursor, and Antigravity) to search 1,700+ official cloud & AI icons and generate zero-backend 2D / 3D Isometric animated architecture diagrams via compressed `xyzicon.com/studio#d=...` URLs.

## Tools Included

1. **`search_cloud_icons`** — Fuzzy alias resolver across AWS, Azure, GCP, Kubernetes, Entra, AI, and Generic infrastructure icons.
2. **`generate_architecture_diagram`** — Validates & auto-resolves node icons, encodes the full diagram into an `lz-string` hash URL (`https://xyzicon.com/studio#d=...`), and outputs clean XYZ DSL.
3. **`list_reference_blueprints`** — Lists all 20 production Cloud & AI reference architectures as structural baselines.

## Quick Setup (`mcpServers.json`)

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

## Local Development
```bash
pnpm --filter @xyzicon/mcp build
node packages/xyzicon-mcp/dist/index.js
```
