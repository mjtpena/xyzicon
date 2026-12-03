import LZString from 'lz-string';
import { resolveIconId } from './searchIcons.js';

const BASE_URL = (process.env.XYZICON_BASE_URL || 'https://xyzicon.com').replace(/\/+$/, '');
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeHexColor(color?: string): string | undefined {
  if (!color) return undefined;
  const trimmed = color.trim();
  if (HEX_COLOR_RE.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return undefined;
}

function escapeQuoted(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
}

export interface CreateDiagramInput {
  title: string;
  view?: 'isometric' | '2d';
  theme?: 'executive-dark' | 'executive-light';
  direction?: 'LR' | 'TB';
  groups?: Array<{
    id: string;
    label: string;
    subtitle?: string;
    color?: string;
    parentId?: string;
  }>;
  nodes: Array<{
    id: string;
    icon: string;
    label: string;
    subtitle?: string;
    groupId?: string;
  }>;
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

export function createArchitectureDiagram(input: CreateDiagramInput) {
  const groups = (input.groups ?? []).map((g) => ({
    id: g.id,
    label: g.label,
    subtitle: g.subtitle,
    color: sanitizeHexColor(g.color),
    parentId: g.parentId && g.parentId !== g.id ? g.parentId : undefined,
  }));
  const groupIdSet = new Set(groups.map((g) => g.id));

  const nodes = input.nodes.map((n) => ({
    id: n.id,
    icon: resolveIconId(n.icon),
    label: n.label,
    subtitle: n.subtitle,
    groupId: n.groupId && groupIdSet.has(n.groupId) ? n.groupId : undefined,
  }));
  const nodeIdSet = new Set(nodes.map((n) => n.id));

  const warnings: string[] = [];
  const edges = (input.edges ?? [])
    .filter((e) => {
      if (!nodeIdSet.has(e.source) || !nodeIdSet.has(e.target)) {
        warnings.push(`Dropped edge ${e.source} -> ${e.target}: unknown node ID`);
        return false;
      }
      return true;
    })
    .map((e, i) => ({
      id: `e_${i + 1}`,
      source: e.source,
      target: e.target,
      label: e.label,
      pulse: e.pulse ?? 'cyan',
      dashed: e.dashed ?? false,
      bidirectional: e.bidirectional ?? false,
      speed: typeof e.speed === 'number' && Number.isFinite(e.speed) ? Math.max(0.25, Math.min(3, e.speed)) : 1,
    }));

  const graph = {
    title: input.title || 'XYZ Cloud Architecture',
    theme: input.theme ?? 'executive-dark',
    view: input.view ?? 'isometric',
    direction: input.direction ?? 'LR',
    animate: true,
    groups,
    nodes,
    edges,
  };

  const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(graph));
  const studioUrl = `${BASE_URL}/studio#d=${compressed}`;

  // Generate clean XYZ DSL block preserving nested groups, colors, speed, and dashed bidirectional edges
  const dslLines: string[] = [
    `title: ${escapeQuoted(graph.title)}`,
    `theme: ${graph.theme}`,
    `view: ${graph.view}`,
    `direction: ${graph.direction}`,
    '',
  ];

  const grouped = new Set<string>();
  const renderedGroups = new Set<string>();

  function emitGroup(g: (typeof groups)[number], depth: number) {
    if (renderedGroups.has(g.id)) return;
    renderedGroups.add(g.id);
    const indent = '  '.repeat(depth);
    const childIndent = '  '.repeat(depth + 1);
    const sub = g.subtitle ? ` | "${escapeQuoted(g.subtitle)}"` : '';
    const color = g.color ? ` [color: ${g.color}]` : '';
    dslLines.push(`${indent}group ${g.id} "${escapeQuoted(g.label)}"${sub}${color} {`);
    for (const n of graph.nodes.filter((node) => node.groupId === g.id)) {
      grouped.add(n.id);
      const nSub = n.subtitle ? ` | "${escapeQuoted(n.subtitle)}"` : '';
      dslLines.push(`${childIndent}${n.id}: ${n.icon} "${escapeQuoted(n.label)}"${nSub}`);
    }
    for (const childGroup of groups.filter((cg) => cg.parentId === g.id)) {
      emitGroup(childGroup, depth + 1);
    }
    dslLines.push(`${indent}}`);
    if (depth === 0) dslLines.push('');
  }

  for (const g of groups.filter((grp) => !grp.parentId || !groupIdSet.has(grp.parentId))) {
    emitGroup(g, 0);
  }
  for (const g of groups) {
    if (!renderedGroups.has(g.id)) emitGroup(g, 0);
  }

  const ungrouped = graph.nodes.filter((node) => !grouped.has(node.id));
  if (ungrouped.length > 0) {
    for (const n of ungrouped) {
      const nSub = n.subtitle ? ` | "${escapeQuoted(n.subtitle)}"` : '';
      dslLines.push(`${n.id}: ${n.icon} "${escapeQuoted(n.label)}"${nSub}`);
    }
    dslLines.push('');
  }

  for (const e of graph.edges) {
    const arrow = e.bidirectional ? '<->' : e.dashed ? '-->' : '->';
    const lbl = e.label ? `: "${escapeQuoted(e.label)}"` : '';
    const meta: string[] = [];
    if (e.pulse) meta.push(`pulse: ${e.pulse}`);
    if (e.bidirectional && e.dashed) meta.push('dashed: true');
    if (e.speed && e.speed !== 1) meta.push(`speed: ${e.speed}`);
    const metaStr = meta.length > 0 ? ` [${meta.join(', ')}]` : '';
    dslLines.push(`${e.source} ${arrow} ${e.target}${lbl}${metaStr}`);
  }

  return {
    studioUrl,
    hashPayload: `#d=${compressed}`,
    dsl: dslLines.join('\n').trim(),
    resolvedNodes: graph.nodes.map((n) => ({ id: n.id, icon: n.icon, label: n.label })),
    warnings,
    instructions:
      'Open the Studio URL to inspect the live 3D isometric diagram with animated data pulses. From XYZ Studio you can toggle 2D/3D, switch Dark/Light themes, run ELK auto-layout, and export to .pptx, 1080p .webm video, .gif, .svg, .png, .drawio, or .excalidraw.',
  };
}
