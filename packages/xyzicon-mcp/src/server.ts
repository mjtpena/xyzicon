import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { ICON_CATALOG, setIconFetcher, type IconFetcher } from './catalog.js';
import { SERVER_NAME, SERVER_VERSION } from './config.js';
import { BLUEPRINT_COUNT, getBlueprint, listReferenceBlueprints } from './tools/blueprints.js';
import { generateArchitectureDiagram, importIac, renderSvg, validateDsl } from './tools/diagrams.js';
import { ToolError } from './tools/errors.js';
import { VENDOR_IDS, getIconSvg, listVendors, searchCloudIcons } from './tools/icons.js';

export { SERVER_NAME, SERVER_VERSION, setIconFetcher, type IconFetcher };

const ICON_COUNT_LABEL = `${Math.floor(ICON_CATALOG.length / 100) * 100}+`;
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const json = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
});

async function run(fn: () => Promise<CallToolResult> | CallToolResult): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ToolError) {
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: err.message, ...err.details }, null, 2) }],
      };
    }
    throw err;
  }
}

const vendorEnum = z.enum(VENDOR_IDS);
const viewEnum = z.enum(['isometric', '2d']);
const themeEnum = z.enum(['executive-dark', 'executive-light']);
const directionEnum = z.enum(['LR', 'TB']);

export interface CreateServerOptions {
  /** Replaces how non-bundled icon SVGs are fetched (tests / offline). `null` disables fetching. */
  fetchIcon?: IconFetcher | null;
}

