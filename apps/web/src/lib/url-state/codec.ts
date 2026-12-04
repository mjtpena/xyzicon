import LZString from 'lz-string';
import type {
  DiagramEdge,
  DiagramGraph,
  DiagramGroup,
  DiagramNode,
  PulseColor,
} from '../studio/types';

const VALID_PULSES = new Set<PulseColor>(['cyan', 'amber', 'emerald', 'rose', 'none']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeHexColor(color: unknown, fallback = '#38BDF8'): string {
  if (typeof color === 'string') {
    const trimmed = color.trim();
    if (HEX_COLOR_RE.test(trimmed)) return trimmed;
    if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
      return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
    }
  }
  return fallback;
}

function finiteOrUndefined(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

function sanitizeGroups(raw: unknown): DiagramGroup[] {
  if (!Array.isArray(raw)) return [];
  const groups: DiagramGroup[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const g = item as Record<string, unknown>;
    if (typeof g.id !== 'string' || !g.id.trim() || seen.has(g.id)) continue;
    seen.add(g.id);
    groups.push({
      id: g.id.trim(),
      label: typeof g.label === 'string' && g.label.trim() ? g.label : g.id.trim(),
      subtitle: typeof g.subtitle === 'string' ? g.subtitle : undefined,
      color: typeof g.color === 'string' ? sanitizeHexColor(g.color) : undefined,
      parentId: typeof g.parentId === 'string' && g.parentId !== g.id ? g.parentId : undefined,
      x: finiteOrUndefined(g.x),
      y: finiteOrUndefined(g.y),
      width: finiteOrUndefined(g.width),
      height: finiteOrUndefined(g.height),
    });
  }

  // Break any parentId cycles or dangling parentIds
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const g of groups) {
    if (!g.parentId || !byId.has(g.parentId)) {
      g.parentId = undefined;
      continue;
    }
    const visited = new Set<string>([g.id]);
    let cur: string | undefined = g.parentId;
    while (cur) {
      if (visited.has(cur)) {
        g.parentId = undefined;
        break;
      }
      visited.add(cur);
      cur = byId.get(cur)?.parentId;
    }
  }
  return groups;
}

function sanitizeNodes(raw: unknown, validGroupIds: Set<string>): DiagramNode[] {
  if (!Array.isArray(raw)) return [];
  const nodes: DiagramNode[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const n = item as Record<string, unknown>;
    if (typeof n.id !== 'string' || !n.id.trim() || seen.has(n.id)) continue;
    seen.add(n.id);
    const groupId = typeof n.groupId === 'string' && validGroupIds.has(n.groupId) ? n.groupId : undefined;
    nodes.push({
      id: n.id.trim(),
      icon: typeof n.icon === 'string' && n.icon.trim() ? n.icon.trim() : 'generic/client-web',
      label: typeof n.label === 'string' && n.label.trim() ? n.label : n.id.trim(),
      subtitle: typeof n.subtitle === 'string' ? n.subtitle : undefined,
      badge: typeof n.badge === 'string' ? n.badge : undefined,
      groupId,
      x: finiteOrUndefined(n.x),
      y: finiteOrUndefined(n.y),
      width: finiteOrUndefined(n.width),
      height: finiteOrUndefined(n.height),
    });
  }
  return nodes;
}

function sanitizeEdges(raw: unknown): DiagramEdge[] {
  if (!Array.isArray(raw)) return [];
  const edges: DiagramEdge[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    if (typeof e.source !== 'string' || typeof e.target !== 'string') continue;
    const pulse: PulseColor =
      typeof e.pulse === 'string' && VALID_PULSES.has(e.pulse as PulseColor)
        ? (e.pulse as PulseColor)
        : 'cyan';
    const rawSpeed = typeof e.speed === 'number' && Number.isFinite(e.speed) ? e.speed : 1;
    edges.push({
      id: typeof e.id === 'string' && e.id.trim() ? e.id.trim() : `e_${i + 1}`,
      source: e.source.trim(),
      target: e.target.trim(),
      label: typeof e.label === 'string' ? e.label : undefined,
      pulse,
      dashed: Boolean(e.dashed),
      bidirectional: Boolean(e.bidirectional),
      speed: Math.max(0.25, Math.min(3, rawSpeed)),
    });
  }
  return edges;
}

export function hasComputedPositions(graph: DiagramGraph): boolean {
  if (graph.nodes.length === 0) return false;
  return graph.nodes.every((n) => typeof n.x === 'number' && typeof n.y === 'number');
}

export function encodeDiagramToHash(graph: DiagramGraph): string {
  const json = JSON.stringify(graph);
  const compressed = LZString.compressToEncodedURIComponent(json);
  return `#d=${compressed}`;
}

/**
 * Validates and sanitises an untrusted diagram object (URL payload, opened .xyz.json file,
 * localStorage autosave). Returns null when the value is not a diagram at all.
 */
export function sanitizeDiagramGraph(raw: unknown): DiagramGraph | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Partial<DiagramGraph>;
  if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) return null;

  const groups = sanitizeGroups(parsed.groups);
  const validGroupIds = new Set(groups.map((g) => g.id));
  const nodes = sanitizeNodes(parsed.nodes, validGroupIds);
  const edges = sanitizeEdges(parsed.edges);

  return {
    title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : 'Untitled Architecture',
    theme: parsed.theme === 'executive-light' ? 'executive-light' : 'executive-dark',
    view: parsed.view === '2d' ? '2d' : 'isometric',
    direction: parsed.direction === 'TB' ? 'TB' : 'LR',
    animate: parsed.animate !== false,
    groups,
    nodes,
    edges,
  };
}

export function decodeDiagramFromHash(hash: string): DiagramGraph | null {
  try {
    const clean = hash.replace(/^#/, '');
    const match = clean.match(/(?:^|&)d=([^&]+)/);
    const payload = match ? match[1] : clean.startsWith('d=') ? clean.slice(2) : null;
    if (!payload) return null;
    const json = LZString.decompressFromEncodedURIComponent(payload);
    if (!json) return null;
    return sanitizeDiagramGraph(JSON.parse(json));
  } catch {
    return null;
  }
}

export function buildShareUrl(graph: DiagramGraph, baseUrl = 'https://xyzicon.com/studio'): string {
  return `${baseUrl}${encodeDiagramToHash(graph)}`;
}
