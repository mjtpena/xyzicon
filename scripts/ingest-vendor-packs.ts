#!/usr/bin/env tsx
/**
 * XYZICON Vendor Icon Ingestion & Normalization Pipeline
 *
 * Ingests official vendor SVG packs from `wwwroot/icons/` (legacy xyzicon.com repo)
 * AND merges curated Kubernetes, AI/Agentic, and Generic primitives from `scripts/seed-icons.ts`.
 *
 * Outputs:
 *   - apps/web/public/icons/<vendor>/<slug>.svg     (optimized standalone SVGs)
 *   - apps/web/src/data/icons/search-index.json     (slim, bundled search index — see SEARCH_INDEX_FORMAT)
 *   - apps/web/public/catalog/<vendor>.json         (lazy per-vendor pack: full entries + inlined core SVGs)
 *   - packages/xyzicon-mcp/src/data/catalog.json    (full catalog for the MCP server)
 *   - packages/xyzicon-mcp/src/data/core-svgs.json  (inlined core SVGs for the MCP server)
 *
 * The web app bundles only the slim index, so the home page never ships SVG
 * markup; Studio and the exporters fetch a vendor pack the first time they
 * need one of that vendor's core SVGs.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { optimize } from 'svgo';
import { SEED_ICONS, type VendorId } from './seed-icons.ts';

export interface CatalogIconEntry {
  id: string;
  vendor: VendorId;
  slug: string;
  name: string;
  category: string;
  aliases: string[];
  tags: string[];
  dominantColor: string;
  svgUrl: string;
  core?: boolean;
}

const ROOT = process.cwd();
const LEGACY_ROOT = path.join(ROOT, 'wwwroot', 'icons');
const PUBLIC_ICONS_DIR = path.join(ROOT, 'apps', 'web', 'public', 'icons');
const DATA_ICONS_DIR = path.join(ROOT, 'apps', 'web', 'src', 'data', 'icons');
const PUBLIC_CATALOG_DIR = path.join(ROOT, 'apps', 'web', 'public', 'catalog');

/**
 * Row layout of `search-index.json` → `icons[]`. Keep in sync with
 * `apps/web/src/lib/catalog/index.ts`. `vendor` and `slug` come from `id`, and
 * `svgUrl` is always `/icons/<id>.svg`, so they are not stored.
 */
export const SEARCH_INDEX_FORMAT = ['id', 'name', 'category', 'aliases', 'tags', 'dominantColor', 'core'] as const;
export type SearchIndexRow = [string, string, string, string[], string[], string, 0 | 1];

