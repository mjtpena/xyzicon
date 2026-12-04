import { resolveIconSlug } from '../catalog';
import type {
  DiagramEdge,
  DiagramGraph,
  DiagramGroup,
  DiagramNode,
  LayoutDirection,
  PulseColor,
} from '../studio/types';

export type IacFormat = 'terraform' | 'bicep' | 'docker-compose' | 'mermaid';

export const RESOURCE_TO_ICON: Record<string, string> = {
  // Terraform AWS
  aws_lambda_function: 'aws/lambda',
  aws_api_gateway_rest_api: 'aws/api-gateway',
  aws_apigatewayv2_api: 'aws/api-gateway',
  aws_dynamodb_table: 'aws/dynamo-db',
  aws_s3_bucket: 'aws/simple-storage-service',
  aws_instance: 'aws/ec2',
  aws_db_instance: 'aws/rds',
  aws_rds_cluster: 'aws/aurora',
  aws_eks_cluster: 'aws/elastic-kubernetes-service',
  aws_ecs_service: 'aws/elastic-container-service',
  aws_sqs_queue: 'aws/simple-queue-service',
  aws_sns_topic: 'aws/simple-notification-service',
  aws_cloudwatch_event_bus: 'aws/event-bridge',
  aws_cloudfront_distribution: 'aws/cloud-front',
  aws_route53_zone: 'aws/route-53',
  aws_lb: 'aws/elastic-load-balancing',
  aws_vpc: 'aws/virtual-private-cloud',
  aws_wafv2_web_acl: 'aws/waf',
  aws_cognito_user_pool: 'aws/cognito',
  aws_kinesis_stream: 'aws/kinesis-data-streams',
  aws_elasticache_cluster: 'aws/elasti-cache',
  aws_iam_role: 'aws/identity-access-management-role',
  aws_iam_policy: 'aws/identity-and-access-management',
  aws_cloudwatch_log_group: 'aws/cloud-watch',
  aws_ecs_cluster: 'aws/elastic-container-service',
  // Terraform Azure
  azurerm_cosmosdb_account: 'azure/azure-cosmos-db',
  azurerm_api_management: 'azure/api-management-services',
  azurerm_kubernetes_cluster: 'azure/kubernetes-services',
  azurerm_linux_function_app: 'azure/function-apps',
  azurerm_function_app: 'azure/function-apps',
  azurerm_storage_account: 'azure/storage-accounts',
  azurerm_virtual_network: 'azure/virtual-networks',
  azurerm_key_vault: 'azure/key-vaults',
  azurerm_mssql_database: 'azure/sql-database',
  azurerm_servicebus_namespace: 'azure/azure-service-bus',
  azurerm_eventhub_namespace: 'azure/event-hubs',
  azurerm_container_app: 'azure/container-apps-environments',
  azurerm_cdn_frontdoor_profile: 'azure/front-door-and-cdn-profiles',
  azurerm_cognitive_account: 'azure/azure-open-ai',
  azurerm_search_service: 'azure/cognitive-search',
  // Terraform GCP
  google_bigquery_dataset: 'gcp/bigquery',
  google_cloud_run_service: 'gcp/cloud-run',
  google_cloud_run_v2_service: 'gcp/cloud-run',
  google_container_cluster: 'gcp/google-kubernetes-engine',
  google_pubsub_topic: 'gcp/pubsub',
  google_dataflow_job: 'gcp/dataflow',
  google_storage_bucket: 'gcp/cloud-storage',
  google_sql_database_instance: 'gcp/cloud-sql',
  google_spanner_instance: 'gcp/cloud-spanner',
  // Azure Bicep
  'microsoft.documentdb/databaseaccounts': 'azure/azure-cosmos-db',
  'microsoft.apimanagement/service': 'azure/api-management-services',
  'microsoft.containerservice/managedclusters': 'azure/kubernetes-services',
  'microsoft.web/sites': 'azure/function-apps',
  'microsoft.storage/storageaccounts': 'azure/storage-accounts',
  'microsoft.network/virtualnetworks': 'azure/virtual-networks',
  'microsoft.keyvault/vaults': 'azure/key-vaults',
  'microsoft.sql/servers': 'azure/sql-database',
  'microsoft.servicebus/namespaces': 'azure/azure-service-bus',
  'microsoft.eventhub/namespaces': 'azure/event-hubs',
  'microsoft.app/containerapps': 'azure/container-apps-environments',
  'microsoft.cognitiveservices/accounts': 'azure/azure-open-ai',
  'microsoft.search/searchservices': 'azure/cognitive-search',
  'microsoft.cdn/profiles': 'azure/front-door-and-cdn-profiles',
};

