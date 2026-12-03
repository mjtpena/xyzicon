import { NODE_HEIGHT, NODE_WIDTH } from '../layout/elk';
import { PULSE_HEX, type DiagramGraph } from '../studio/types';
import { sanitizeHexColor } from '../url-state/codec';
import { computeDiagramBounds, escapeXml, preloadGraphSvgs, utf8ToBase64 } from './svg';

function encodeSvgDataUrl(svg: string): string {
  return `data:image/svg+xml,${utf8ToBase64(svg.trim())}`;
}

function escapeDrawioValue(str: string): string {
  return escapeXml(str).replace(/\r?\n/g, '&#xa;');
}

/**
 * Generates native uncompressed `.drawio` mxGraphModel XML preserving nested groups,
 * relative parent-child coordinates, embedded SVG icons, and labeled connectors.
 */
export async function generateDrawioXml(graph: DiagramGraph): Promise<string> {
  const svgMap = await preloadGraphSvgs(graph);
  const isDark = graph.theme === 'executive-dark';
  const textHex = isDark ? '#F1F5F9' : '#0F172A';
  const bgHex = isDark ? '#090B10' : '#F8FAFC';
  const bounds = computeDiagramBounds({ ...graph, view: '2d' });

  const cells: string[] = [
    `<mxCell id="0"/>`,
    `<mxCell id="1" parent="0"/>`,
  ];

  let nextId = 2;
  const groupCellId = new Map<string, string>();
  const groupById = new Map(graph.groups.map((g) => [g.id, g]));
  const nodeCellId = new Map<string, string>();

  // Pre-assign group IDs so parent references work regardless of group order
  for (const g of graph.groups) {
    groupCellId.set(g.id, String(nextId++));
  }

  // Groups as rounded containers (with parent nesting & relative coordinates)
  for (const g of graph.groups) {
    const cid = groupCellId.get(g.id)!;
    const accent = sanitizeHexColor(g.color, '#38BDF8');
    const parentGroup = g.parentId ? groupById.get(g.parentId) : undefined;
    const parentCid = parentGroup ? groupCellId.get(parentGroup.id)! : '1';
    const gx = (g.x ?? 40) - (parentGroup ? parentGroup.x ?? 40 : 0);
    const gy = (g.y ?? 40) - (parentGroup ? parentGroup.y ?? 40 : 0);
    const gw = g.width ?? 340;
    const gh = g.height ?? 240;
    const label = g.subtitle ? `${g.label} (${g.subtitle})` : g.label;
    const style = `rounded=1;whiteSpace=wrap;html=1;dashed=1;dashPattern=6 4;fillColor=none;strokeColor=${accent};strokeWidth=1.5;verticalAlign=top;align=left;spacingLeft=12;spacingTop=8;fontColor=${accent};fontStyle=1;fontSize=11;container=1;collapsible=0;`;
    cells.push(
      `<mxCell id="${cid}" value="${escapeDrawioValue(label)}" style="${style}" vertex="1" parent="${parentCid}"><mxGeometry x="${gx}" y="${gy}" width="${gw}" height="${gh}" as="geometry"/></mxCell>`
    );
  }

  // Nodes as embedded SVG image cells nested inside their parent group
  for (const node of graph.nodes) {
    const cid = String(nextId++);
    nodeCellId.set(node.id, cid);
    const parentGroup = node.groupId ? groupById.get(node.groupId) : undefined;
    const parentCid = parentGroup ? groupCellId.get(parentGroup.id)! : '1';
    const nx = (node.x ?? 80) - (parentGroup ? parentGroup.x ?? 40 : 0);
    const ny = (node.y ?? 80) - (parentGroup ? parentGroup.y ?? 40 : 0);
    const nw = node.width ?? NODE_WIDTH;
    const svg = svgMap.get(node.icon) ?? '';
    const imgUri = encodeSvgDataUrl(svg);
    const label = node.subtitle ? `${node.label}\n${node.subtitle}` : node.label;
    const style = `shape=image;verticalLabelPosition=bottom;labelBackgroundColor=none;verticalAlign=top;aspect=fixed;imageAspect=0;image=${imgUri};fontColor=${textHex};fontSize=11;fontStyle=1;`;
    cells.push(
      `<mxCell id="${cid}" value="${escapeDrawioValue(label)}" style="${style}" vertex="1" parent="${parentCid}"><mxGeometry x="${Math.round(nx + nw / 2 - 28)}" y="${Math.round(ny + 12)}" width="56" height="56" as="geometry"/></mxCell>`
    );
  }

  // Edges
  for (const edge of graph.edges) {
    const src = nodeCellId.get(edge.source);
    const tgt = nodeCellId.get(edge.target);
    if (!src || !tgt) continue;
    const cid = String(nextId++);
    const stroke = PULSE_HEX[edge.pulse ?? 'cyan'] ?? PULSE_HEX.cyan;
    const dash = edge.dashed ? 'dashed=1;' : '';
    const arrows = edge.bidirectional ? 'startArrow=classic;endArrow=classic;' : 'endArrow=classic;';
    const style = `edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;strokeColor=${stroke};strokeWidth=2;${dash}${arrows}fontColor=${textHex};fontSize=10;labelBackgroundColor=${bgHex};`;
    cells.push(
      `<mxCell id="${cid}" value="${escapeDrawioValue(edge.label ?? '')}" style="${style}" edge="1" parent="1" source="${src}" target="${tgt}"><mxGeometry relative="1" as="geometry"/></mxCell>`
    );
  }

  const pageWidth = Math.max(1600, Math.ceil(bounds.width + Math.abs(bounds.minX) + 80));
  const pageHeight = Math.max(900, Math.ceil(bounds.height + Math.abs(bounds.minY) + 80));

  return `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="xyzicon.com" modified="${new Date().toISOString()}" agent="XYZ Architecture Studio" version="1.0.0">
  <diagram id="xyz-arch" name="${escapeXml(graph.title)}">
    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${pageWidth}" pageHeight="${pageHeight}" background="${bgHex}">
      <root>
        ${cells.join('\n        ')}
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`;
}
