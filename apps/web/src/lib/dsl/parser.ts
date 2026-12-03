import { resolveIconSlug } from '../catalog';
import type {
  DiagramEdge,
  DiagramGraph,
  DiagramGroup,
  DiagramNode,
  DiagramTheme,
  DiagramView,
  LayoutDirection,
  PulseColor,
} from '../studio/types';

export interface ParseResult {
  graph: DiagramGraph;
  errors: string[];
}

const VALID_PULSES = new Set<PulseColor>(['cyan', 'amber', 'emerald', 'rose', 'none']);

/**
 * Parses XYZ Diagram DSL into canonical DiagramGraph JSON.
 *
 * Example:
 *   title: Enterprise RAG
 *   theme: executive-dark
 *   view: isometric
 *   direction: LR
 *
 *   group prod_vnet "Production VNet (10.0.0.0/16)" {
 *     api: azure/api-management "API Gateway" | "Rate Limit"
 *     db: azure/cosmos-db "Cosmos DB"
 *   }
 *   user: generic/client-web "Enterprise User"
 *   user -> prod_vnet.api: "HTTPS / JWT" [pulse: cyan]
 */
export function parseXyzDsl(source: string): ParseResult {
  const errors: string[] = [];
  let title = 'XYZ Architecture Diagram';
  let theme: DiagramTheme = 'executive-dark';
  let view: DiagramView = 'isometric';
  let direction: LayoutDirection = 'LR';
  let animate = true;

  const groups: DiagramGroup[] = [];
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const nodeMap = new Map<string, DiagramNode>();
  const groupStack: string[] = [];

  const lines = source.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue;

    // Closing brace for group
    if (raw === '}') {
      if (groupStack.length > 0) {
        groupStack.pop();
      } else {
        errors.push(`Line ${i + 1}: Unexpected closing brace '}'`);
      }
      continue;
    }

    // Header directives
    const dirMatch = raw.match(/^(title|theme|view|direction|animate)\s*:\s*(.+)$/i);
    if (dirMatch) {
      const key = dirMatch[1].toLowerCase();
      const val = dirMatch[2].trim().replace(/^["']|["']$/g, '');
      if (key === 'title') title = val;
      else if (key === 'theme') theme = val === 'executive-light' || val === 'light' ? 'executive-light' : 'executive-dark';
      else if (key === 'view') view = val === '2d' || val === 'flat' ? '2d' : 'isometric';
      else if (key === 'direction') direction = val.toUpperCase() === 'TB' ? 'TB' : 'LR';
      else if (key === 'animate') animate = val.toLowerCase() !== 'false';
      continue;
    }

    // Group declaration: group id "Label" [color: #38BDF8] {
    const groupMatch = raw.match(/^group\s+([a-zA-Z0-9_-]+)\s+"([^"]+)"(?:\s+\|\s+"([^"]+)")?(?:\s+\[([^\]]+)\])?\s*\{$/);
    if (groupMatch) {
      const [, id, label, subtitle, meta] = groupMatch;
      let color: string | undefined;
      if (meta) {
        const cMatch = meta.match(/color\s*:\s*([#a-zA-Z0-9]+)/i);
        if (cMatch) color = cMatch[1];
      }
      groups.push({
        id,
        label,
        subtitle,
        color,
        parentId: groupStack[groupStack.length - 1],
      });
      groupStack.push(id);
      continue;
    }

    // Edge declaration: a -> b: "Label" [pulse: cyan, dashed: true]
    const edgeMatch = raw.match(
      /^([a-zA-Z0-9_.-]+)\s*(<->|->|-->)\s*([a-zA-Z0-9_.-]+)(?:\s*:\s*"([^"]*)")?(?:\s*\[([^\]]+)\])?$/
    );
    if (edgeMatch) {
      const [, rawSrc, arrow, rawTgt, label, meta] = edgeMatch;
      const sourceId = rawSrc.includes('.') ? rawSrc.split('.').pop()! : rawSrc;
      const targetId = rawTgt.includes('.') ? rawTgt.split('.').pop()! : rawTgt;

      let pulse: PulseColor = 'cyan';
      let dashed = arrow === '-->';
      let speed = 1;
      const bidirectional = arrow === '<->';

      if (meta) {
        const pMatch = meta.match(/pulse\s*:\s*([a-z]+)/i);
        if (pMatch && VALID_PULSES.has(pMatch[1].toLowerCase() as PulseColor)) {
          pulse = pMatch[1].toLowerCase() as PulseColor;
        }
        if (/dashed\s*:\s*true/i.test(meta)) dashed = true;
        const sMatch = meta.match(/speed\s*:\s*([0-9.]+)/i);
        if (sMatch) speed = Math.max(0.25, Math.min(3, parseFloat(sMatch[1])));
      }

      edges.push({
        id: `e_${edges.length + 1}`,
        source: sourceId,
        target: targetId,
        label: label || undefined,
        pulse,
        dashed,
        speed,
        bidirectional,
      });
      continue;
    }

    // Node declaration: id: vendor/slug "Label" | "Subtitle"
    const nodeMatch = raw.match(
      /^([a-zA-Z0-9_-]+)\s*:\s*([a-zA-Z0-9_/-]+)(?:\s+"([^"]+)")?(?:\s*\|\s*"([^"]+)")?$/
    );
    if (nodeMatch) {
      const [, id, rawIcon, label, subtitle] = nodeMatch;
      const resolved = resolveIconSlug(rawIcon);
      const node: DiagramNode = {
        id,
        icon: resolved.id,
        label: label || resolved.name,
        subtitle: subtitle || undefined,
        groupId: groupStack[groupStack.length - 1],
      };
      nodes.push(node);
      nodeMap.set(id, node);
      continue;
    }

    errors.push(`Line ${i + 1}: Could not parse "${raw}"`);
  }

  // Ensure any edge endpoint without an explicit node declaration gets a sensible placeholder node
  for (const edge of edges) {
    if (!nodeMap.has(edge.source)) {
      const resolved = resolveIconSlug(edge.source);
      const n: DiagramNode = { id: edge.source, icon: resolved.id, label: edge.source };
      nodes.push(n);
      nodeMap.set(edge.source, n);
    }
    if (!nodeMap.has(edge.target)) {
      const resolved = resolveIconSlug(edge.target);
      const n: DiagramNode = { id: edge.target, icon: resolved.id, label: edge.target };
      nodes.push(n);
      nodeMap.set(edge.target, n);
    }
  }

  return {
    graph: {
      title,
      theme,
      view,
      direction,
      animate,
      groups,
      nodes,
      edges,
    },
    errors,
  };
}

/**
 * Serializes a canonical DiagramGraph back into clean human-readable XYZ DSL.
 */
export function serializeXyzDsl(graph: DiagramGraph): string {
  const lines: string[] = [
    `title: ${graph.title}`,
    `theme: ${graph.theme}`,
    `view: ${graph.view}`,
    `direction: ${graph.direction}`,
    '',
  ];

  const groupedNodeIds = new Set<string>();

  for (const group of graph.groups) {
    const sub = group.subtitle ? ` | "${group.subtitle}"` : '';
    const color = group.color ? ` [color: ${group.color}]` : '';
    lines.push(`group ${group.id} "${group.label}"${sub}${color} {`);
    const children = graph.nodes.filter((n) => n.groupId === group.id);
    for (const node of children) {
      groupedNodeIds.add(node.id);
      const nSub = node.subtitle ? ` | "${node.subtitle}"` : '';
      lines.push(`  ${node.id}: ${node.icon} "${node.label}"${nSub}`);
    }
    lines.push('}');
    lines.push('');
  }

  const ungrouped = graph.nodes.filter((n) => !groupedNodeIds.has(n.id));
  if (ungrouped.length > 0) {
    for (const node of ungrouped) {
      const nSub = node.subtitle ? ` | "${node.subtitle}"` : '';
      lines.push(`${node.id}: ${node.icon} "${node.label}"${nSub}`);
    }
    lines.push('');
  }

  for (const edge of graph.edges) {
    const arrow = edge.bidirectional ? '<->' : edge.dashed ? '-->' : '->';
    const labelPart = edge.label ? `: "${edge.label}"` : '';
    const metaParts: string[] = [];
    if (edge.pulse && edge.pulse !== 'none') metaParts.push(`pulse: ${edge.pulse}`);
    if (edge.speed && edge.speed !== 1) metaParts.push(`speed: ${edge.speed}`);
    const metaStr = metaParts.length > 0 ? ` [${metaParts.join(', ')}]` : '';
    lines.push(`${edge.source} ${arrow} ${edge.target}${labelPart}${metaStr}`);
  }

  return lines.join('\n').trim() + '\n';
}