export function createServer(options: CreateServerOptions = {}): McpServer {
  if (options.fetchIcon !== undefined) setIconFetcher(options.fetchIcon);

  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    'search_cloud_icons',
    {
      title: 'Search cloud icons',
      description: `Search ${ICON_COUNT_LABEL} official AWS, Azure, GCP, Kubernetes, Entra, AI & Generic architecture icons and return exact xyzicon ids and URLs.`,
      inputSchema: {
        query: z.string().describe('Search term or alias (e.g. "cosmosdb", "s3", "gke", "mcp", "kafka")'),
        vendor: vendorEnum.optional().describe('Optional vendor filter'),
        limit: z.number().int().min(1).max(30).optional().describe('Maximum number of results (default 12)'),
      },
      annotations: READ_ONLY,
    },
    async ({ query, vendor, limit }) => json(searchCloudIcons(query, vendor, limit ?? 12))
  );

  server.registerTool(
    'get_icon_svg',
    {
      title: 'Get icon SVG',
      description:
        'Return the SVG markup for an icon id (e.g. "aws/lambda", "azure/azure-cosmos-db") or alias. Unknown ids return an error with suggestions; fuzzy matches return a warning.',
      inputSchema: {
        id: z.string().min(1).describe('Icon id from search_cloud_icons (vendor/slug) or an alias'),
      },
      annotations: { ...READ_ONLY, openWorldHint: true },
    },
    async ({ id }) =>
      run(async () => {
        const { svg, ...meta } = await getIconSvg(id);
        return { content: [{ type: 'text', text: JSON.stringify(meta, null, 2) }, { type: 'text', text: svg }] };
      })
  );

  server.registerTool(
    'list_vendors',
    {
      title: 'List icon vendors',
      description: 'List the icon vendors (aws, azure, gcp, k8s, ai, entra, fabric, dynamics365, powerplatform, generic) with icon counts and categories.',
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => json(listVendors())
  );

  server.registerTool(
    'generate_architecture_diagram',
    {
      title: 'Generate architecture diagram',
      description:
        'Validate cloud/AI icon ids, encode an architecture graph into a zero-backend xyzicon.com/studio#d=... URL, and return the live 3D isometric link + XYZ DSL. Unknown icons, duplicate ids and edges to unknown nodes are reported as warnings.',
      inputSchema: {
        title: z.string().describe('Diagram title'),
        view: viewEnum.default('isometric').describe('2D flat or 3D isometric projection'),
        theme: themeEnum.default('executive-dark'),
        direction: directionEnum.default('LR').describe('ELK auto-layout flow direction'),
        groups: z
          .array(
            z.object({
              id: z.string(),
              label: z.string(),
              subtitle: z.string().optional(),
              color: z.string().optional().describe('#RGB or #RRGGBB'),
              parentId: z.string().optional(),
            })
          )
          .optional(),
        nodes: z
          .array(
            z.object({
              id: z.string(),
              icon: z.string().describe('Icon id or alias (resolved against the xyzicon catalog)'),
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
      annotations: READ_ONLY,
    },
    async (args) => {
      const output = await generateArchitectureDiagram(args);
      const text = [
        '### Live XYZ Architecture Studio URL',
        output.studioUrl,
        '',
        '### XYZ Architecture DSL',
        '```text',
        output.dsl,
        '```',
        ...(output.warnings.length > 0 ? ['', '### Warnings', ...output.warnings.map((w) => `- ${w}`)] : []),
        '',
        output.instructions,
      ].join('\n');
      return { content: [{ type: 'text', text }] };
    }
  );

  server.registerTool(
    'validate_dsl',
    {
      title: 'Validate XYZ DSL',
      description:
        'Parse XYZ Architecture DSL with the same parser as xyzicon.com Studio and return errors (syntax, duplicate ids, unclosed groups) and warnings (unknown or fuzzy-matched icons, edges to undeclared nodes, oversized links). Valid DSL also returns a Studio URL.',
      inputSchema: {
        dsl: z.string().describe('XYZ DSL source, e.g. `api: aws/api-gateway "API"` and `api -> fn: "invoke"` lines'),
      },
      annotations: READ_ONLY,
    },
    async ({ dsl }) => json(await validateDsl(dsl))
  );

  server.registerTool(
    'import_iac',
    {
      title: 'Import infrastructure as code',
      description:
        'Convert Terraform, Bicep, Docker Compose or Mermaid flowchart text into an architecture diagram: returns the inferred nodes/edges, XYZ DSL and a Studio URL.',
      inputSchema: {
        source: z.string().min(1).describe('Terraform (.tf), Bicep, docker-compose.yml or Mermaid flowchart text'),
        format: z
          .enum(['terraform', 'bicep', 'docker-compose', 'mermaid'])
          .optional()
          .describe('Input format (auto-detected when omitted)'),
        title: z.string().optional().describe('Diagram title (defaults to "Imported <FORMAT> Architecture")'),
        view: viewEnum.optional(),
        theme: themeEnum.optional(),
        direction: directionEnum.optional(),
      },
      annotations: READ_ONLY,
    },
    async (args) => run(async () => json(await importIac(args)))
  );

  server.registerTool(
    'list_reference_blueprints',
    {
      title: 'List reference blueprints',
      description: `Return the ${BLUEPRINT_COUNT} production Cloud & AI reference architecture blueprints from xyzicon.com to use as structural baselines.`,
      inputSchema: {
        category: z.string().optional().describe('Optional category filter (e.g. "AI", "Serverless", "Security", "Data")'),
        tier: z.enum(['free', 'pro']).optional().describe('Optional tier filter'),
      },
      annotations: READ_ONLY,
    },
    async ({ category, tier }) => json(listReferenceBlueprints(category, tier))
  );

  server.registerTool(
    'get_blueprint',
    {
      title: 'Get blueprint',
      description:
        'Return a reference blueprint’s full graph (groups, nodes, edges), XYZ DSL and Studio link by slug (see list_reference_blueprints).',
      inputSchema: {
        slug: z.string().min(1).describe('Blueprint slug, e.g. "aws-serverless-event-driven-microservices"'),
      },
      annotations: READ_ONLY,
    },
    async ({ slug }) => run(() => json(getBlueprint(slug)))
  );

  server.registerTool(
    'render_svg',
    {
      title: 'Render diagram to SVG',
      description:
        'Render a diagram to a standalone SVG (ELK auto-layout, icons embedded as data URIs) from exactly one of: XYZ DSL, a blueprint slug, or a Studio `#d=` URL.',
      inputSchema: {
        dsl: z.string().optional().describe('XYZ DSL source'),
        blueprint: z.string().optional().describe('Blueprint slug'),
        studioUrl: z.string().optional().describe('xyzicon Studio URL containing a #d= payload'),
        view: viewEnum.optional().describe('Override the diagram view'),
        theme: themeEnum.optional().describe('Override the diagram theme'),
        background: z.enum(['theme', 'transparent']).optional(),
        includeTitle: z.boolean().optional(),
        watermark: z.boolean().optional(),
      },
      annotations: { ...READ_ONLY, openWorldHint: true },
    },
    async (args) =>
      run(async () => {
        const { svg, ...meta } = await renderSvg(args);
        return { content: [{ type: 'text', text: JSON.stringify(meta, null, 2) }, { type: 'text', text: svg }] };
      })
  );

  return server;
}