const WELL_KNOWN_ALIASES: Record<string, string[]> = {
  // AWS
  'aws/simple-storage-service': ['s3', 'aws-s3', 'bucket', 'object-storage', 'aws_s3_bucket'],
  'aws/lambda': ['aws-lambda', 'serverless', 'function', 'aws_lambda_function'],
  'aws/api-gateway': ['apigw', 'aws-apigw', 'rest-api', 'aws_api_gateway_rest_api'],
  'aws/dynamo-db': ['dynamodb', 'dynamo', 'ddb', 'nosql', 'aws_dynamodb_table'],
  'aws/event-bridge': ['eventbridge', 'event-bus', 'aws_cloudwatch_event_bus'],
  'aws/ec2': ['vm', 'compute', 'instance', 'aws_instance'],
  'aws/rds': ['postgres-aws', 'mysql-aws', 'aws_db_instance'],
  'aws/cloud-front': ['cloudfront', 'cdn', 'cdn-aws', 'aws_cloudfront_distribution'],
  'aws/route-53': ['route53', 'dns-aws', 'aws_route53_zone'],
  'aws/simple-queue-service': ['sqs', 'queue', 'queue-aws', 'aws_sqs_queue'],
  'aws/simple-notification-service': ['sns', 'notifications', 'pubsub-aws', 'aws_sns_topic'],
  'aws/elastic-container-service': ['ecs', 'fargate', 'aws_ecs_cluster', 'containers-aws', 'aws_ecs_service'],
  'aws/elastic-kubernetes-service': ['eks', 'k8s-aws', 'kubernetes-aws', 'aws_eks_cluster'],
  'aws/bedrock': ['aws-ai', 'foundation-models', 'aws_bedrock'],
  'aws/sage-maker': ['sagemaker', 'ml-aws', 'aws_sagemaker'],
  'aws/waf': ['aws-waf', 'firewall-aws'],
  'aws/kinesis-data-streams': ['kinesis', 'streaming-aws'],
  'aws/direct-connect': ['dx', 'hybrid-aws'],
  'aws/io-t-core': ['iot-core', 'iot', 'iot-aws', 'mqtt-aws'],
  'aws/virtual-private-cloud': ['vpc', 'network-aws', 'aws_vpc'],
  'aws/cognito': ['auth-aws', 'aws_cognito_user_pool'],
  'aws/step-functions': ['sfn', 'workflow-aws'],
  'aws/cloud-watch': ['cloudwatch', 'monitoring-aws', 'aws_cloudwatch_log_group'],
  'aws/elasti-cache': ['elasticache', 'redis-aws', 'memcached', 'aws_elasticache_cluster'],
  'aws/elastic-load-balancing': ['elb', 'alb', 'nlb', 'load-balancer', 'aws_lb'],
  'aws/aurora': ['aurora-aws', 'aws_rds_cluster'],
  'aws/secrets-manager': ['secrets-aws', 'kms'],
  // Azure
  'azure/azure-cosmos-db': ['cosmosdb', 'cosmos', 'nosql-azure', 'Microsoft.DocumentDB/databaseAccounts'],
  'azure/api-management-services': ['apim', 'api-management', 'Microsoft.ApiManagement/service'],
  'azure/azure-open-ai': ['azure-openai', 'openai', 'aoai', 'openai-azure', 'gpt-azure'],
  'azure/cognitive-search': ['ai-search', 'azure-ai-search', 'search-azure'],
  'azure/function-apps': ['azure-functions', 'functions', 'serverless-azure'],
  'azure/kubernetes-services': ['aks', 'azure-aks', 'k8s-azure'],
  'azure/front-door-and-cdn-profiles': ['front-door', 'frontdoor', 'cdn-azure'],
  'azure/storage-accounts': ['blob-storage', 'adls', 'storage-azure', 'Microsoft.Storage/storageAccounts'],
  'azure/virtual-networks': ['vnet', 'azure-vnet', 'Microsoft.Network/virtualNetworks'],
  'azure/key-vaults': ['keyvault', 'kv', 'secrets-azure'],
  'azure/event-hubs': ['eventhub', 'streaming-azure'],
  'azure/azure-service-bus': ['service-bus', 'servicebus', 'queue-azure'],
  'azure/container-apps-environments': ['aca', 'container-apps', 'azure-container-apps'],
  'azure/sql-database': ['azure-sql', 'sql-azure'],
  'azure/express-route-circuits': ['expressroute-circuits', 'expressroute', 'hybrid-azure'],
  'azure/firewalls': ['azure-firewall', 'firewall-azure'],
  'azure/io-t-hub': ['iot-hub', 'iothub', 'iot-azure'],
  'azure/digital-twins': ['digital-twin', 'twins-azure'],
  'azure/monitor': ['azure-monitor', 'observability-azure'],
  'azure/app-services': ['webapp', 'app-service'],
  'azure/cache-redis': ['redis', 'azure-redis', 'redis-cache', 'redis-caches'],
  // GCP
  'gcp/bigquery': ['bq', 'warehouse-gcp', 'google_bigquery_dataset'],
  'gcp/cloud-run': ['cloudrun', 'serverless-gcp', 'google_cloud_run_service'],
  'gcp/google-kubernetes-engine': ['gke', 'k8s-gcp', 'google_container_cluster'],
  'gcp/pubsub': ['pub-sub', 'gcp-pubsub', 'google_pubsub_topic'],
  'gcp/dataflow': ['beam', 'streaming-gcp', 'google_dataflow_job'],
  'gcp/vertex-ai': ['vertex', 'ai-gcp', 'gemini-gcp'],
  'gcp/cloud-storage': ['gcs', 'bucket-gcp', 'google_storage_bucket'],
  'gcp/cloud-sql': ['sql-gcp', 'postgres-gcp'],
  'gcp/cloud-spanner': ['spanner', 'global-db-gcp'],
  'gcp/cloud-armor': ['waf-gcp', 'armor'],
  'gcp/cloud-cdn': ['cdn-gcp'],
  'gcp/apigee-api-platform': ['apigee', 'api-gateway-gcp'],
  // Entra
  'entra/microsoft-entra-id': ['entra-id', 'azure-ad', 'aad', 'sso', 'idp'],
  // Microsoft Fabric
  'fabric/lakehouse': ['onelake', 'fabric-lakehouse', 'delta-lake'],
  'fabric/data-warehouse': ['fabric-warehouse', 'warehouse'],
  'fabric/eventstream': ['fabric-eventstream', 'event-stream'],
  'fabric/event-house': ['eventhouse', 'fabric-eventhouse'],
  'fabric/kql-database': ['kusto', 'kql', 'adx', 'azure-data-explorer'],
  'fabric/notebook': ['fabric-notebook', 'spark-notebook'],
  'fabric/pipeline': ['fabric-pipeline', 'data-pipeline'],
  'fabric/semantic-model': ['power-bi-dataset', 'dataset', 'semantic-model'],
  'fabric/report': ['power-bi-report', 'powerbi', 'power-bi'],
  'fabric/data-agent': ['fabric-data-agent'],
  // Dynamics 365 & Power Platform
  'dynamics365/dynamics-365': ['d365', 'dynamics', 'crm', 'erp'],
  'dynamics365/sales': ['d365-sales', 'dynamics-crm'],
  'dynamics365/customer-services': ['d365-customer-service', 'customer-service'],
  'dynamics365/business-central': ['d365-business-central', 'bc'],
  'powerplatform/power-apps': ['powerapps', 'canvas-app', 'model-driven-app'],
  'powerplatform/power-automate': ['flow', 'microsoft-flow', 'powerautomate'],
  'powerplatform/dataverse': ['cds', 'common-data-service'],
  'powerplatform/copilot-studio': ['power-virtual-agents', 'pva', 'copilot'],
};

