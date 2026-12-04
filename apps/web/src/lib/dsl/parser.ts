import { resolveIconMatch, resolveIconSlug } from '../catalog';
import { sanitizeHexColor } from '../url-state/codec';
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
  /** Non-fatal issues: icon typos that were fuzzy-matched or fell back, undeclared edge endpoints. */
  warnings: string[];
}

/** Edge ids derived from endpoints stay stable while the user types elsewhere in the DSL. */
function stableEdgeId(source: string, target: string, taken: Set<string>): string {
  const base = `e_${source}__${target}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  taken.add(id);
  return id;
}

const VALID_PULSES = new Set<PulseColor>(['cyan', 'amber', 'emerald', 'rose', 'none']);

function unescapeQuoted(str: string): string {
  return str.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

function escapeQuoted(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
}

/**
 * Strips trailing `//` comments outside quoted strings (preserves `#hex` colors inside brackets).
 */
function stripTrailingComment(line: string): string {
  let inQuotes = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && ch === '/' && line[i + 1] === '/') {
      return line.slice(0, i).trim();
    }
  }
  return line.trim();
}

/**
 * Parses XYZ Diagram DSL into canonical DiagramGraph JSON.
 */
export function parseXyzDsl(source: string): ParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const edgeIds = new Set<string>();
  let title = 'XYZ Architecture Diagram';
  let theme: DiagramTheme = 'executive-dark';
  let view: DiagramView = 'isometric';
  let direction: LayoutDirection = 'LR';
  let animate = true;

  const groups: DiagramGroup[] = [];
  const groupIds = new Set<string>();
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const nodeMap = new Map<string, DiagramNode>();
  const groupStack: string[] = [];

  const lines = source.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
    const raw = stripTrailingComment(trimmed);
    if (!raw) continue;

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
      const val = unescapeQuoted(dirMatch[2].trim().replace(/^["']|["']$/g, ''));
      if (key === 'title') title = val;
      else if (key === 'theme') theme = val === 'executive-light' || val === 'light' ? 'executive-light' : 'executive-dark';
      else if (key === 'view') view = val === '2d' || val === 'flat' ? '2d' : 'isometric';
      else if (key === 'direction') direction = val.toUpperCase() === 'TB' ? 'TB' : 'LR';
      else if (key === 'animate') animate = val.toLowerCase() !== 'false';
      continue;
    }

    // Group declaration: group id "Label" | "Subtitle" [color: #38BDF8] {
    const groupMatch = raw.match(
      /^group\s+([a-zA-Z0-9_-]+)\s+"((?:\\.|[^"\\])*)"(?:\s+\|\s+"((?:\\.|[^"\\])*)")?(?:\s+\[([^\]]+)\])?\s*\{$/
    );
    if (groupMatch) {
      const [, id, rawLabel, rawSubtitle, meta] = groupMatch;
      if (groupIds.has(id)) {
        errors.push(`Line ${i + 1}: Duplicate group id "${id}"`);
        groupStack.push(id);
        continue;
      }
      let color: string | undefined;
      if (meta) {
        const cMatch = meta.match(/color\s*:\s*(#[0-9a-fA-F]{3,6})/i);
        if (cMatch) color = sanitizeHexColor(cMatch[1]);
      }
      groupIds.add(id);
      groups.push({
        id,
        label: unescapeQuoted(rawLabel),
        subtitle: rawSubtitle ? unescapeQuoted(rawSubtitle) : undefined,
        color,
        parentId: groupStack[groupStack.length - 1],
      });
      groupStack.push(id);
      continue;
    }

    // Edge declaration: a -> b: "Label" [pulse: cyan, dashed: true, speed: 1.5]
    const edgeMatch = raw.match(
      /^([a-zA-Z0-9_.-]+)\s*(<->|->|-->)\s*([a-zA-Z0-9_.-]+)(?:\s*:\s*"((?:\\.|[^"\\])*)")?(?:\s*\[([^\]]+)\])?$/
    );
    if (edgeMatch) {
      const [, rawSrc, arrow, rawTgt, rawLabel, meta] = edgeMatch;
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
        const sMatch = meta.match(/speed\s*:\s*([0-9]*\.?[0-9]+)/i);
        if (sMatch) {
          const parsedSpeed = parseFloat(sMatch[1]);
          if (Number.isFinite(parsedSpeed)) {
            speed = Math.max(0.25, Math.min(3, parsedSpeed));
          }
        }
      }

      edges.push({
        id: stableEdgeId(sourceId, targetId, edgeIds),
        source: sourceId,
        target: targetId,
        label: rawLabel ? unescapeQuoted(rawLabel) : undefined,
        pulse,
        dashed,
        speed,
        bidirectional,
      });
      continue;
    }

    // Node declaration: id: vendor/slug "Label" | "Subtitle"
    const nodeMatch = raw.match(
      /^([a-zA-Z0-9_-]+)\s*:\s*([a-zA-Z0-9_/-]+)(?:\s+"((?:\\.|[^"\\])*)")?(?:\s*\|\s+"((?:\\.|[^"\\])*)")?$/
    );
    if (nodeMatch) {
      const [, id, rawIcon, rawLabel, rawSubtitle] = nodeMatch;
      if (nodeMap.has(id)) {
        errors.push(`Line ${i + 1}: Duplicate node id "${id}"`);
        continue;
      }
      const { entry: resolved, match } = resolveIconMatch(rawIcon);
      if (match === 'fuzzy') {
        warnings.push(`Line ${i + 1}: Unknown icon "${rawIcon}", using closest match "${resolved.id}"`);
      } else if (match === 'unknown') {
        warnings.push(`Line ${i + 1}: Unknown icon "${rawIcon}", using "${resolved.id}"`);
      }
      const node: DiagramNode = {
        id,
        icon: resolved.id,
        // An explicit empty label ("") is kept: the inspector lets people clear a label.
        label: rawLabel !== undefined ? unescapeQuoted(rawLabel) : resolved.name,
        subtitle: rawSubtitle ? unescapeQuoted(rawSubtitle) : undefined,
        groupId: groupStack[groupStack.length - 1],
      };
      nodes.push(node);
      nodeMap.set(id, node);
      continue;
    }

    errors.push(`Line ${i + 1}: Could not parse "${raw}"`);
  }

  if (groupStack.length > 0) {
    errors.push(`Unclosed group block(s): ${groupStack.join(', ')}`);
  }

  // Ensure any edge endpoint without an explicit node declaration gets a sensible placeholder node
  const placeholders = new Set<string>();
  for (const edge of edges) {
    for (const end of [edge.source, edge.target]) {
      if (!nodeMap.has(end) && !placeholders.has(end)) placeholders.add(end);
    }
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
    warnings: [
      ...warnings,
      ...Array.from(placeholders, (id) => `Edge endpoint "${id}" has no node declaration; added a placeholder node`),
    ],
  };
}

