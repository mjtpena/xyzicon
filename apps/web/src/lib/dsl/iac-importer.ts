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

const RESOURCE_TO_ICON: Record<string, string> = {
  // Terraform AWS
  aws_lambda_function: 'aws/lambda',
  aws_api_gateway_rest_api: 'aws/api-gateway',
  aws_apigatewayv2_api: 'aws/api-gateway',
  aws_dynamodb_table: 'aws/dynamodb',
  aws_s3_bucket: 'aws/simple-storage-service',
  aws_instance: 'aws/ec2',
  aws_db_instance: 'aws/rds',
  aws_rds_cluster: 'aws/aurora',
  aws_eks_cluster: 'aws/eks',
  aws_ecs_service: 'aws/ecs',
  aws_sqs_queue: 'aws/sqs',
  aws_sns_topic: 'aws/sns',
  aws_cloudwatch_event_bus: 'aws/eventbridge',
  aws_cloudfront_distribution: 'aws/cloudfront',
  aws_route53_zone: 'aws/route-53',
  aws_lb: 'aws/elastic-load-balancing',
  aws_vpc: 'aws/vpc',
  aws_wafv2_web_acl: 'aws/waf',
  aws_cognito_user_pool: 'aws/cognito',
  aws_kinesis_stream: 'aws/kinesis-data-streams',
  aws_elasticache_cluster: 'aws/elasticache',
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
  azurerm_servicebus_namespace: 'azure/service-bus',
  azurerm_eventhub_namespace: 'azure/event-hubs',
  azurerm_container_app: 'azure/container-apps',
  azurerm_cdn_frontdoor_profile: 'azure/front-door-and-cdn-profiles',
  azurerm_cognitive_account: 'azure/azure-openai',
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
  'microsoft.servicebus/namespaces': 'azure/service-bus',
  'microsoft.eventhub/namespaces': 'azure/event-hubs',
  'microsoft.app/containerapps': 'azure/container-apps',
  'microsoft.cognitiveservices/accounts': 'azure/azure-openai',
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

/**
 * Extracts a balanced `{ ... }` block starting at the opening brace index.
 */
function extractBraceBlock(input: string, openBraceIdx: number): { body: string; endIdx: number } {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = openBraceIdx; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return { body: input.slice(openBraceIdx + 1, i), endIdx: i };
      }
    }
  }
  return { body: input.slice(openBraceIdx + 1), endIdx: input.length };
}

export function detectIacFormat(input: string): IacFormat {
  if (/^\s*(?:graph|flowchart)\s+(?:LR|RL|TD|TB|BT)/im.test(input)) return 'mermaid';
  if (/^\s*resource\s+"[^"]+"\s+"[^"]+"/m.test(input)) return 'terraform';
  if (/^\s*resource\s+[a-zA-Z0-9_]+\s+'[^']+'/m.test(input)) return 'bicep';
  if (/^\s*services\s*:/m.test(input)) return 'docker-compose';
  return 'terraform';
}

