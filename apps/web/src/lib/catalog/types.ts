/** Every icon vendor, in display order. Single source for the web app, ingest script and MCP server. */
export const VENDOR_IDS = [
  'aws',
  'azure',
  'gcp',
  'k8s',
  'ai',
  'entra',
  'fabric',
  'dynamics365',
  'powerplatform',
  'generic',
] as const;

export type VendorId = (typeof VENDOR_IDS)[number];

export interface IconEntry {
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

export const VENDOR_META: Record<
  VendorId,
  { label: string; short: string; color: string; description: string }
> = {
  aws: {
    label: 'Amazon Web Services',
    short: 'AWS',
    color: '#FF9900',
    description: 'Official AWS Architecture Service, Compute, Storage, Serverless, and Networking icons.',
  },
  azure: {
    label: 'Microsoft Azure',
    short: 'Azure',
    color: '#0078D4',
    description: 'Official Azure Public Service icons for Cloud, AI, Cosmos DB, AKS, and Networking.',
  },
  gcp: {
    label: 'Google Cloud Platform',
    short: 'GCP',
    color: '#4285F4',
    description: 'Official Google Cloud icons for BigQuery, GKE, Vertex AI, Pub/Sub, and Cloud Run.',
  },
  k8s: {
    label: 'Kubernetes & Cloud Native',
    short: 'K8s',
    color: '#326CE5',
    description: 'Kubernetes workloads, Ingress, Service Mesh, Argo CD GitOps, Helm, and Prometheus.',
  },
  entra: {
    label: 'Microsoft Entra',
    short: 'Entra',
    color: '#0EA5E9',
    description: 'Microsoft Entra ID, Governance, Private Access, and Zero-Trust Identity icons.',
  },
  fabric: {
    label: 'Microsoft Fabric',
    short: 'Fabric',
    color: '#117865',
    description: 'Official Microsoft Fabric item icons: Lakehouse, Warehouse, Eventstream, KQL Database, Notebooks, Pipelines and Power BI.',
  },
  dynamics365: {
    label: 'Dynamics 365',
    short: 'Dynamics',
    color: '#0B53CE',
    description: 'Official Dynamics 365 app icons: Sales, Customer Service, Field Service, Finance, Supply Chain and Business Central.',
  },
  powerplatform: {
    label: 'Power Platform & Copilot',
    short: 'Power Platform',
    color: '#742774',
    description: 'Official Power Platform icons: Power Apps, Power Automate, Power Pages, Dataverse, AI Builder and Copilot Studio.',
  },
  ai: {
    label: 'AI & Agentic Stack',
    short: 'AI',
    color: '#34D399',
    description: 'Modern AI primitives: LLMs, MCP Gateways, Agent Orchestrators, Vector DBs, and Guardrails.',
  },
  generic: {
    label: 'Modern Data & Infra',
    short: 'Infra',
    color: '#94A3B8',
    description: 'Vendor-neutral architecture primitives: Kafka, Flink, Databricks, Snowflake, Redis, and Clients.',
  },
};