function mapResourceType(rawType: string): string {
  const low = rawType.toLowerCase();
  if (RESOURCE_TO_ICON[low]) return resolveIconSlug(RESOURCE_TO_ICON[low]).id;
  for (const [key, icon] of Object.entries(RESOURCE_TO_ICON)) {
    if (low.includes(key)) return resolveIconSlug(icon).id;
  }
  return resolveIconSlug(rawType.replace(/^(aws|azurerm|google)_/i, '').replace(/_/g, ' ')).id;
}

function cleanLabel(name: string): string {
  return name
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

type SourceLang = 'hcl' | 'bicep';

/**
 * Scans Terraform (HCL) or Bicep source and blanks out comments, keeping every character's index
 * (newlines stay). With `blankStrings`, string and heredoc contents are blanked too, which gives a
 * "structure only" view for brace matching. HCL strings are double-quoted (`'` is just a character,
 * so `# don't` in a comment or `"it's"` never opens a string); Bicep strings are single-quoted.
 */
function maskSource(input: string, lang: SourceLang, blankStrings: boolean): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  const quote = lang === 'hcl' ? '"' : "'";
  let out = '';
  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i];
    const next = input[i + 1];
    if (ch === quote) {
      let j = i + 1;
      while (j < n && input[j] !== quote && input[j] !== '\n') j += input[j] === '\\' ? 2 : 1;
      const end = Math.min(j + 1, n);
      out += blankStrings ? ch + blank(input.slice(i + 1, j)) + input.slice(j, end) : input.slice(i, end);
      i = end;
      continue;
    }
    if (lang === 'hcl' && ch === '<' && next === '<') {
      const head = /^<<-?([A-Za-z_][A-Za-z0-9_]*)[^\n]*\n/.exec(input.slice(i));
      if (head) {
        const bodyStart = i + head[0].length;
        const close = new RegExp(`^[ \\t]*${head[1]}[ \\t]*$`, 'm').exec(input.slice(bodyStart));
        const end = close ? bodyStart + close.index + close[0].length : n;
        out += blankStrings ? input.slice(i, bodyStart) + blank(input.slice(bodyStart, end)) : input.slice(i, end);
        i = end;
        continue;
      }
    }
    if ((lang === 'hcl' && ch === '#') || (ch === '/' && next === '/')) {
      let j = i;
      while (j < n && input[j] !== '\n') j++;
      out += blank(input.slice(i, j));
      i = j;
      continue;
    }
    if (ch === '/' && next === '*') {
      const close = input.indexOf('*/', i + 2);
      const end = close < 0 ? n : close + 2;
      out += blank(input.slice(i, end));
      i = end;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Finds the `}` matching the `{` at `openBraceIdx`, using a structure-only view (comments, strings and
 * heredocs blanked) so braces inside them are ignored. Returns the body from `text` (same indices).
 */
function extractBraceBlock(
  text: string,
  structure: string,
  openBraceIdx: number
): { body: string; endIdx: number } {
  let depth = 0;
  for (let i = openBraceIdx; i < structure.length; i++) {
    const ch = structure[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { body: text.slice(openBraceIdx + 1, i), endIdx: i };
    }
  }
  return { body: text.slice(openBraceIdx + 1), endIdx: text.length };
}

export function detectIacFormat(input: string): IacFormat {
  if (/^\s*(?:graph|flowchart)\s+(?:LR|RL|TD|TB|BT)/im.test(input)) return 'mermaid';
  if (/^\s*(?:resource\s+"[^"]+"\s+"[^"]+"|module\s+"[^"]+"\s*\{)/m.test(input)) return 'terraform';
  if (/^\s*(?:resource|module)\s+[a-zA-Z0-9_]+\s+'[^']+'/m.test(input)) return 'bicep';
  if (/^\s*services\s*:/m.test(input)) return 'docker-compose';
  return 'terraform';
}

interface Parts {
  groups: DiagramGroup[];
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  direction?: LayoutDirection;
}

function makeEdgeAdder(edges: DiagramEdge[]) {
  const seen = new Set<string>();
  return (edge: Omit<DiagramEdge, 'id'>) => {
    const key = `${edge.source}->${edge.target}`;
    if (edge.source === edge.target || seen.has(key)) return;
    seen.add(key);
    edges.push({ id: `e_${edges.length + 1}`, ...edge });
  };
}

// ---------------------------------------------------------------------------
// Terraform
// ---------------------------------------------------------------------------

/** Network/resource-group types rendered as boundary groups instead of nodes (inner first). */
const TF_CONTAINERS: Record<string, { rank: number; color: string; label: string }> = {
  aws_subnet: { rank: 0, color: '#34D399', label: 'Subnet' },
  azurerm_subnet: { rank: 0, color: '#34D399', label: 'Subnet' },
  google_compute_subnetwork: { rank: 0, color: '#34D399', label: 'Subnet' },
  aws_vpc: { rank: 1, color: '#38BDF8', label: 'VPC' },
  azurerm_virtual_network: { rank: 1, color: '#38BDF8', label: 'VNet' },
  google_compute_network: { rank: 1, color: '#38BDF8', label: 'VPC network' },
  azurerm_resource_group: { rank: 2, color: '#0078D4', label: 'Resource group' },
};

/** Terraform resource names that say nothing on their own (`aws_vpc.this`, `aws_s3_bucket.main`). */
const GENERIC_TF_NAMES = new Set(['this', 'main', 'default', 'example', 'primary', 'resource', 'self']);

function tfTypeLabel(type: string): string {
  return cleanLabel(type.replace(/^(aws|azurerm|azuread|google|kubernetes|helm)_/i, ''));
}

function importTerraform(rawInput: string): Parts {
  // Comments are blanked (indices kept) so a commented-out block or a `# don't` never confuses parsing.
  const input = maskSource(rawInput, 'hcl', false);
  const structure = maskSource(rawInput, 'hcl', true);
  const groups: DiagramGroup[] = [];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const addEdge = makeEdgeAdder(edges);

  interface Block {
    id: string;
    kind: 'resource' | 'module';
    type: string;
    name: string;
    body: string;
    ref: RegExp;
  }
  const blocks: Block[] = [];
  const headerRegex = /^\s*(resource|module)\s+"([^"]+)"(?:\s+"([^"]+)")?\s*\{/gm;
  let m: RegExpExecArray | null;
  while ((m = headerRegex.exec(input)) !== null) {
    const [, kind, first, second] = m;
    const openIdx = m.index + m[0].length - 1;
    const { body, endIdx } = extractBraceBlock(input, structure, openIdx);
    headerRegex.lastIndex = endIdx + 1;
    if (kind === 'resource' && second) {
      blocks.push({
        id: `${first}_${second}`.replace(/[^a-zA-Z0-9_]/g, '_'),
        kind: 'resource',
        type: first,
        name: second,
        body,
        ref: new RegExp(`\\b${escapeRegExp(first)}\\.${escapeRegExp(second)}(?![a-zA-Z0-9_-])`),
      });
    } else if (kind === 'module' && !second) {
      blocks.push({
        id: `module_${first}`.replace(/[^a-zA-Z0-9_]/g, '_'),
        kind: 'module',
        type: 'module',
        name: first,
        body,
        ref: new RegExp(`\\bmodule\\.${escapeRegExp(first)}(?![a-zA-Z0-9_-])`),
      });
    }
  }

  /** Network boundaries become groups: VPC/subnet resources, and network modules like `module "vpc"`. */
  const containerInfo = (b: Block): { rank: number; color: string; label: string } | undefined => {
    if (b.kind === 'resource') return TF_CONTAINERS[b.type];
    const source = b.body.match(/source\s*=\s*"([^"]+)"/)?.[1] ?? '';
    if (/(^|[-_/])(vpc|vnet|virtual[-_]network|network)([-_/]|$)/i.test(`${b.name} ${source}`.replace(/\s/g, '/'))) {
      return { rank: 1, color: '#38BDF8', label: 'VPC module' };
    }
    return undefined;
  };
  const containers = blocks.filter((b) => containerInfo(b));
  const containerIds = new Set(containers.map((c) => c.id));
  const rankOf = (b: Block) => containerInfo(b)!.rank;

  /** Innermost container a block references (subnet beats VPC beats resource group). */
  const innermostContainer = (b: Block, minRank = -1): Block | undefined =>
    containers
      .filter((c) => c.id !== b.id && rankOf(c) > minRank && c.ref.test(b.body))
      .sort((x, y) => rankOf(x) - rankOf(y))[0];

  for (const c of containers) {
    const parent = innermostContainer(c, rankOf(c));
    const info = containerInfo(c)!;
    groups.push({
      id: c.id,
      label: GENERIC_TF_NAMES.has(c.name.toLowerCase()) ? info.label : cleanLabel(c.name),
      subtitle: info.label,
      color: info.color,
      parentId: parent?.id,
    });
  }

  // `aws_lambda_function.api` and `aws_api_gateway_rest_api.api` would both read "Api":
  // a name that repeats (or says nothing, like `this`) gets its resource type in the label.
  const nameCounts = new Map<string, number>();
  for (const b of blocks) {
    if (!containerIds.has(b.id)) nameCounts.set(b.name, (nameCounts.get(b.name) ?? 0) + 1);
  }
  const labelFor = (b: Block): string => {
    if (b.kind === 'module') return cleanLabel(b.name);
    if (GENERIC_TF_NAMES.has(b.name.toLowerCase())) return tfTypeLabel(b.type);
    if ((nameCounts.get(b.name) ?? 0) > 1) return `${cleanLabel(b.name)} ${tfTypeLabel(b.type)}`;
    return cleanLabel(b.name);
  };

  let needsDefaultGroup = false;
  for (const b of blocks) {
    if (containerIds.has(b.id)) continue;
    const container = innermostContainer(b);
    if (!container) needsDefaultGroup = true;
    const source = b.kind === 'module' ? b.body.match(/source\s*=\s*"([^"]+)"/)?.[1] : undefined;
    nodes.push({
      id: b.id,
      icon:
        b.kind === 'module'
          ? resolveIconSlug(
              (source ?? b.name)
                .split('/')
                .filter((seg) => seg && !/^(aws|azurerm|google|terraform|modules?|\.+)$/i.test(seg))
                .pop() ?? b.name
            ).id
          : mapResourceType(b.type),
      label: labelFor(b),
      subtitle: b.kind === 'module' ? `module${source ? ` · ${source}` : ''}` : b.type,
      groupId: container?.id ?? 'tf_stack',
    });
  }
  if (needsDefaultGroup) {
    groups.unshift({ id: 'tf_stack', label: 'Terraform Stack', subtitle: 'Imported from .tf', color: '#7B42BC' });
  }

  // Edges are only drawn for real references; containment is shown by groups, not arrows.
  for (const src of blocks) {
    if (containerIds.has(src.id)) continue;
    for (const tgt of blocks) {
      if (tgt.id === src.id || containerIds.has(tgt.id)) continue;
      if (tgt.ref.test(src.body)) addEdge({ source: src.id, target: tgt.id, pulse: 'cyan' });
    }
  }
  return { groups, nodes, edges };
}

