import { NODE_HEIGHT, NODE_WIDTH, type DiagramGraph, type DiagramGroup, type DiagramNode } from './types';

/** Same padding ELK uses for compound group nodes, so manual edits match auto-layout. */
export const GROUP_PAD_TOP = 54;
export const GROUP_PAD_SIDE = 34;
export const GROUP_PAD_BOTTOM = 34;
const NODE_GAP = 52;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const nodeRect = (n: DiagramNode): Rect => ({
  x: n.x ?? 80,
  y: n.y ?? 80,
  width: n.width ?? NODE_WIDTH,
  height: n.height ?? NODE_HEIGHT,
});

function union(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function uniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const clean = base.replace(/[^a-zA-Z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'node';
  if (!used.has(clean)) return clean;
  let i = 2;
  while (used.has(`${clean}_${i}`)) i++;
  return `${clean}_${i}`;
}

/**
 * Re-sizes every group that has members so it wraps its nodes and child groups with ELK's padding.
 * Groups without members keep their current rectangle. Nested groups are resolved bottom-up.
 */
export function refitGroups(graph: DiagramGraph): DiagramGraph {
  if (graph.groups.length === 0) return graph;
  const byId = new Map(graph.groups.map((g) => [g.id, g]));
  const fitted = new Map<string, DiagramGroup>();
  const visiting = new Set<string>();

  const fit = (g: DiagramGroup): DiagramGroup => {
    const done = fitted.get(g.id);
    if (done) return done;
    if (visiting.has(g.id)) return g; // defensive: cyclic parentId
    visiting.add(g.id);
    const memberRects: Rect[] = graph.nodes.filter((n) => n.groupId === g.id).map(nodeRect);
    for (const child of graph.groups) {
      if (child.parentId === g.id && child.id !== g.id) {
        const c = fit(child);
        if (typeof c.x === 'number' && typeof c.y === 'number') {
          memberRects.push({ x: c.x, y: c.y, width: c.width ?? 320, height: c.height ?? 220 });
        }
      }
    }
    const box = union(memberRects);
    const result: DiagramGroup = box
      ? {
          ...g,
          x: Math.round(box.x - GROUP_PAD_SIDE),
          y: Math.round(box.y - GROUP_PAD_TOP),
          width: Math.round(box.width + GROUP_PAD_SIDE * 2),
          height: Math.round(box.height + GROUP_PAD_TOP + GROUP_PAD_BOTTOM),
        }
      : g;
    visiting.delete(g.id);
    fitted.set(g.id, result);
    return result;
  };

  let changed = false;
  const groups = graph.groups.map((g) => {
    const next = fit(byId.get(g.id)!);
    if (
      next.x !== g.x ||
      next.y !== g.y ||
      next.width !== g.width ||
      next.height !== g.height
    ) {
      changed = true;
    }
    return next;
  });
  return changed ? { ...graph, groups } : graph;
}

const CELL_W = NODE_WIDTH + NODE_GAP;
const CELL_H = NODE_HEIGHT + NODE_GAP;

function overlapsAny(r: Rect, others: Rect[], margin = 12): boolean {
  return others.some(
    (o) =>
      r.x < o.x + o.width + margin &&
      r.x + r.width + margin > o.x &&
      r.y < o.y + o.height + margin &&
      r.y + r.height + margin > o.y
  );
}

function groupRect(g: DiagramGroup): Rect | null {
  return typeof g.x === 'number' && typeof g.y === 'number'
    ? { x: g.x, y: g.y, width: g.width ?? 320, height: g.height ?? 220 }
    : null;
}

/**
 * Picks a free position for a new node without disturbing existing manual positions.
 * - `near` (usually the selected node): the closest free cell around it, so the new node lands
 *   where the person is looking.
 * - a group with members: the next free cell of a compact grid over the members (no endless row).
 * - otherwise: the next free cell of a compact grid over the diagram, clear of every group.
 */
export function findFreePosition(
  graph: DiagramGraph,
  groupId?: string,
  near?: { x: number; y: number; width?: number; height?: number }
): { x: number; y: number } {
  const nodeRects = graph.nodes.map(nodeRect);
  // An ungrouped node must not land inside a group's box (it would look like a member).
  const blockers = groupId
    ? nodeRects
    : [...nodeRects, ...graph.groups.map(groupRect).filter((r): r is Rect => r !== null)];
  const free = (x: number, y: number) => !overlapsAny({ x, y, width: NODE_WIDTH, height: NODE_HEIGHT }, blockers);

  if (near) {
    const rings: Array<[number, number]> = [
      [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1],
      [2, 0], [0, 2], [2, 1], [1, 2], [-2, 0], [0, -2], [2, 2], [-2, 2],
    ];
    for (const [dx, dy] of rings) {
      const x = Math.round(near.x + dx * CELL_W);
      const y = Math.round(near.y + dy * CELL_H);
      if (free(x, y)) return { x, y };
    }
  }

  const members = groupId ? graph.nodes.filter((n) => n.groupId === groupId) : [];
  if (groupId && members.length === 0) {
    const g = graph.groups.find((gr) => gr.id === groupId);
    if (g && typeof g.x === 'number' && typeof g.y === 'number') {
      return { x: g.x + GROUP_PAD_SIDE, y: g.y + GROUP_PAD_TOP };
    }
  }

  const scope = groupId ? members.map(nodeRect) : blockers;
  const box = union(scope);
  if (!box) return { x: 48, y: 48 };
  const count = groupId ? members.length : graph.nodes.length;
  const cols = Math.max(3, Math.ceil(Math.sqrt(count + 1)) + (groupId ? 0 : 1));
  const originX = Math.round(box.x);
  const originY = Math.round(box.y);
  for (let i = 0; i < (count + cols) * 4; i++) {
    const x = originX + (i % cols) * CELL_W;
    const y = originY + Math.floor(i / cols) * CELL_H;
    if (free(x, y)) return { x, y };
  }
  return { x: Math.round(box.x + box.width + NODE_GAP), y: Math.round(box.y) };
}

/** Simple deterministic grid used when ELK fails, so the diagram is still usable. */
export function gridFallbackLayout(graph: DiagramGraph): DiagramGraph {
  const cols = Math.max(1, Math.ceil(Math.sqrt(graph.nodes.length)));
  const nodes = graph.nodes.map((n, i) => ({
    ...n,
    x: 48 + (i % cols) * (NODE_WIDTH + 80),
    y: 48 + GROUP_PAD_TOP + Math.floor(i / cols) * (NODE_HEIGHT + 90),
    width: n.width ?? NODE_WIDTH,
    height: n.height ?? NODE_HEIGHT,
  }));
  return refitGroups({ ...graph, nodes });
}

export function removeNode(graph: DiagramGraph, nodeId: string): DiagramGraph {
  return refitGroups({
    ...graph,
    nodes: graph.nodes.filter((n) => n.id !== nodeId),
    edges: graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
  });
}

/** Deletes a group; its nodes and child groups move up to the deleted group's parent. */
export function removeGroup(graph: DiagramGraph, groupId: string): DiagramGraph {
  const group = graph.groups.find((g) => g.id === groupId);
  if (!group) return graph;
  return refitGroups({
    ...graph,
    groups: graph.groups
      .filter((g) => g.id !== groupId)
      .map((g) => (g.parentId === groupId ? { ...g, parentId: group.parentId } : g)),
    nodes: graph.nodes.map((n) => (n.groupId === groupId ? { ...n, groupId: group.parentId } : n)),
  });
}

/** Moves a node into a group (or out of all groups), placing it inside the target group's box. */
export function moveNodeToGroup(graph: DiagramGraph, nodeId: string, groupId: string | undefined): DiagramGraph {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node || node.groupId === groupId) return graph;
  const others = { ...graph, nodes: graph.nodes.filter((n) => n.id !== nodeId) };
  const pos = groupId ? findFreePosition(others, groupId) : { x: node.x, y: node.y };
  return refitGroups({
    ...graph,
    nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, groupId, x: pos.x, y: pos.y } : n)),
  });
}

