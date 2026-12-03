import { resolveIconSlug } from '../catalog';
import type { DiagramEdge, DiagramGraph, DiagramGroup, DiagramNode, PulseColor } from '../studio/types';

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

  if (format === 'terraform') {
    const resourceRegex = /resource\s+"([^"]+)"\s+"([^"]+)"\s*\{([\s\S]*?)^\}/gm;
    const rawBodies = new Map<string, string>();
    const groupId = 'tf_stack';
    groups.push({ id: groupId, label: 'Terraform Cloud Stack', subtitle: 'Imported from .tf', color: '#38BDF8' });

    let m: RegExpExecArray | null;
    while ((m = resourceRegex.exec(input)) !== null) {
      const [, resType, resName, body] = m;
      const nodeId = `${resType}_${resName}`.replace(/[^a-zA-Z0-9_]/g, '_');
      rawBodies.set(nodeId, body);
      nodes.push({
        id: nodeId,
        icon: mapResourceType(resType),
        label: cleanLabel(resName),
        subtitle: resType,
        groupId,
      });
    }

    // Infer edges by reference mentions inside resource blocks
    const nodeRefs = nodes.map((n) => ({
      id: n.id,
      refPattern: new RegExp(`\\b${n.subtitle}\\.${n.id.replace(`${n.subtitle}_`, '')}\\b`),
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

    // Fallback sequential flow if no explicit cross-references found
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
    const bicepRegex = /resource\s+([a-zA-Z0-9_]+)\s+'([^'@]+)(?:@[^']+)?'\s*=\s*\{([\s\S]*?)^\}/gm;
    const bodies = new Map<string, string>();
    const groupId = 'azure_rg';
    groups.push({ id: groupId, label: 'Azure Resource Group', subtitle: 'Imported from .bicep', color: '#0078D4' });

    let m: RegExpExecArray | null;
    while ((m = bicepRegex.exec(input)) !== null) {
      const [, symName, providerType, body] = m;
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
      for (const target of nodes) {
        if (target.id !== srcId && new RegExp(`\\b${target.id}\\.(?:id|name|properties)`).test(body)) {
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
    let currentSvc: string | null = null;
    let inDepends = false;
    const svcImages = new Map<string, string>();
    const dependsList: Array<[string, string]> = [];

    for (const line of lines) {
      if (/^services\s*:/.test(line)) {
        inServices = true;
        continue;
      }
      if (inServices && /^\S/.test(line) && !line.startsWith('#')) {
        inServices = false;
        currentSvc = null;
        continue;
      }
      if (!inServices) continue;

      const svcMatch = line.match(/^  ([a-zA-Z0-9_-]+)\s*:/);
      if (svcMatch) {
        currentSvc = svcMatch[1];
        inDepends = false;
        if (!svcImages.has(currentSvc)) svcImages.set(currentSvc, currentSvc);
        continue;
      }
      if (currentSvc) {
        const imgMatch = line.match(/^\s+image\s*:\s*([^\s#]+)/);
        if (imgMatch) svcImages.set(currentSvc, imgMatch[1]);
        if (/^\s+depends_on\s*:/.test(line)) {
          inDepends = true;
          continue;
        }
        if (inDepends) {
          const depItem = line.match(/^\s+-\s+([a-zA-Z0-9_-]+)/);
          if (depItem) {
            dependsList.push([currentSvc, depItem[1]]);
          } else if (!/^\s*$/.test(line)) {
            inDepends = false;
          }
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
      } else if (label) {
        seen.get(id)!.label = label.trim();
      }
    };

    const edgeRegex = /([a-zA-Z0-9_-]+)(?:\[(?:"?([^"\]]+)"?)\]|\((?:"?([^")]+)"?)\))?\s*--(?:>|\s*"?([^"-]+)"?\s*-->|\|([^|]+)\|-->)\s*([a-zA-Z0-9_-]+)(?:\[(?:"?([^"\]]+)"?)\]|\((?:"?([^")]+)"?)\))?/g;
    let m: RegExpExecArray | null;
    while ((m = edgeRegex.exec(input)) !== null) {
      const srcId = m[1];
      const srcLabel = m[2] || m[3];
      const edgeLabel = (m[4] || m[5] || '').trim();
      const tgtId = m[6];
      const tgtLabel = m[7] || m[8];
      ensureNode(srcId, srcLabel);
      ensureNode(tgtId, tgtLabel);
      const pulse: PulseColor = /ai|llm|vector|embed/i.test(edgeLabel) ? 'emerald' : /event|async|queue/i.test(edgeLabel) ? 'amber' : 'cyan';
      edges.push({
        id: `e_${edges.length + 1}`,
        source: srcId,
        target: tgtId,
        label: edgeLabel || undefined,
        pulse,
      });
    }
  }

  return {
    format,
    graph: {
      title: `Imported ${format.toUpperCase()} Architecture`,
      theme: 'executive-dark',
      view: 'isometric',
      direction: 'LR',
      animate: true,
      groups,
      nodes,
      edges,
    },
  };
}