// ---------------------------------------------------------------------------
// Bicep
// ---------------------------------------------------------------------------

function importBicep(rawInput: string): Parts {
  const input = maskSource(rawInput, 'bicep', false);
  const structure = maskSource(rawInput, 'bicep', true);
  const groups: DiagramGroup[] = [
    { id: 'azure_rg', label: 'Azure Resource Group', subtitle: 'Imported from .bicep', color: '#0078D4' },
  ];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const addEdge = makeEdgeAdder(edges);
  const bodies = new Map<string, string>();

  // resource x 'Type@ver' [existing] = [if (cond)] [[for item in list: [if (cond)]] {
  const headerRegex =
    /^\s*(resource|module)\s+([a-zA-Z0-9_]+)\s+'([^'@]+)(?:@[^']+)?'(?:\s+existing)?\s*=\s*(?:if\s*\((?:[^()]|\([^()]*\))*\)\s*)?(\[\s*for\s+[^:]+:\s*(?:if\s*\((?:[^()]|\([^()]*\))*\)\s*)?)?\{/gm;
  let m: RegExpExecArray | null;
  while ((m = headerRegex.exec(input)) !== null) {
    const [, kind, symName, typeOrPath, loop] = m;
    const openIdx = m.index + m[0].length - 1;
    const { body, endIdx } = extractBraceBlock(input, structure, openIdx);
    headerRegex.lastIndex = endIdx + 1;
    bodies.set(symName, body);
    const isModule = kind === 'module';
    const moduleName = typeOrPath.split('/').pop()?.replace(/\.bicep$/i, '') ?? symName;
    nodes.push({
      id: symName,
      icon: isModule ? resolveIconSlug(moduleName).id : mapResourceType(typeOrPath),
      label: cleanLabel(symName) + (loop ? ' (×n)' : ''),
      subtitle: isModule ? `module · ${typeOrPath}` : typeOrPath.split('/').pop(),
      groupId: 'azure_rg',
    });
  }

  for (const [srcId, body] of bodies.entries()) {
    const dependsBlock = body.match(/dependsOn\s*:\s*\[([\s\S]*?)\]/)?.[1] ?? '';
    for (const target of nodes) {
      if (target.id === srcId) continue;
      const id = escapeRegExp(target.id);
      if (new RegExp(`\\bparent\\s*:\\s*${id}\\b`).test(body)) {
        addEdge({ source: srcId, target: target.id, label: 'parent', pulse: 'none', dashed: true });
      } else if (
        new RegExp(`\\b${id}\\.(?:id|name|properties|outputs)\\b`).test(body) ||
        (dependsBlock && new RegExp(`\\b${id}\\b`).test(dependsBlock))
      ) {
        addEdge({ source: srcId, target: target.id, pulse: 'cyan' });
      }
    }
  }
  return { groups, nodes, edges };
}

// ---------------------------------------------------------------------------
// Docker Compose
// ---------------------------------------------------------------------------

function importCompose(input: string): Parts {
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const addEdge = makeEdgeAdder(edges);
  const lines = input.split(/\r?\n/);
  let servicesIndent: number | null = null;
  let serviceIndent: number | null = null;
  let currentSvc: string | null = null;
  type ListKey = 'depends_on' | 'networks' | 'links';
  let listKey: ListKey | null = null;
  let listIndent = 0;
  let listChildIndent: number | null = null;
  const svcImages = new Map<string, string>();
  const relations: Array<[string, string]> = [];
  const svcNetworks = new Map<string, string[]>();

  for (const line of lines) {
    if (/^\s*#/.test(line) || /^\s*$/.test(line)) continue;
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
    const trimmed = line.trim();

    if (/^services\s*:\s*$/.test(trimmed)) {
      servicesIndent = indent;
      serviceIndent = null;
      currentSvc = null;
      listKey = null;
      continue;
    }
    if (servicesIndent === null) continue;
    if (indent <= servicesIndent) {
      // Left the services: block (e.g. top-level networks:/volumes:)
      servicesIndent = null;
      currentSvc = null;
      listKey = null;
      continue;
    }
    if (serviceIndent === null) serviceIndent = indent;

    if (indent === serviceIndent) {
      const svcMatch = trimmed.match(/^["']?([a-zA-Z0-9_.-]+)["']?\s*:/);
      if (svcMatch) {
        currentSvc = svcMatch[1];
        listKey = null;
        if (!svcImages.has(currentSvc)) svcImages.set(currentSvc, currentSvc);
      }
      continue;
    }
    if (!currentSvc) continue;

    if (listKey) {
      if (indent <= listIndent) {
        listKey = null;
      } else {
        if (listChildIndent === null) listChildIndent = indent;
        const item =
          trimmed.match(/^-\s+["']?([a-zA-Z0-9_.-]+)(?::[a-zA-Z0-9_.-]+)?["']?/)?.[1] ??
          (indent === listChildIndent ? trimmed.match(/^["']?([a-zA-Z0-9_.-]+)["']?\s*:/)?.[1] : undefined);
        if (item) {
          if (listKey === 'networks') svcNetworks.set(currentSvc, [...(svcNetworks.get(currentSvc) ?? []), item]);
          else relations.push([currentSvc, item]);
        }
        continue;
      }
    }

    const img = trimmed.match(/^image\s*:\s*["']?([^\s#"']+)["']?/);
    if (img) {
      svcImages.set(currentSvc, img[1]);
      continue;
    }
    const key = trimmed.match(/^(depends_on|networks|links)\s*:\s*(.*)$/);
    if (key) {
      const inline = key[2].match(/^\[(.*)\]\s*$/);
      if (inline) {
        for (const raw of inline[1].split(',')) {
          const item = raw.trim().replace(/^["']|["']$/g, '');
          if (!item) continue;
          if (key[1] === 'networks') svcNetworks.set(currentSvc, [...(svcNetworks.get(currentSvc) ?? []), item]);
          else relations.push([currentSvc, item.split(':')[0]]);
        }
      } else {
        listKey = key[1] as ListKey;
        listIndent = indent;
        listChildIndent = null;
      }
    }
  }

  // One boundary group per network (a service goes in the first network it joins).
  const groups: DiagramGroup[] = [];
  const palette = ['#326CE5', '#34D399', '#F59E0B', '#FB7185', '#38BDF8'];
  const groupFor = (net: string) => {
    const id = `net_${net.replace(/[^a-zA-Z0-9_]/g, '_')}`;
    if (!groups.some((g) => g.id === id)) {
      groups.push({ id, label: cleanLabel(net), subtitle: 'Docker network', color: palette[groups.length % palette.length] });
    }
    return id;
  };
  for (const [svc, img] of svcImages.entries()) {
    const net = svcNetworks.get(svc)?.[0] ?? 'default';
    const iconQuery = img.split('@')[0].split(':')[0].split('/').pop() ?? svc;
    nodes.push({
      id: svc,
      icon: resolveIconSlug(iconQuery).id,
      label: cleanLabel(svc),
      subtitle: img !== svc ? img : 'container',
      groupId: groupFor(net),
    });
  }
  for (const [src, tgt] of relations) {
    if (svcImages.has(src) && svcImages.has(tgt)) addEdge({ source: src, target: tgt, pulse: 'emerald' });
  }
  return { groups, nodes, edges };
}

// ---------------------------------------------------------------------------
// Mermaid
// ---------------------------------------------------------------------------

/** Strips Mermaid shape delimiters: [x] (x) ([x]) [[x]] [(x)] ((x)) {x} {{x}} >x] [/x/] [\x\]. */
function stripShape(rest: string): string | undefined {
  let label = rest.trim();
  if (!label) return undefined;
  label = label.replace(/^[[({>]+[/\\]?/, '').replace(/[/\\]?[\])}]+$/, '');
  label = label.trim().replace(/^["'`]|["'`]$/g, '').trim();
  return label
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/#quot;/g, '"')
    .trim() || undefined;
}

function parseMermaidNode(token: string): { id: string; label?: string } | null {
  const m = token.trim().match(/^([a-zA-Z0-9_-]+)(.*)$/);
  if (!m) return null;
  const rest = m[2].trim().replace(/:::\s*[\w-]+$/, '');
  if (rest && !/^[[({>]/.test(rest)) return null;
  return { id: m[1], label: stripShape(rest) };
}

// Longest/labelled forms first. Groups: 1 = arrow, 2-4 = inline text label, 5 = |pipe| label.
const MERMAID_ARROW =
  /\s*(<-->|<-\.->|<==>|--\s*([^-|>\s][^>]*?)\s*-->|-\.\s*([^.]+?)\s*\.->|==\s*([^=]+?)\s*==>|-\.->|-->|---|-\.-|==>|===|--[ox](?=\s))\s*(?:\|([^|]+)\|\s*)?/g;

function importMermaid(input: string): Parts {
  const groups: DiagramGroup[] = [];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const header = input.match(/^\s*(?:graph|flowchart)\s+(LR|RL|TD|TB|BT)/im);
  const direction: LayoutDirection = header && /^(TD|TB|BT)$/i.test(header[1]) ? 'TB' : 'LR';
  const groupStack: string[] = [];
  const palette = ['#38BDF8', '#34D399', '#F59E0B', '#A78BFA', '#FB7185'];

  const seen = new Map<string, DiagramNode>();
  const ensureNode = (id: string, label?: string) => {
    const existing = seen.get(id);
    if (existing) {
      if (label) {
        existing.label = label;
        existing.icon = resolveIconSlug(label).id;
      }
      if (!existing.groupId && groupStack.length) existing.groupId = groupStack[groupStack.length - 1];
      return;
    }
    const display = label || cleanLabel(id);
    const n: DiagramNode = { id, icon: resolveIconSlug(display).id, label: display };
    if (groupStack.length) n.groupId = groupStack[groupStack.length - 1];
    seen.set(id, n);
    nodes.push(n);
  };
  /** `A & B` lists on either side of an arrow. */
  const parseSide = (segment: string) =>
    segment
      .split('&')
      .map((t) => parseMermaidNode(t))
      .filter((n): n is { id: string; label?: string } => !!n);

  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/;\s*$/, '');
    if (!line || line.startsWith('%%') || /^(?:graph|flowchart)\b/i.test(line)) continue;
    if (/^(?:classDef|class|style|linkStyle|click|direction)\b/i.test(line)) continue;

    const sub = line.match(/^subgraph\s+(.+)$/i);
    if (sub) {
      const spec = sub[1].trim();
      const idWithLabel = spec.match(/^([a-zA-Z0-9_-]+)\s*\[(.+)\]$/);
      const label = idWithLabel ? stripShape(`[${idWithLabel[2]}]`) : stripShape(spec) ?? spec;
      const baseId = `sg_${(idWithLabel?.[1] ?? spec).replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 40)}`;
      let id = baseId;
      for (let n = 2; groups.some((g) => g.id === id); n++) id = `${baseId}_${n}`;
      groups.push({
        id,
        label: label ?? cleanLabel(spec),
        color: palette[groups.length % palette.length],
        parentId: groupStack[groupStack.length - 1],
      });
      groupStack.push(id);
      continue;
    }
    if (/^end$/i.test(line)) {
      groupStack.pop();
      continue;
    }

    const matches = Array.from(line.matchAll(MERMAID_ARROW));
    if (matches.length === 0) {
      // Standalone node declarations, e.g. `db[(Postgres)]` or `a & b`
      for (const n of parseSide(line)) ensureNode(n.id, n.label);
      continue;
    }

    let cursor = 0;
    const segments: string[] = [];
    for (const match of matches) {
      segments.push(line.slice(cursor, match.index!));
      cursor = match.index! + match[0].length;
    }
    segments.push(line.slice(cursor));

    for (let i = 0; i < matches.length; i++) {
      const sources = parseSide(segments[i]);
      const targets = parseSide(segments[i + 1]);
      const arrow = matches[i][1];
      const edgeLabel = (matches[i][2] || matches[i][3] || matches[i][4] || matches[i][5] || '')
        .trim()
        .replace(/^["']|["']$/g, '');
      const pulse: PulseColor = /ai|llm|vector|embed/i.test(edgeLabel)
        ? 'emerald'
        : /event|async|queue/i.test(edgeLabel)
          ? 'amber'
          : 'cyan';
      for (const src of sources) {
        ensureNode(src.id, src.label);
        for (const tgt of targets) {
          ensureNode(tgt.id, tgt.label);
          edges.push({
            id: `e_${edges.length + 1}`,
            source: src.id,
            target: tgt.id,
            label: edgeLabel || undefined,
            pulse,
            dashed: arrow.includes('.'),
            bidirectional: arrow.startsWith('<'),
          });
        }
      }
    }
  }
  return { groups, nodes, edges, direction };
}

const FORMAT_TITLE: Record<IacFormat, string> = {
  terraform: 'Terraform',
  bicep: 'Bicep',
  'docker-compose': 'Docker Compose',
  mermaid: 'Mermaid',
};

export function importIacToDiagram(
  input: string,
  forcedFormat?: IacFormat
): {
  format: IacFormat;
  graph: DiagramGraph;
} {
  const format = forcedFormat ?? detectIacFormat(input);
  const parts =
    format === 'terraform'
      ? importTerraform(input)
      : format === 'bicep'
        ? importBicep(input)
        : format === 'docker-compose'
          ? importCompose(input)
          : importMermaid(input);

  // Drop groups nothing ended up in (directly or via a child group).
  const used = new Set(parts.nodes.map((n) => n.groupId).filter(Boolean) as string[]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of parts.groups) {
      if (used.has(g.id) && g.parentId && !used.has(g.parentId)) {
        used.add(g.parentId);
        grew = true;
      }
    }
  }
  const mermaidTitle = format === 'mermaid' ? input.match(/^\s*title\s*:\s*(.+)$/m)?.[1]?.trim() : undefined;

  return {
    format,
    graph: {
      title: mermaidTitle || `Imported ${FORMAT_TITLE[format]} Architecture`,
      theme: 'executive-dark',
      view: 'isometric',
      direction: parts.direction ?? 'LR',
      animate: true,
      groups: parts.groups.filter((g) => used.has(g.id)),
      nodes: parts.nodes,
      edges: parts.edges,
    },
  };
}
