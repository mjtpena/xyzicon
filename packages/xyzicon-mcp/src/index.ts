#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { searchCloudIcons } from './tools/searchIcons.js';
import { createArchitectureDiagram } from './tools/createDiagram.js';
import { listReferenceBlueprints } from './tools/listBlueprints.js';

const server = new McpServer({
  name: 'xyzicon-mcp',
  version: '1.0.0',
});

server.tool(
  'search_cloud_icons',
  'Search 1,700+ official AWS, Azure, GCP, Kubernetes, Entra, AI & Generic architecture icons and return exact xyzicon slugs and URLs.',
  {
    query: z.string().describe('Search term or alias (e.g. "cosmosdb", "s3", "gke", "mcp", "kafka")'),
    vendor: z
      .enum(['aws', 'azure', 'gcp', 'k8s', 'entra', 'ai', 'generic'])
      .optional()
      .describe('Optional vendor filter'),
    limit: z.number().int().min(1).max(30).optional().describe('Maximum number of results (default 12)'),
  },
  async ({ query, vendor, limit }) => {
    const results = searchCloudIcons(query, vendor, limit ?? 12);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ count: results.length, icons: results }, null, 2),
        },
      ],
    };
  }
);

server.tool(
  'generate_architecture_diagram',
  'Validate cloud/AI icon slugs, encode an architecture graph into a zero-backend xyzicon.com/studio#d=... URL, and return the live 3D isometric link + XYZ DSL.',
  {
    title: z.string().describe('Diagram title'),
    view: z.enum(['isometric', '2d']).default('isometric').describe('2D flat or 3D isometric projection'),
    theme: z.enum(['executive-dark', 'executive-light']).default('executive-dark'),
    direction: z.enum(['LR', 'TB']).default('LR').describe('ELK auto-layout flow direction'),
    groups: z
      .array(
        z.object({
          id: z.string(),
          label: z.string(),
          subtitle: z.string().optional(),
          color: z.string().optional(),
          parentId: z.string().optional(),
        })
      )
      .optional(),
    nodes: z
      .array(
        z.object({
          id: z.string(),
          icon: z.string().describe('Icon slug or alias (auto-resolved to valid xyzicon catalog ID)'),
          label: z.string(),
          subtitle: z.string().optional(),
          groupId: z.string().optional(),
        })
      )
      .min(1),
    edges: z
      .array(
        z.object({
          source: z.string(),
          target: z.string(),
          label: z.string().optional(),
          pulse: z.enum(['cyan', 'amber', 'emerald', 'rose', 'none']).optional(),
          dashed: z.boolean().optional(),
          bidirectional: z.boolean().optional(),
          speed: z.number().min(0.25).max(3).optional(),
        })
      )
      .default([]),
  },
  async (args) => {
    const output = createArchitectureDiagram(args);
    return {
      content: [
        {
          type: 'text',
          text: [
            `### Live XYZ Architecture Studio URL`,
            output.studioUrl,
            '',
            `### XYZ Architecture DSL`,
            '```text',
            output.dsl,
            '```',
            ...(output.warnings.length > 0 ? ['', `### Warnings`, ...output.warnings.map((w) => `- ${w}`)] : []),
            '',
            output.instructions,
          ].join('\n'),
        },
      ],
    };
  }
);

server.tool(
  'list_reference_blueprints',
  'Return the 24 production Cloud & AI reference architecture blueprints from xyzicon.com to use as structural baselines.',
  {
    category: z.string().optional().describe('Optional category filter (e.g. "AI", "Serverless", "Security", "Data")'),
  },
  async ({ category }) => {
    const blueprints = listReferenceBlueprints(category);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ count: blueprints.length, blueprints }, null, 2),
        },
      ],
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('xyzicon-mcp fatal error:', err);
  process.exit(1);
});
