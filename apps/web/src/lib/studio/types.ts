export const NODE_WIDTH = 156;
export const NODE_HEIGHT = 112;

export type DiagramTheme = 'executive-dark' | 'executive-light';
export type DiagramView = '2d' | 'isometric';
export type LayoutDirection = 'LR' | 'TB';
export type PulseColor = 'cyan' | 'amber' | 'emerald' | 'rose' | 'none';

export interface DiagramGroup {
  id: string;
  label: string;
  subtitle?: string;
  color?: string;
  parentId?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface DiagramNode {
  id: string;
  icon: string; // e.g. 'azure/azure-cosmos-db'
  label: string;
  subtitle?: string;
  groupId?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  badge?: string;
}

export interface DiagramEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  pulse?: PulseColor;
  speed?: number; // 1 = normal, 0.5 = slow, 2 = fast
  dashed?: boolean;
  bidirectional?: boolean;
}

export interface DiagramGraph {
  title: string;
  theme: DiagramTheme;
  view: DiagramView;
  direction: LayoutDirection;
  animate: boolean;
  groups: DiagramGroup[];
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

export const PULSE_HEX: Record<PulseColor, string> = {
  cyan: '#38BDF8',
  amber: '#F59E0B',
  emerald: '#34D399',
  rose: '#FB7185',
  none: '#64748B',
};

export const DEFAULT_DIAGRAM: DiagramGraph = {
  title: 'Enterprise Agentic RAG & Hybrid Search',
  theme: 'executive-dark',
  view: 'isometric',
  direction: 'LR',
  animate: true,
  groups: [
    {
      id: 'prod_vnet',
      label: 'Production VNet',
      subtitle: '10.0.0.0/16 • Private Link',
      color: '#38BDF8',
    },
  ],
  nodes: [
    {
      id: 'user',
      icon: 'generic/client-web',
      label: 'Enterprise User',
      subtitle: 'SSO • Entra ID',
    },
    {
      id: 'api',
      icon: 'azure/api-management-services',
      label: 'API Gateway',
      subtitle: 'Rate Limit • JWT',
      groupId: 'prod_vnet',
    },
    {
      id: 'orchestrator',
      icon: 'ai/agent-router',
      label: 'Agent Orchestrator',
      subtitle: 'Tool Routing • Guardrails',
      groupId: 'prod_vnet',
    },
    {
      id: 'vec',
      icon: 'ai/vector-db',
      label: 'Vector Index',
      subtitle: 'Hybrid BM25 + HNSW',
      groupId: 'prod_vnet',
    },
    {
      id: 'db',
      icon: 'azure/azure-cosmos-db',
      label: 'Cosmos DB NoSQL',
      subtitle: 'Multi-Region • 99.999%',
      groupId: 'prod_vnet',
    },
    {
      id: 'llm',
      icon: 'ai/llm-model',
      label: 'Foundation LLM',
      subtitle: 'Streaming Inference',
      groupId: 'prod_vnet',
    },
  ],
  edges: [
    { id: 'e1', source: 'user', target: 'api', label: 'HTTPS / JWT', pulse: 'cyan' },
    { id: 'e2', source: 'api', target: 'orchestrator', label: 'gRPC', pulse: 'cyan' },
    { id: 'e3', source: 'orchestrator', target: 'vec', label: 'Hybrid Search', pulse: 'emerald' },
    { id: 'e4', source: 'orchestrator', target: 'db', label: 'State Sync', pulse: 'amber' },
    { id: 'e5', source: 'orchestrator', target: 'llm', label: 'Token Stream', pulse: 'emerald' },
  ],
};