export function importIacToDiagram(input: string, forcedFormat?: IacFormat): {
  format: IacFormat;
  graph: DiagramGraph;
} {
  const format = forcedFormat ?? detectIacFormat(input);
  const groups: DiagramGroup[] = [];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  let direction: LayoutDirection = 'LR';

  if (format === 'terraform') {
    const headerRegex = /resource\s+"([^"]+)"\s+"([^"]+)"\s*\{/g;
    const rawBodies = new Map<string, string>();
    const rawMeta: Array<{ id: string; resType: string; resName: string }> = [];
    const groupId = 'tf_stack';
    groups.push({ id: groupId, label: 'Terraform Cloud Stack', subtitle: 'Imported from .tf', color: '#38BDF8' });

    let m: RegExpExecArray | null;
    while ((m = headerRegex.exec(input)) !== null) {
      const [, resType, resName] = m;
      const openIdx = m.index + m[0].length - 1;
      const { body, endIdx } = extractBraceBlock(input, openIdx);
      headerRegex.lastIndex = endIdx + 1;

      const nodeId = `${resType}_${resName}`.replace(/[^a-zA-Z0-9_]/g, '_');
      rawBodies.set(nodeId, body);
      rawMeta.push({ id: nodeId, resType, resName });
      nodes.push({
        id: nodeId,
        icon: mapResourceType(resType),
        label: cleanLabel(resName),
        subtitle: resType,
        groupId,
      });
    }

    // Infer edges using original resource names (preserving hyphens)
    const nodeRefs = rawMeta.map((meta) => ({
      id: meta.id,
      refPattern: new RegExp(
        `\\b${escapeRegExp(meta.resType)}\\.${escapeRegExp(meta.resName)}(?![a-zA-Z0-9_-])`
      ),
    }));

    for (const [srcId, body] of rawBodies.entries()) {
      for (const ref of nodeRefs) {
        if (ref.id !== srcId && ref.refPattern.test(body)) {
          edges.push({
            id: `e_${edges.length + 1}`,
            source: srcId,
            target: ref.id,
            label: 'ref',
            pulse: 'cyan',
          });
        }
      }
    }

    if (edges.length === 0 && nodes.length > 1) {
      for (let i = 0; i < nodes.length - 1; i++) {
        edges.push({
          id: `e_${i + 1}`,
          source: nodes[i].id,
          target: nodes[i + 1].id,
          pulse: i % 2 === 0 ? 'cyan' : 'emerald',
        });
      }
    }
  } else if (format === 'bicep') {
    const headerRegex = /resource\s+([a-zA-Z0-9_]+)\s+'([^'@]+)(?:@[^']+)?'(?:\s+existing)?\s*=\s*\{/g;
    const bodies = new Map<string, string>();
    const groupId = 'azure_rg';
    groups.push({ id: groupId, label: 'Azure Resource Group', subtitle: 'Imported from .bicep', color: '#0078D4' });

    let m: RegExpExecArray | null;
    while ((m = headerRegex.exec(input)) !== null) {
      const [, symName, providerType] = m;
      const openIdx = m.index + m[0].length - 1;
      const { body, endIdx } = extractBraceBlock(input, openIdx);
      headerRegex.lastIndex = endIdx + 1;

      bodies.set(symName, body);
      nodes.push({
        id: symName,
        icon: mapResourceType(providerType),
        label: cleanLabel(symName),
        subtitle: providerType.split('/').pop(),
        groupId,
      });
    }

    for (const [srcId, body] of bodies.entries()) {
      const dependsBlockMatch = body.match(/dependsOn\s*:\s*\[([\s\S]*?)\]/);
      const dependsBlock = dependsBlockMatch ? dependsBlockMatch[1] : '';
      for (const target of nodes) {
        if (target.id === srcId) continue;
        const propRef = new RegExp(`\\b${escapeRegExp(target.id)}\\.(?:id|name|properties)\\b`);
        const depRef = new RegExp(`\\b${escapeRegExp(target.id)}\\b`);
        if (propRef.test(body) || (dependsBlock && depRef.test(dependsBlock))) {
          edges.push({
            id: `e_${edges.length + 1}`,
            source: srcId,
            target: target.id,
            label: 'dependsOn',
            pulse: 'cyan',
          });
        }
      }
    }
  } else if (format === 'docker-compose') {
    const groupId = 'compose_net';
    groups.push({ id: groupId, label: 'Docker Compose Network', subtitle: 'Imported from docker-compose.yml', color: '#326CE5' });
    const lines = input.split(/\r?\n/);
    let inServices = false;
    let serviceIndent: number | null = null;
    let currentSvc: string | null = null;
    let inDepends = false;
    let dependsIndent = 0;
    let dependsChildIndent: number | null = null;
    const svcImages = new Map<string, string>();
    const dependsList: Array<[string, string]> = [];

    for (const line of lines) {
      if (/^\s*#/.test(line) || /^\s*$/.test(line)) continue;
      if (/^services\s*:/.test(line)) {
        inServices = true;
        serviceIndent = null;
        continue;
      }
      if (inServices && /^\S/.test(line)) {
        inServices = false;
        currentSvc = null;
        inDepends = false;
        dependsChildIndent = null;
        continue;
      }
      if (!inServices) continue;

      const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
      if (serviceIndent === null && indent > 0) {
        serviceIndent = indent;
      }

      if (serviceIndent !== null && indent === serviceIndent) {
        const svcMatch = line.trim().match(/^([a-zA-Z0-9_-]+)\s*:/);
        if (svcMatch) {
          currentSvc = svcMatch[1];
          inDepends = false;
          dependsChildIndent = null;
          if (!svcImages.has(currentSvc)) svcImages.set(currentSvc, currentSvc);
          continue;
        }
      }

      if (currentSvc) {
        if (inDepends) {
          if (indent <= dependsIndent) {
            inDepends = false;
            dependsChildIndent = null;
          } else {
            if (dependsChildIndent === null) dependsChildIndent = indent;
            const listItem = line.trim().match(/^-\s+["']?([a-zA-Z0-9_-]+)["']?/);
            const mapItem = line.trim().match(/^([a-zA-Z0-9_-]+)\s*:/);
            if (listItem) {
              dependsList.push([currentSvc, listItem[1]]);
              continue;
            } else if (mapItem && indent === dependsChildIndent) {
              dependsList.push([currentSvc, mapItem[1]]);
              continue;
            }
          }
        }

        const imgMatch = line.match(/^\s+image\s*:\s*["']?([^\s#"']+)["']?/);
        if (imgMatch) {
          svcImages.set(currentSvc, imgMatch[1]);
          continue;
        }
        if (/^\s+depends_on\s*:/.test(line)) {
          inDepends = true;
          dependsIndent = indent;
          dependsChildIndent = null;
        }
      }
    }

    for (const [svc, img] of svcImages.entries()) {
      const iconQuery = img.split(':')[0].split('/').pop() ?? svc;
      nodes.push({
        id: svc,
        icon: resolveIconSlug(iconQuery).id,
        label: cleanLabel(svc),
        subtitle: img !== svc ? img : 'container',
        groupId,
      });
    }
    for (const [src, tgt] of dependsList) {
      if (svcImages.has(src) && svcImages.has(tgt)) {
        edges.push({
          id: `e_${edges.length + 1}`,
          source: src,
          target: tgt,
          label: 'TCP',
          pulse: 'emerald',
        });
      }
    }
  } else {
    // Mermaid flowchart heuristic
    const dirHeader = input.match(/^\s*(?:graph|flowchart)\s+(LR|RL|TD|TB|BT)/im);
    if (dirHeader && /^(TD|TB|BT)$/i.test(dirHeader[1])) {
      direction = 'TB';
    }

    const seen = new Map<string, DiagramNode>();
    const ensureNode = (id: string, label?: string) => {
      if (!seen.has(id)) {
        const display = label?.trim() || cleanLabel(id);
        const n: DiagramNode = {
          id,
          icon: resolveIconSlug(display).id,
          label: display,
        };
        seen.set(id, n);
        nodes.push(n);
      } else if (label && label.trim()) {
        seen.get(id)!.label = label.trim();
      }
    };

    const parseNodeToken = (token: string): { id: string; label?: string } | null => {
      const m = token
        .trim()
        .match(/^([a-zA-Z0-9_-]+)(?:\[\(?["']?([^"'\])]+)["']?\)?\]|\(\[?["']?([^"')]+)["']?\]?\)|\{["']?([^"'}]+)["']?\})?$/);
      if (!m) return null;
      return { id: m[1], label: m[2] || m[3] || m[4] };
    };

    // Parse line by line to support chained edges (A --> B --> C), --> |label|, -.->, ==>, <-->
    const arrowRe = /\s*(<-->|-->|-\.->|==>|--\s*"?([^"-]+?)"?\s*-->)\s*(?:\|([^|]+)\|\s*)?/g;
    for (const rawLine of input.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('%%') || /^(?:graph|flowchart|subgraph|end)\b/i.test(line)) continue;

      const matches = Array.from(line.matchAll(arrowRe));
      if (matches.length === 0) continue;

      let cursor = 0;
      const segments: string[] = [];
      for (const match of matches) {
        segments.push(line.slice(cursor, match.index!));
        cursor = match.index! + match[0].length;
      }
      segments.push(line.slice(cursor));

      for (let i = 0; i < matches.length; i++) {
        const src = parseNodeToken(segments[i]);
        const tgt = parseNodeToken(segments[i + 1]);
        if (!src || !tgt) continue;
        ensureNode(src.id, src.label);
        ensureNode(tgt.id, tgt.label);

        const arrowToken = matches[i][1];
        const edgeLabel = (matches[i][2] || matches[i][3] || '').trim();
        const pulse: PulseColor = /ai|llm|vector|embed/i.test(edgeLabel)
          ? 'emerald'
          : /event|async|queue/i.test(edgeLabel)
          ? 'amber'
          : 'cyan';
        edges.push({
          id: `e_${edges.length + 1}`,
          source: src.id,
          target: tgt.id,
          label: edgeLabel || undefined,
          pulse,
          dashed: arrowToken === '-.->',
          bidirectional: arrowToken === '<-->',
        });
      }
    }
  }

  return {
    format,
    graph: {
      title: `Imported ${format.toUpperCase()} Architecture`,
      theme: 'executive-dark',
      view: 'isometric',
      direction,
      animate: true,
      groups,
      nodes,
      edges,
    },
  };
}
