import type { DiagramGraph, DiagramGroup } from '../studio/types';

/** Mermaid node ids must be plain identifiers. */
function mermaidId(id: string): string {
  const clean = id.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[A-Za-z_]/.test(clean) ? clean : `n_${clean}`;
}

/** Mermaid labels are quoted strings; quotes and markup-breaking characters use entity codes. */
function mermaidText(text: string): string {
  return text.replace(/"/g, '#quot;').replace(/</g, '#lt;').replace(/>/g, '#gt;').replace(/\|/g, '#124;');
}

/**
 * Serializes a diagram to a Mermaid `flowchart` (groups become nested `subgraph`s), so diagrams can
 * be pasted into GitHub/GitLab Markdown, Notion or Confluence. Isometric/visual styling is dropped.
 */
export function serializeMermaid(graph: DiagramGraph): string {
  const lines: string[] = [];
  if (graph.title) lines.push('---', `title: ${graph.title.replace(/\n/g, ' ')}`, '---');
  lines.push(`flowchart ${graph.direction === 'TB' ? 'TB' : 'LR'}`);

  const groupIds = new Set(graph.groups.map((g) => g.id));
  const childGroups = new Map<string | undefined, DiagramGroup[]>();
  for (const g of graph.groups) {
    const parent = g.parentId && groupIds.has(g.parentId) ? g.parentId : undefined;
    childGroups.set(parent, [...(childGroups.get(parent) ?? []), g]);
  }

  const nodeLine = (indent: string, n: DiagramGraph['nodes'][number]) => {
    // `<br/>`/`<small>` are intentional markup, so only escape the user text around them.
    const text = n.subtitle
      ? `${mermaidText(n.label)}<br/><small>${mermaidText(n.subtitle)}</small>`
      : mermaidText(n.label);
    return `${indent}${mermaidId(n.id)}["${text}"]`;
  };

  const emitGroup = (g: DiagramGroup, depth: number) => {
    const indent = '  '.repeat(depth);
    const title = g.subtitle ? `${g.label} — ${g.subtitle}` : g.label;
    lines.push(`${indent}subgraph ${mermaidId(`grp_${g.id}`)}["${mermaidText(title)}"]`);
    for (const child of childGroups.get(g.id) ?? []) emitGroup(child, depth + 1);
    for (const n of graph.nodes.filter((node) => node.groupId === g.id)) lines.push(nodeLine(`${indent}  `, n));
    lines.push(`${indent}end`);
  };

  for (const g of childGroups.get(undefined) ?? []) emitGroup(g, 1);
  for (const n of graph.nodes.filter((node) => !node.groupId || !groupIds.has(node.groupId))) {
    lines.push(nodeLine('  ', n));
  }

  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  for (const e of graph.edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) continue;
    const arrow = e.bidirectional ? (e.dashed ? '<-.->' : '<-->') : e.dashed ? '-.->' : '-->';
    const label = e.label ? `|"${mermaidText(e.label)}"|` : '';
    lines.push(`  ${mermaidId(e.source)} ${arrow}${label} ${mermaidId(e.target)}`);
  }

  return `${lines.join('\n')}\n`;
}