const CORE_SLUGS = new Set([
  // AWS
  'aws/simple-storage-service', 'aws/lambda', 'aws/api-gateway', 'aws/dynamo-db',
  'aws/event-bridge', 'aws/ec2', 'aws/rds', 'aws/cloud-front', 'aws/route-53',
  'aws/simple-queue-service', 'aws/simple-notification-service', 'aws/elastic-container-service', 'aws/elastic-kubernetes-service', 'aws/bedrock', 'aws/sage-maker',
  'aws/waf', 'aws/kinesis-data-streams', 'aws/direct-connect', 'aws/io-t-core',
  'aws/virtual-private-cloud', 'aws/cognito', 'aws/step-functions', 'aws/secrets-manager',
  'aws/elastic-load-balancing', 'aws/cloud-watch', 'aws/elasti-cache', 'aws/aurora',
  // Azure
  'azure/azure-cosmos-db', 'azure/api-management-services', 'azure/azure-open-ai',
  'azure/cognitive-search', 'azure/function-apps', 'azure/kubernetes-services',
  'azure/front-door-and-cdn-profiles', 'azure/storage-accounts', 'azure/virtual-networks',
  'azure/key-vaults', 'azure/event-hubs', 'azure/azure-service-bus', 'azure/container-apps-environments',
  'azure/sql-database', 'azure/express-route-circuits', 'azure/firewalls', 'azure/io-t-hub',
  'azure/digital-twins', 'azure/monitor', 'azure/app-services', 'azure/application-gateways',
  'azure/azure-databricks', 'azure/azure-synapse-analytics', 'azure/private-link',
  'azure/bastions', 'azure/cache-redis',
  // GCP
  'gcp/bigquery', 'gcp/cloud-run', 'gcp/google-kubernetes-engine', 'gcp/pubsub',
  'gcp/dataflow', 'gcp/vertex-ai', 'gcp/cloud-storage', 'gcp/cloud-sql',
  'gcp/cloud-spanner', 'gcp/cloud-armor', 'gcp/cloud-cdn', 'gcp/apigee-api-platform',
  'gcp/cloud-functions', 'gcp/cloud-load-balancing', 'gcp/cloud-monitoring',
  // Entra
  'entra/microsoft-entra-id', 'entra/microsoft-entra-id-governance',
  'entra/microsoft-entra-private-access', 'entra/microsoft-entra-verified-id',
]);

