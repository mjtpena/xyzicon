import ELKModule from 'elkjs/lib/elk.bundled.js';
import { NODE_HEIGHT, NODE_WIDTH, type DiagramGraph } from '../studio/types';

export { NODE_HEIGHT, NODE_WIDTH };
const GROUP_PAD_TOP = 54;
const GROUP_PAD_SIDE = 34;
const GROUP_PAD_BOTTOM = 34;

const ELKClass = (ELKModule as any)?.default ?? ELKModule;
const elk = new ELKClass();

interface ElkNodeSpec {
  id: string;
  width?: number;
  height?: number;
  layoutOptions?: Record<string, string>;
  children?: ElkNodeSpec[];
}

/**
 * Deterministic hierarchical compound graph layout using ELK.js (`elk.layered`).
 * Handles nested cloud boundary groups (VPCs, VNets, Regions, Subnets) cleanly without overlapping nodes.
 */
export async function computeElkLayout(graph: DiagramGraph): Promise<DiagramGraph> {
  const dir = graph.direction === 'TB' ? 'DOWN' : 'RIGHT';
  const groupIds = new Set(graph.groups.map((g) => g.id));
  const groupById = new Map(graph.groups.map((g) => [g.id, g]));

  // Build hierarchical children map
  const groupChildren = new Map<string, ElkNodeSpec[]>();
  for (const g of graph.groups) {
    groupChildren.set(g.id, []);
  }

  const rootChildren: ElkNodeSpec[] = [];

  for (const node of graph.nodes) {
    const spec: ElkNodeSpec = {
      id: node.id,
      width: node.width ?? NODE_WIDTH,
      height: node.height ?? NODE_HEIGHT,
    };
    if (node.groupId && groupIds.has(node.groupId)) {
      groupChildren.get(node.groupId)!.push(spec);
    } else {
      rootChildren.push(spec);
    }
  }

  const groupSpecs = new Map<string, ElkNodeSpec>();
  for (const g of graph.groups) {
    groupSpecs.set(g.id, {
      id: `group:${g.id}`,
      layoutOptions: {
        'elk.padding': `[top=${GROUP_PAD_TOP},left=${GROUP_PAD_SIDE},bottom=${GROUP_PAD_BOTTOM},right=${GROUP_PAD_SIDE}]`,
        'elk.spacing.nodeNode': '42',
        'elk.layered.spacing.nodeNodeBetweenLayers': '68',
        'elk.direction': dir,
      },
      children: groupChildren.get(g.id) ?? [],
    });
  }

  // Guard against cyclic parentId chains before nesting groupSpecs
  const hasCycle = (startId: string, parentId: string): boolean => {
    const visited = new Set<string>([startId]);
    let cur: string | undefined = parentId;
    while (cur) {
      if (visited.has(cur)) return true;
      visited.add(cur);
      cur = groupById.get(cur)?.parentId;
    }
    return false;
  };

  for (const g of graph.groups) {
    const spec = groupSpecs.get(g.id)!;
    if (g.parentId && groupSpecs.has(g.parentId) && !hasCycle(g.id, g.parentId)) {
      groupSpecs.get(g.parentId)!.children!.push(spec);
    } else {
      rootChildren.push(spec);
    }
  }

  const nodeIdSet = new Set(graph.nodes.map((n) => n.id));
  const elkEdges = graph.edges
    .filter((e) => nodeIdSet.has(e.source) && nodeIdSet.has(e.target) && e.source !== e.target)
    .map((e) => ({
      id: e.id,
      sources: [e.source],
      targets: [e.target],
    }));

  const elkGraph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': dir,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.spacing.nodeNodeBetweenLayers': '86',
      'elk.spacing.nodeNode': '52',
      'elk.spacing.componentComponent': '64',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
    },
    children: rootChildren,
    edges: elkEdges,
  };

  const laidOut = await elk.layout(elkGraph as any);

  const absPos = new Map<string, { x: number; y: number; width: number; height: number }>();

  function collect(el: any, offsetX: number, offsetY: number) {
    const x = el.id === 'root' ? offsetX : (el.x ?? 0) + offsetX;
    const y = el.id === 'root' ? offsetY : (el.y ?? 0) + offsetY;
    if (el.id !== 'root') {
      absPos.set(el.id, {
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(el.width ?? NODE_WIDTH),
        height: Math.round(el.height ?? NODE_HEIGHT),
      });
    }
    if (Array.isArray(el.children)) {
      for (const child of el.children) {
        collect(child, x, y);
      }
    }
  }

  collect(laidOut, 48, 48);

  return {
    ...graph,
    groups: graph.groups.map((g) => {
      const rect = absPos.get(`group:${g.id}`);
      return rect ? { ...g, x: rect.x, y: rect.y, width: rect.width, height: rect.height } : g;
    }),
    nodes: graph.nodes.map((n) => {
      const rect = absPos.get(n.id);
      return rect ? { ...n, x: rect.x, y: rect.y, width: rect.width, height: rect.height } : n;
    }),
  };
}