/**
 * Serializes a canonical DiagramGraph back into clean human-readable XYZ DSL,
 * preserving nested groups, animate: false, pulse: none, and dashed bidirectional edges.
 */
export function serializeXyzDsl(graph: DiagramGraph): string {
  const lines: string[] = [
    `title: ${escapeQuoted(graph.title)}`,
    `theme: ${graph.theme}`,
    `view: ${graph.view}`,
    `direction: ${graph.direction}`,
  ];
  if (!graph.animate) {
    lines.push('animate: false');
  }
  lines.push('');

  const groupedNodeIds = new Set<string>();
  const renderedGroupIds = new Set<string>();
  const groupIdSet = new Set(graph.groups.map((g) => g.id));

  function emitGroup(group: DiagramGroup, depth: number) {
    if (renderedGroupIds.has(group.id)) return;
    renderedGroupIds.add(group.id);
    const indent = '  '.repeat(depth);
    const childIndent = '  '.repeat(depth + 1);
    const sub = group.subtitle ? ` | "${escapeQuoted(group.subtitle)}"` : '';
    const color = group.color ? ` [color: ${sanitizeHexColor(group.color)}]` : '';
    lines.push(`${indent}group ${group.id} "${escapeQuoted(group.label)}"${sub}${color} {`);

    const childNodes = graph.nodes.filter((n) => n.groupId === group.id);
    for (const node of childNodes) {
      groupedNodeIds.add(node.id);
      const nSub = node.subtitle ? ` | "${escapeQuoted(node.subtitle)}"` : '';
      lines.push(`${childIndent}${node.id}: ${node.icon} "${escapeQuoted(node.label)}"${nSub}`);
    }

    const childGroups = graph.groups.filter((g) => g.parentId === group.id);
    for (const childGroup of childGroups) {
      emitGroup(childGroup, depth + 1);
    }

    lines.push(`${indent}}`);
    if (depth === 0) lines.push('');
  }

  const rootGroups = graph.groups.filter((g) => !g.parentId || !groupIdSet.has(g.parentId));
  for (const group of rootGroups) {
    emitGroup(group, 0);
  }
  // Emit any cyclic orphan groups so nothing is lost
  for (const group of graph.groups) {
    if (!renderedGroupIds.has(group.id)) {
      emitGroup(group, 0);
    }
  }

  const ungrouped = graph.nodes.filter((n) => !groupedNodeIds.has(n.id));
  if (ungrouped.length > 0) {
    for (const node of ungrouped) {
      const nSub = node.subtitle ? ` | "${escapeQuoted(node.subtitle)}"` : '';
      lines.push(`${node.id}: ${node.icon} "${escapeQuoted(node.label)}"${nSub}`);
    }
    lines.push('');
  }

  for (const edge of graph.edges) {
    const arrow = edge.bidirectional ? '<->' : edge.dashed ? '-->' : '->';
    const labelPart = edge.label ? `: "${escapeQuoted(edge.label)}"` : '';
    const metaParts: string[] = [];
    if (edge.pulse) metaParts.push(`pulse: ${edge.pulse}`);
    if (edge.bidirectional && edge.dashed) metaParts.push('dashed: true');
    if (edge.speed && edge.speed !== 1) metaParts.push(`speed: ${edge.speed}`);
    const metaStr = metaParts.length > 0 ? ` [${metaParts.join(', ')}]` : '';
    lines.push(`${edge.source} ${arrow} ${edge.target}${labelPart}${metaStr}`);
  }

  return lines.join('\n').trim() + '\n';
}