const INLINED_VENDORS = new Set<VendorId>(['entra', 'fabric', 'dynamics365', 'powerplatform']);

function slugify(input: string): string {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

function titleCase(slug: string): string {
  const UPPER = new Set(['aws', 'ec2', 'ecs', 'eks', 'rds', 'sqs', 'sns', 'vpc', 'waf', 'cdn', 'dns', 'iot', 'kms', 'iam', 's3', 'api', 'sql', 'ai', 'ml', 'db', 'vm', 'ad', 'id', 'ip', 'ddos', 'gcp', 'gke', 'aks', 'cli', 'sdk', 'mcp', 'llm', 'rag', 'gpu', 'pii', 'hpa', 'pvc', 'sso']);
  return slug
    .split('-')
    .filter(Boolean)
    .map((w) => (UPPER.has(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

/** Display words straight from the vendor's file name: `Amazon-DynamoDB_Table` → `DynamoDB Table`. */
function wordsFromFileName(clean: string): string {
  return clean.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The file name lower-cased without splitting CamelCase (`CloudFront` → `cloudfront`). Our slugs split
 * CamelCase (`cloud-front`) and stay that way for stable URLs, so this joined form is added as an alias:
 * it is what people type when they search.
 */
function joinedSlug(clean: string): string {
  return clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const CATEGORY_FIXES: Record<string, string> = {
  'Networking Content Delivery': 'Networking & Content Delivery',
  'Security Identity': 'Security, Identity & Compliance',
  'Security Identity Compliance': 'Security, Identity & Compliance',
  'Front End Web Mobile': 'Front-End Web & Mobile',
  'Management Governance': 'Management & Governance',
  'Management Tools': 'Management & Governance',
  'Migration Modernization': 'Migration & Modernization',
  'Io T': 'Internet of Things',
  'Internet Of Things': 'Internet of Things',
  'IOT': 'Internet of Things',
  'Devops': 'DevOps',
  'Cloud Financial Management': 'Cloud Financial Management',
};

/** Cleans a raw folder name into a readable category (`Res_Networking-Content-Delivery` → `Networking & Content Delivery`). */
function prettyCategory(raw: string): string {
  if (/^(Arch-?)?Category/i.test(raw)) return 'Service Categories';
  const words = raw
    .replace(/^(Arch|Res)[_-]/i, '')
    // `AI_+_Machine_Learning`, `AI _ Machine Learning`, `Compute + Containers`
    .replace(/\s*(?:_\+_|\+|_&_|&)\s*|\s+_\s+/g, ' & ')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+and\s+/gi, ' & ')
    .replace(/\s+/g, ' ')
    .trim();
  const titled = words
    .split(' ')
    .map((w) => (w === '&' ? w : titleCase(slugify(w))))
    .join(' ');
  return CATEGORY_FIXES[titled] ?? titled;
}

function extractDominantColor(svg: string, fallback: string): string {
  const matches = svg.match(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g) ?? [];
  for (const hex of matches) {
    const low = hex.toLowerCase();
    if (low === '#fff' || low === '#ffffff' || low === '#000' || low === '#000000' || low === '#f2f2f2') continue;
    return hex;
  }
  return fallback;
}

function optimizeSvg(rawSvg: string, uniqueId: string): string {
  const hash = crypto.createHash('md5').update(uniqueId).digest('hex').slice(0, 6);
  const cleaned = rawSvg
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .trim();
  if (cleaned.length > 45000) {
    // Fast-path for huge vendor SVGs to avoid SVGO backtracking stalls
    return /viewBox=/i.test(cleaned) ? cleaned : cleaned.replace(/<svg\b/, '<svg viewBox="0 0 64 64"');
  }
  try {
    const result = optimize(cleaned, {
      multipass: false,
      plugins: [
        {
          name: 'preset-default',
          params: {
            overrides: {
              removeViewBox: false,
            },
          },
        },
        {
          name: 'prefixIds',
          params: {
            prefix: `x${hash}_`,
            delim: '',
          },
        },
        'removeScriptElement',
        'removeDimensions',
      ],
    });
    let svg = result.data.trim();
    if (!/viewBox=/i.test(svg)) {
      svg = svg.replace(/<svg\b/, '<svg viewBox="0 0 64 64"');
    }
    return svg;
  } catch {
    return cleaned;
  }
}

function walkSvgs(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  // Sort so the first-registered duplicate (and thus dominantColor) is the same on every OS.
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSvgs(full));
    } else if (entry.name.toLowerCase().endsWith('.svg')) {
      results.push(full);
    }
  }
  return results;
}

function collectLegacyIcons(): Array<{
  vendor: VendorId;
  slug: string;
  name: string;
  category: string;
  rawPath: string;
  priority: number;
  fallbackColor: string;
  altSlug?: string;
}> {
  const picked = new Map<string, {
    vendor: VendorId;
    slug: string;
    name: string;
    category: string;
    rawPath: string;
    priority: number;
    fallbackColor: string;
    altSlug?: string;
  }>();

  const register = (item: {
    vendor: VendorId;
    slug: string;
    name: string;
    category: string;
    rawPath: string;
    priority: number;
    fallbackColor: string;
    altSlug?: string;
  }) => {
    const key = `${item.vendor}/${item.slug}`;
    const existing = picked.get(key);
    if (!existing || item.priority > existing.priority) {
      picked.set(key, item);
    }
  };

  // 1. AWS — prefer Architecture-Service-Icons _64.svg, strip Arch_ / Amazon- / AWS-
  const awsDir = path.join(LEGACY_ROOT, 'aws');
  for (const file of walkSvgs(awsDir)) {
    const rel = path.relative(awsDir, file).replace(/\\/g, '/');
    const base = path.basename(file, '.svg');
    if (/_Dark$|_Light$/i.test(base)) continue;
    if (rel.includes('Architecture-Group-Icons') && !base.includes('VPC') && !base.includes('AWS-Cloud')) continue;
    let priority = 1;
    if (base.endsWith('_64')) priority = 10;
    else if (base.endsWith('_48')) priority = 8;
    else if (base.endsWith('_32')) priority = 5;
    else if (base.endsWith('_16')) continue; // skip 16px tiny duplicates
    if (rel.includes('Architecture-Service-Icons')) priority += 5;

    let clean = base
      .replace(/^(Arch|Res|Category)_/i, '')
      .replace(/_(64|48|32|16)$/i, '')
      .replace(/^(Amazon|AWS)-/i, '');
    const slug = slugify(clean);
    if (!slug || slug.length < 2) continue;

    const parts = rel.split('/');
    const rawCat = parts.length > 2 ? parts[1] : 'Cloud Services';
    register({
      vendor: 'aws',
      slug,
      altSlug: joinedSlug(clean),
      name: `AWS ${wordsFromFileName(clean)}`,
      category: prettyCategory(rawCat),
      rawPath: file,
      priority,
      fallbackColor: '#FF9900',
    });
  }

  // 2. Azure — strip leading numeric prefix & `-icon-service-`
  const azureDir = path.join(LEGACY_ROOT, 'azure');
  for (const file of walkSvgs(azureDir)) {
    const rel = path.relative(azureDir, file).replace(/\\/g, '/');
    const base = path.basename(file, '.svg');
    const clean = base.replace(/^\d+-icon-service-/i, '');
    const slug = slugify(clean);
    if (!slug || slug.length < 2) continue;
    const parts = rel.split('/');
    const rawCat = parts.length >= 2 ? parts[parts.length - 2] : 'Azure Services';
    const words = wordsFromFileName(clean);
    register({
      vendor: 'azure',
      slug,
      altSlug: joinedSlug(clean),
      name: /^Azure /i.test(words) ? words : `Azure ${words}`,
      category: prettyCategory(rawCat.replace(/\+/g, ' and ')),
      rawPath: file,
      priority: 10,
      fallbackColor: '#0078D4',
    });
  }

  // 3. GCP — prefer color SVGs, strip -512-color
  const gcpDir = path.join(LEGACY_ROOT, 'gcp');
  for (const file of walkSvgs(gcpDir)) {
    const rel = path.relative(gcpDir, file).replace(/\\/g, '/');
    const base = path.basename(file, '.svg');
    if (/-mono$/i.test(base) || /black/i.test(base)) continue;
    const priority = /-color$/i.test(base) ? 10 : 6;
    const clean = base.replace(/-(512|256|128|64|48|32)-(color|mono)$/i, '').replace(/-(512|256|color)$/i, '');
    const slug = slugify(clean);
    if (!slug || slug.length < 2) continue;
    const parts = rel.split('/');
    const rawCat = parts.length >= 2 ? parts[parts.length - 2] : 'Google Cloud';
    register({
      vendor: 'gcp',
      slug,
      name: `GCP ${titleCase(slug)}`,
      category: prettyCategory(rawCat === 'SVG' ? (parts[parts.length - 3] ?? 'Google Cloud') : rawCat),
      rawPath: file,
      priority,
      fallbackColor: '#4285F4',
    });
  }

  // 4. Entra — prefer color icons
  const entraDir = path.join(LEGACY_ROOT, 'entra');
  for (const file of walkSvgs(entraDir)) {
    const rel = path.relative(entraDir, file).replace(/\\/g, '/');
    const base = path.basename(file, '.svg');
    const isColor = /color/i.test(rel) || /color/i.test(base);
    const clean = base
      .replace(/\s+(BW|color)\s+icon/gi, '')
      .replace(/\s+filled/gi, '')
      .replace(/\s*\(product family\)/gi, '');
    const slug = slugify(clean);
    if (!slug || slug.length < 2) continue;
    register({
      vendor: 'entra',
      slug,
      name: titleCase(slug),
      category: 'Identity & Access',
      rawPath: file,
      priority: isColor ? 10 : 2,
      fallbackColor: '#0078D4',
    });
  }

  // 5. Microsoft Fabric — item icons only (the pack also ships ~500 generic Fluent UI glyphs)
  const fabricDir = path.join(LEGACY_ROOT, 'fabric');
  const fabricCategory = (slug: string): string => {
    if (/event|kql|real-time|streaming|activator/.test(slug)) return 'Real-Time Intelligence';
    if (/report|dashboard|scorecard|semantic-model|metric|datamart|exploration|app/.test(slug)) return 'Power BI';
    if (/warehouse|sql|mirrored|database/.test(slug)) return 'Data Warehouse & Databases';
    if (/pipeline|dataflow|copy-job|data-factory|connector/.test(slug)) return 'Data Factory';
    if (/agent/.test(slug)) return 'AI Agents';
    if (/lakehouse|notebook|spark|environment|experiment|model|graph|function|variable/.test(slug)) return 'Data Engineering & Science';
    return 'Fabric Platform';
  };
  for (const file of walkSvgs(fabricDir)) {
    const base = path.basename(file, '.svg');
    const m = base.match(/^(.+)_(\d+)_item$/);
    if (!m) continue;
    const slug = slugify(m[1].replace(/_/g, '-'));
    if (!slug || slug === 'generic-placeholder') continue;
    register({
      vendor: 'fabric',
      slug,
      name: `Fabric ${titleCase(slug)}`,
      category: fabricCategory(slug),
      rawPath: file,
      priority: Number(m[2]), // prefer the largest (64px) artwork
      fallbackColor: '#117865',
    });
  }

  // 6. Dynamics 365 and 7. Power Platform — `<CamelName>_scalable.svg` product icons
  const camelSlug = (name: string) =>
    slugify(name.replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2').replace(/([a-zA-Z])(\d)/g, '$1-$2'));
  for (const [vendor, dir, prefix, category, color] of [
    ['dynamics365', 'dynamics365', 'Dynamics 365', 'Business Applications', '#0B53CE'],
    ['powerplatform', 'powerplatform', '', 'Low-Code & Copilot', '#742774'],
  ] as const) {
    for (const file of walkSvgs(path.join(LEGACY_ROOT, dir))) {
      const base = path.basename(file, '.svg').replace(/_scalable$/i, '');
      const slug = camelSlug(base);
      if (!slug || slug.length < 2) continue;
      const title = titleCase(slug).replace(/\bAi\b/g, 'AI');
      const isFamily = slug === 'dynamics-365' || slug === 'power-platform';
      register({
        vendor,
        slug,
        name: isFamily || !prefix ? title : `${prefix} ${title}`,
        category,
        rawPath: file,
        priority: 10,
        fallbackColor: color,
      });
    }
  }

  return Array.from(picked.values());
}

function main() {
  fs.mkdirSync(PUBLIC_ICONS_DIR, { recursive: true });
  fs.mkdirSync(DATA_ICONS_DIR, { recursive: true });

  const catalog: CatalogIconEntry[] = [];
  const coreSvgs: Record<string, string> = {};
  const seenIds = new Set<string>();

  // 1. Write curated seed icons (k8s, ai, generic) — always included in coreSvgs
  for (const seed of SEED_ICONS) {
    const id = `${seed.vendor}/${seed.slug}`;
    seenIds.add(id);
    const optimized = optimizeSvg(seed.svgInline, id);
    const vendorDir = path.join(PUBLIC_ICONS_DIR, seed.vendor);
    fs.mkdirSync(vendorDir, { recursive: true });
    fs.writeFileSync(path.join(vendorDir, `${seed.slug}.svg`), optimized, 'utf8');

    coreSvgs[id] = optimized;
    catalog.push({
      id,
      vendor: seed.vendor,
      slug: seed.slug,
      name: seed.name,
      category: seed.category,
      aliases: seed.aliases,
      tags: seed.tags,
      dominantColor: seed.dominantColor,
      svgUrl: `/icons/${seed.vendor}/${seed.slug}.svg`,
      core: true,
    });
  }

  // 2. Ingest deduplicated official vendor icons (aws, azure, gcp, entra, fabric, dynamics365, powerplatform)
  const legacyItems = collectLegacyIcons();
  let migratedCount = 0;

  for (const item of legacyItems) {
    const id = `${item.vendor}/${item.slug}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const rawSvg = fs.readFileSync(item.rawPath, 'utf8');
    const optimized = optimizeSvg(rawSvg, id);
    const vendorDir = path.join(PUBLIC_ICONS_DIR, item.vendor);
    fs.mkdirSync(vendorDir, { recursive: true });
    fs.writeFileSync(path.join(vendorDir, `${item.slug}.svg`), optimized, 'utf8');

    const extraAliases = WELL_KNOWN_ALIASES[id] ?? [];
    const slugTokens = item.slug.split('-').filter((t) => t.length > 1);
    const isCore = CORE_SLUGS.has(id);

    // Small official product sets are inlined into their vendor pack so they render without extra fetches.
    if (isCore || INLINED_VENDORS.has(item.vendor)) {
      coreSvgs[id] = optimized;
    }

    catalog.push({
      id,
      vendor: item.vendor,
      slug: item.slug,
      name: item.name,
      category: item.category,
      aliases: Array.from(
        new Set([item.slug, ...(item.altSlug && item.altSlug !== item.slug ? [item.altSlug] : []), ...extraAliases])
      ),
      tags: Array.from(new Set([item.vendor, ...slugTokens, ...item.category.toLowerCase().split(/\s+/)])),
      dominantColor: extractDominantColor(optimized, item.fallbackColor),
      svgUrl: `/icons/${item.vendor}/${item.slug}.svg`,
      ...(isCore ? { core: true } : {}),
    });
    migratedCount++;
  }

  // Sort catalog: core icons first, then alphabetically by vendor/name
  catalog.sort((a, b) => {
    if (a.core && !b.core) return -1;
    if (!a.core && b.core) return 1;
    return a.id.localeCompare(b.id);
  });

  const rows: SearchIndexRow[] = catalog.map((e) => [
    e.id,
    e.name,
    e.category,
    e.aliases,
    e.tags,
    e.dominantColor,
    e.core ? 1 : 0,
  ]);
  fs.writeFileSync(
    path.join(DATA_ICONS_DIR, 'search-index.json'),
    `{"version":1,"format":${JSON.stringify(SEARCH_INDEX_FORMAT)},"icons":[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`,
    'utf8'
  );
  // Remove the pre-split bundled files if an older checkout left them behind.
  for (const legacy of ['catalog.json', 'core-svgs.json']) {
    fs.rmSync(path.join(DATA_ICONS_DIR, legacy), { force: true });
  }

  fs.rmSync(PUBLIC_CATALOG_DIR, { recursive: true, force: true });
  fs.mkdirSync(PUBLIC_CATALOG_DIR, { recursive: true });
  const vendors = Array.from(new Set(catalog.map((e) => e.vendor))).sort();
  for (const vendor of vendors) {
    const icons = catalog.filter((e) => e.vendor === vendor);
    const svgs: Record<string, string> = {};
    for (const icon of icons) {
      if (coreSvgs[icon.id]) svgs[icon.id] = coreSvgs[icon.id];
    }
    fs.writeFileSync(
      path.join(PUBLIC_CATALOG_DIR, `${vendor}.json`),
      JSON.stringify({ version: 1, vendor, icons, svgs }),
      'utf8'
    );
  }

  const mcpDataDir = path.join(ROOT, 'packages', 'xyzicon-mcp', 'src', 'data');
  fs.mkdirSync(mcpDataDir, { recursive: true });
  fs.writeFileSync(path.join(mcpDataDir, 'catalog.json'), JSON.stringify(catalog, null, 2), 'utf8');
  fs.writeFileSync(path.join(mcpDataDir, 'core-svgs.json'), JSON.stringify(coreSvgs), 'utf8');

  // Summary by vendor
  const counts: Record<string, number> = {};
  for (const entry of catalog) {
    counts[entry.vendor] = (counts[entry.vendor] ?? 0) + 1;
  }
  console.log(`Synced ${catalog.length} total normalized icons (${SEED_ICONS.length} seed + ${migratedCount} migrated legacy).`);
  console.log(`Core inlined SVGs: ${Object.keys(coreSvgs).length} (in apps/web/public/catalog/<vendor>.json)`);
  console.log('By vendor:', counts);
}

main();
