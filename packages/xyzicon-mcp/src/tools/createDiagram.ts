import LZString from 'lz-string';
import { resolveIconId } from './searchIcons.js';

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
  edges: Array<{
    source: string;
    target: string;
    label?: string;
    pulse?: 'cyan' | 'amber' | 'emerald' | 'rose' | 'none';
    dashed?: boolean;
    bidirectional?: boolean;
  }>;
}

export function createArchitectureDiagram(input: CreateDiagramInput) {
  const graph = {
    title: input.title || 'XYZ Cloud Architecture',
    theme: input.theme ?? 'executive-dark',
    view: input.view ?? 'isometric',
    direction: input.direction ?? 'LR',
    animate: true,
    groups: input.groups ?? [],
    nodes: input.nodes.map((n) => ({
      id: n.id,
      icon: resolveIconId(n.icon),
      label: n.label,
      subtitle: n.subtitle,
      groupId: n.groupId,
    })),
    edges: input.edges.map((e, i) => ({
      id: `e_${i + 1}`,
      source: e.source,
      target: e.target,
      label: e.label,
      pulse: e.pulse ?? 'cyan',
      dashed: e.dashed ?? false,
      bidirectional: e.bidirectional ?? false,
    })),
  };

  const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(graph));
  const studioUrl = `https://xyzicon.com/studio#d=${compressed}`;

  // Generate clean XYZ DSL block
  const dslLines: string[] = [
    `title: ${graph.title}`,
    `theme: ${graph.theme}`,
    `view: ${graph.view}`,
    `direction: ${graph.direction}`,
    '',
  ];

  const grouped = new Set<string>();
  for (const g of graph.groups) {
    const sub = g.subtitle ? ` | "${g.subtitle}"` : '';
    dslLines.push(`group ${g.id} "${g.label}"${sub} {`);
    for (const n of graph.nodes.filter((node) => node.groupId === g.id)) {
      grouped.add(n.id);
      const nSub = n.subtitle ? ` | "${n.subtitle}"` : '';
      dslLines.push(`  ${n.id}: ${n.icon} "${n.label}"${nSub}`);
    }
    dslLines.push('}', '');
  }

  for (const n of graph.nodes.filter((node) => !grouped.has(node.id))) {
    const nSub = n.subtitle ? ` | "${n.subtitle}"` : '';
    dslLines.push(`${n.id}: ${n.icon} "${n.label}"${nSub}`);
  }
  dslLines.push('');

  for (const e of graph.edges) {
    const arrow = e.bidirectional ? '<->' : e.dashed ? '-->' : '->';
    const lbl = e.label ? `: "${e.label}"` : '';
    const pulse = e.pulse && e.pulse !== 'none' ? ` [pulse: ${e.pulse}]` : '';
    dslLines.push(`${e.source} ${arrow} ${e.target}${lbl}${pulse}`);
  }

  return {
    studioUrl,
    hashPayload: `#d=${compressed}`,
    dsl: dslLines.join('\n').trim(),
    resolvedNodes: graph.nodes.map((n) => ({ id: n.id, icon: n.icon, label: n.label })),
    instructions:
      'Open the Studio URL to inspect the live 3D isometric diagram with animated data pulses. From XYZ Studio you can toggle 2D/3D, switch Dark/Light themes, run ELK auto-layout, and export to .pptx, 1080p .webm video, .gif, .svg, .png, .drawio, or .excalidraw.',
  };
}