export function hasEdgeBetween(graph: DiagramGraph, a: string, b: string): boolean {
  return graph.edges.some(
    (e) => (e.source === a && e.target === b) || (e.source === b && e.target === a)
  );
}

export function nextEdgeId(graph: DiagramGraph): string {
  return uniqueId('e', graph.edges.map((e) => e.id).concat('e'));
}

export function addEdge(graph: DiagramGraph, source: string, target: string): { graph: DiagramGraph; id: string | null } {
  if (source === target || hasEdgeBetween(graph, source, target)) return { graph, id: null };
  const id = nextEdgeId(graph);
  return {
    graph: { ...graph, edges: [...graph.edges, { id, source, target, pulse: 'cyan' }] },
    id,
  };
}

/** Pastes a copy of `node` offset from the original; returns the new graph and node id. */
export function pasteNode(
  graph: DiagramGraph,
  node: DiagramNode,
  offset = 32
): { graph: DiagramGraph; id: string } {
  const id = uniqueId(node.id, graph.nodes.map((n) => n.id));
  const groupId = node.groupId && graph.groups.some((g) => g.id === node.groupId) ? node.groupId : undefined;
  const copy: DiagramNode = {
    ...node,
    id,
    groupId,
    x: (node.x ?? 80) + offset,
    y: (node.y ?? 80) + offset,
  };
  return { graph: refitGroups({ ...graph, nodes: [...graph.nodes, copy] }), id };
}

/**
 * Merges a freshly parsed DSL graph into the current one, keeping manual positions.
 * Existing nodes keep their coordinates; new nodes (or nodes that changed group) are placed
 * in free space. Returns `needsLayout` when a full ELK pass is required (direction change, or
 * the current graph has never been laid out).
 */
export function mergeDslEdit(
  prev: DiagramGraph,
  parsed: DiagramGraph
): { graph: DiagramGraph; needsLayout: boolean } {
  const prevPositioned = prev.nodes.length > 0 && prev.nodes.every((n) => typeof n.x === 'number' && typeof n.y === 'number');
  const needsLayout = parsed.direction !== prev.direction || !prevPositioned;
  const prevNodes = new Map(prev.nodes.map((n) => [n.id, n]));
  const prevGroups = new Map(prev.groups.map((g) => [g.id, g]));

  let acc: DiagramGraph = {
    ...parsed,
    groups: parsed.groups.map((g) => ({ ...prevGroups.get(g.id), ...g })),
    nodes: [],
  };
  for (const n of parsed.nodes) {
    const p = prevNodes.get(n.id);
    if (p && p.groupId === n.groupId && typeof p.x === 'number') {
      acc = { ...acc, nodes: [...acc.nodes, { ...p, ...n }] };
    } else {
      const pos = findFreePosition(refitGroups(acc), n.groupId);
      acc = {
        ...acc,
        nodes: [...acc.nodes, { ...p, ...n, x: pos.x, y: pos.y, width: p?.width ?? NODE_WIDTH, height: p?.height ?? NODE_HEIGHT }],
      };
    }
  }
  acc = {
    ...acc,
    groups: acc.groups.map((g) => {
      if (typeof g.x === 'number' || acc.nodes.some((n) => n.groupId === g.id)) return g;
      const pos = findFreePosition(acc);
      return { ...g, x: pos.x, y: pos.y, width: g.width ?? 320, height: g.height ?? 220 };
    }),
  };
  return { graph: refitGroups(acc), needsLayout };
}
