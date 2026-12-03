import { BASE_URL, MAX_SAFE_URL_LENGTH } from './config.js';
import { iconWarnings, type IconResolution } from './catalog.js';
import { encodeDiagramToHash, parseXyzDsl, serializeXyzDsl, type DiagramGraph } from './web.js';

export interface StudioLink {
  studioUrl: string;
  hashPayload: string;
  urlLength: number;
  warnings: string[];
}

/** Encodes a graph into a zero-backend Studio link (same codec as the web app) and checks its size. */
export function buildStudioLink(graph: DiagramGraph): StudioLink {
  const hashPayload = encodeDiagramToHash(graph);
  const studioUrl = `${BASE_URL}/studio${hashPayload}`;
  const warnings: string[] = [];
  if (studioUrl.length > MAX_SAFE_URL_LENGTH) {
    warnings.push(
      `Studio URL is ${(studioUrl.length / 1024).toFixed(1)} KB (over ${MAX_SAFE_URL_LENGTH / 1024} KB); some chat clients, browsers and link shorteners truncate long links. Share the DSL instead, or shorten labels/subtitles.`
    );
  }
  return { studioUrl, hashPayload, urlLength: studioUrl.length, warnings };
}

export function graphStats(graph: DiagramGraph) {
  return { groups: graph.groups.length, nodes: graph.nodes.length, edges: graph.edges.length };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface DslAnalysis {
  graph: DiagramGraph;
  errors: string[];
  warnings: string[];
  undeclaredNodes: string[];
}

/**
 * Parses DSL with the web parser and adds the diagnostics the parser does not report:
 * fuzzy/unknown icons and edges that reference undeclared nodes (the parser silently creates
 * placeholder nodes for those).
 */
export function analyzeDsl(source: string, resolutions: IconResolution[], parsed = parseXyzDsl(source)): DslAnalysis {
  const { graph, errors } = parsed;
  const warnings: string[] = [];

  const isDeclared = (id: string) => new RegExp(`^[ \\t]*${escapeRegExp(id)}[ \\t]*:`, 'm').test(source);
  const endpointIds = new Set(graph.edges.flatMap((e) => [e.source, e.target]));
  const undeclaredNodes = graph.nodes.filter((n) => endpointIds.has(n.id) && !isDeclared(n.id)).map((n) => n.id);
  const undeclaredSet = new Set(undeclaredNodes);
  for (const id of undeclaredNodes) {
    const node = graph.nodes.find((n) => n.id === id)!;
    const edges = graph.edges.filter((e) => e.source === id || e.target === id);
    warnings.push(
      `Edge ${edges.map((e) => `${e.source} -> ${e.target}`).join(', ')} references undeclared node "${id}"; Studio will add a placeholder node with icon "${node.icon}". Declare it as \`${id}: <vendor/icon> "Label"\`.`
    );
  }

  warnings.push(...iconWarnings(resolutions, undeclaredSet));

  for (const e of graph.edges) {
    if (e.source === e.target) warnings.push(`Edge ${e.source} -> ${e.target} is a self-loop and will not be laid out.`);
  }
  if (graph.nodes.length === 0) warnings.push('Diagram has no nodes.');

  return { graph, errors, warnings, undeclaredNodes };
}

// ---------------------------------------------------------------------------------------------
// Structured diagram input (generate_architecture_diagram)
// ---------------------------------------------------------------------------------------------

export interface DiagramInput {
  title: string;
  view?: 'isometric' | '2d';
  theme?: 'executive-dark' | 'executive-light';
  direction?: 'LR' | 'TB';
  animate?: boolean;
  groups?: Array<{ id: string; label: string; subtitle?: string; color?: string; parentId?: string }>;
  nodes: Array<{ id: string; icon: string; label: string; subtitle?: string; groupId?: string }>;
  edges?: Array<{
    source: string;
    target: string;
    label?: string;
    pulse?: 'cyan' | 'amber' | 'emerald' | 'rose' | 'none';
    dashed?: boolean;
    bidirectional?: boolean;
    speed?: number;
  }>;
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function normalizeHex(color: string): string {
  const c = color.trim();
  return c.length === 4 ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c;
}

/**
 * Validates structured input into a DiagramGraph. Every repair (duplicate ids, unknown group or
 * node references, invalid colors) is reported as a warning instead of being applied silently.
 */
export function buildGraphFromInput(
  input: DiagramInput,
  resolveIconId: (raw: string) => string
): { graph: DiagramGraph; warnings: string[] } {
  const warnings: string[] = [];

  const groups: DiagramGraph['groups'] = [];
  const groupIds = new Set<string>();
  for (const g of input.groups ?? []) {
    if (groupIds.has(g.id)) {
      warnings.push(`Duplicate group id "${g.id}": kept the first definition, ignored "${g.label}".`);
      continue;
    }
    groupIds.add(g.id);
    let color: string | undefined;
    if (g.color) {
      if (HEX_COLOR_RE.test(g.color.trim())) color = normalizeHex(g.color);
      else warnings.push(`Group "${g.id}" color "${g.color}" is not a #RGB/#RRGGBB hex color; using the default.`);
    }
    groups.push({ id: g.id, label: g.label, subtitle: g.subtitle, color, parentId: g.parentId });
  }
  for (const g of groups) {
    if (!g.parentId) continue;
    if (g.parentId === g.id || !groupIds.has(g.parentId)) {
      warnings.push(`Group "${g.id}" has unknown parentId "${g.parentId}"; placed at the top level.`);
      g.parentId = undefined;
    }
  }
  // Break parent cycles.
  const groupById = new Map(groups.map((g) => [g.id, g]));
  for (const g of groups) {
    const seen = new Set([g.id]);
    let cur = g.parentId;
    while (cur) {
      if (seen.has(cur)) {
        warnings.push(`Group "${g.id}" is part of a parentId cycle; placed at the top level.`);
        g.parentId = undefined;
        break;
      }
      seen.add(cur);
      cur = groupById.get(cur)?.parentId;
    }
  }

  const nodes: DiagramGraph['nodes'] = [];
  const nodeIds = new Set<string>();
  for (const n of input.nodes) {
    if (nodeIds.has(n.id)) {
      warnings.push(`Duplicate node id "${n.id}": kept the first definition, ignored "${n.label}".`);
      continue;
    }
    nodeIds.add(n.id);
    let groupId = n.groupId;
    if (groupId && !groupIds.has(groupId)) {
      warnings.push(`Node "${n.id}" references unknown group "${groupId}"; placed outside any group.`);
      groupId = undefined;
    }
    nodes.push({ id: n.id, icon: resolveIconId(n.icon), label: n.label, subtitle: n.subtitle, groupId });
  }

  const edges: DiagramGraph['edges'] = [];
  for (const e of input.edges ?? []) {
    const missing = [e.source, e.target].filter((id) => !nodeIds.has(id));
    if (missing.length > 0) {
      warnings.push(`Dropped edge ${e.source} -> ${e.target}: unknown node id ${missing.map((m) => `"${m}"`).join(' and ')}.`);
      continue;
    }
    edges.push({
      id: `e_${edges.length + 1}`,
      source: e.source,
      target: e.target,
      label: e.label,
      pulse: e.pulse ?? 'cyan',
      dashed: e.dashed ?? false,
      bidirectional: e.bidirectional ?? false,
      speed: typeof e.speed === 'number' && Number.isFinite(e.speed) ? Math.max(0.25, Math.min(3, e.speed)) : 1,
    });
  }

  return {
    graph: {
      title: input.title || 'XYZ Cloud Architecture',
      theme: input.theme ?? 'executive-dark',
      view: input.view ?? 'isometric',
      direction: input.direction ?? 'LR',
      animate: input.animate ?? true,
      groups,
      nodes,
      edges,
    },
    warnings,
  };
}

export { serializeXyzDsl };
