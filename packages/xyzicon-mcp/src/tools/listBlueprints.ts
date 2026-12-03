const BASE_URL = (process.env.XYZICON_BASE_URL || 'https://xyzicon.com').replace(/\/+$/, '');

export const REFERENCE_BLUEPRINTS = [
  { slug: 'enterprise-rag-hybrid-vector-azure', title: 'Enterprise RAG & Hybrid Vector Search on Azure', category: 'AI & Agentic', tier: 'free', vendors: ['azure', 'ai', 'entra'] },
  { slug: 'aws-serverless-event-driven-microservices', title: 'AWS Serverless Event-Driven Microservices', category: 'Cloud Serverless', tier: 'free', vendors: ['aws', 'generic'] },
  { slug: 'multi-agent-mcp-gateway-orchestration', title: 'Multi-Agent MCP Gateway & Tool Orchestration', category: 'AI & Agentic', tier: 'free', vendors: ['ai', 'generic'] },
  { slug: 'gcp-realtime-streaming-lakehouse', title: 'GCP Real-Time Streaming Lakehouse', category: 'Data & Streaming', tier: 'free', vendors: ['gcp', 'generic'] },
  { slug: 'modern-medallion-data-lakehouse', title: 'Modern Medallion Data Lakehouse (Bronze / Silver / Gold)', category: 'Data & Streaming', tier: 'pro', vendors: ['generic', 'aws', 'ai'] },
  { slug: 'multi-region-active-active-failover', title: 'Multi-Region Active-Active Cloud Failover', category: 'Security & Enterprise', tier: 'pro', vendors: ['azure', 'generic'] },
  { slug: 'zero-trust-landing-zone-hub-spoke', title: 'Zero-Trust Enterprise Landing Zone & Hub-Spoke VNet', category: 'Security & Enterprise', tier: 'pro', vendors: ['azure', 'entra', 'generic'] },
  { slug: 'kubernetes-production-gitops-platform', title: 'Kubernetes Production GitOps Platform', category: 'Kubernetes & DevOps', tier: 'pro', vendors: ['k8s', 'generic'] },
  { slug: 'realtime-fraud-detection-feature-store', title: 'Real-Time Fraud Detection & Feature Store Pipeline', category: 'Data & Streaming', tier: 'pro', vendors: ['generic', 'ai'] },
  { slug: 'voice-multimodal-low-latency-ai-agent', title: 'Voice & Multimodal Low-Latency AI Agent Pipeline', category: 'AI & Agentic', tier: 'pro', vendors: ['ai', 'generic'] },
  { slug: 'saas-multi-tenant-isolation-architecture', title: 'SaaS Multi-Tenant Isolation Architecture', category: 'Security & Enterprise', tier: 'pro', vendors: ['aws', 'generic'] },
  { slug: 'hybrid-on-prem-cloud-expressroute-migration', title: 'Hybrid On-Prem to Cloud ExpressRoute Migration', category: 'Security & Enterprise', tier: 'pro', vendors: ['azure', 'generic'] },
  { slug: 'finops-llm-token-gateway-semantic-cache', title: 'FinOps & LLM Token Gateway with Semantic Caching', category: 'AI & Agentic', tier: 'pro', vendors: ['ai', 'generic'] },
  { slug: 'stripe-webhook-idempotent-payment-ledger', title: 'Stripe Webhook Idempotent Payment Ledger', category: 'Cloud Serverless', tier: 'pro', vendors: ['aws', 'generic'] },
  { slug: 'edge-first-global-cdn-distributed-sqlite', title: 'Edge-First Global CDN + Compute + Distributed SQLite', category: 'Cloud Serverless', tier: 'pro', vendors: ['generic', 'aws'] },
  { slug: 'iot-digital-twin-telemetry-scale', title: 'IoT Digital Twin & Telemetry Ingestion at Scale', category: 'Data & Streaming', tier: 'pro', vendors: ['azure', 'generic', 'ai'] },
  { slug: 'healthcare-regulated-pii-redaction-ai-enclave', title: 'Healthcare PII Redaction & Private Link AI Enclave', category: 'Security & Enterprise', tier: 'pro', vendors: ['aws', 'ai', 'generic'] },
  { slug: 'cicd-ephemeral-preview-supply-chain-security', title: 'CI/CD Ephemeral Previews & Supply Chain Security', category: 'Kubernetes & DevOps', tier: 'pro', vendors: ['k8s', 'generic', 'aws'] },
  { slug: 'data-mesh-domain-federation-governance', title: 'Data Mesh Domain-Oriented Federation & Governance', category: 'Data & Streaming', tier: 'pro', vendors: ['generic', 'gcp', 'aws'] },
  { slug: 'b2b-document-intelligence-hitl-workflow', title: 'Automated B2B Document Intelligence & HITL Workflow', category: 'AI & Agentic', tier: 'pro', vendors: ['aws', 'ai', 'generic'] },
  { slug: 'graph-rag-knowledge-assistant-enterprise', title: 'GraphRAG Knowledge Assistant & Entity Resolution', category: 'AI & Agentic', tier: 'pro', vendors: ['azure', 'ai', 'generic'] },
  { slug: 'aws-multi-account-control-tower-security', title: 'AWS Multi-Account Control Tower & Security Hub', category: 'Security & Enterprise', tier: 'pro', vendors: ['aws', 'generic'] },
  { slug: 'gpu-distributed-inference-vllm-cluster', title: 'GPU Distributed LLM Inference Cluster (vLLM / Triton)', category: 'AI & Agentic', tier: 'pro', vendors: ['k8s', 'ai', 'generic'] },
  { slug: 'gcp-cloud-run-global-saas-platform', title: 'GCP Cloud Run Global Multi-Region SaaS Platform', category: 'Cloud Serverless', tier: 'pro', vendors: ['gcp', 'generic'] },
];

export function listReferenceBlueprints(category?: string) {
  const items = category
    ? REFERENCE_BLUEPRINTS.filter((b) => b.category.toLowerCase().includes(category.toLowerCase()))
    : REFERENCE_BLUEPRINTS;
  return items.map((b) => ({
    ...b,
    pageUrl: `${BASE_URL}/blueprints/${b.slug}`,
    studioUrl: `${BASE_URL}/studio?blueprint=${b.slug}`,
  }));
}
