import { NODE_HEIGHT, NODE_WIDTH } from '../layout/elk';
import { PULSE_HEX, type DiagramGraph } from '../studio/types';
import { preloadGraphSvgs } from './svg';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function encodeSvgDataUrl(svg: string): string {
  const b64 =
    typeof btoa === 'function'
      ? btoa(unescape(encodeURIComponent(svg.trim())))
      : Buffer.from(svg.trim(), 'utf8').toString('base64');
  return `data:image/svg+xml,${b64}`;
}

/**
 * Generates native uncompressed `.drawio` mxGraphModel XML preserving groups,
 * node coordinates, embedded SVG icons, and labeled connectors.
 */
export async function generateDrawioXml(graph: DiagramGraph): Promise<string> {
  const svgMap = await preloadGraphSvgs(graph);
  const isDark = graph.theme === 'executive-dark';
  const textHex = isDark ? '#F1F5F9' : '#0F172A';
  const bgHex = isDark ? '#090B10' : '#F8FAFC';

  const cells: string[] = [
    `<mxCell id="0"/>`,
    `<mxCell id="1" parent="0"/>`,
  ];

  let nextId = 2;
  const groupCellId = new Map<string, string>();
  const nodeCellId = new Map<string, string>();

  // Groups as rounded containers
  for (const g of graph.groups) {
    const cid = String(nextId++);
    groupCellId.set(g.id, cid);
    const accent = g.color || '#38BDF8';
    const gx = g.x ?? 40;
    const gy = g.y ?? 40;
    const gw = g.width ?? 340;
    const gh = g.height ?? 240;
    const label = g.subtitle ? `${g.label} (${g.subtitle})` : g.label;
    const style = `rounded=1;whiteSpace=wrap;html=1;dashed=1;dashPattern=6 4;fillColor=none;strokeColor=${accent};strokeWidth=1.5;verticalAlign=top;align=left;spacingLeft=12;spacingTop=8;fontColor=${accent};fontStyle=1;fontSize=11;`;
    cells.push(
      `<mxCell id="${cid}" value="${escapeXml(label)}" style="${style}" vertex="1" parent="1"><mxGeometry x="${gx}" y="${gy}" width="${gw}" height="${gh}" as="geometry"/></mxCell>`
    );
  }

  // Nodes as embedded SVG image cells
  for (const node of graph.nodes) {
    const cid = String(nextId++);
    nodeCellId.set(node.id, cid);
    const nx = node.x ?? 80;
    const ny = node.y ?? 80;
    const nw = node.width ?? NODE_WIDTH;
    const nh = node.height ?? NODE_HEIGHT;
    const svg = svgMap.get(node.icon) ?? '';
    const imgUri = encodeSvgDataUrl(svg);
    const label = node.subtitle ? `${node.label}\n${node.subtitle}` : node.label;
    const style = `shape=image;verticalLabelPosition=bottom;labelBackgroundColor=none;verticalAlign=top;aspect=fixed;imageAspect=0;image=${imgUri};fontColor=${textHex};fontSize=11;fontStyle=1;`;
    cells.push(
      `<mxCell id="${cid}" value="${escapeXml(label)}" style="${style}" vertex="1" parent="1"><mxGeometry x="${Math.round(nx + nw / 2 - 28)}" y="${Math.round(ny + 12)}" width="56" height="56" as="geometry"/></mxCell>`
    );
  }

  // Edges
  for (const edge of graph.edges) {
    const src = nodeCellId.get(edge.source);
    const tgt = nodeCellId.get(edge.target);
    if (!src || !tgt) continue;
    const cid = String(nextId++);
    const stroke = PULSE_HEX[edge.pulse ?? 'cyan'];
    const dash = edge.dashed ? 'dashed=1;' : '';
    const style = `edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;strokeColor=${stroke};strokeWidth=2;${dash}fontColor=${textHex};fontSize=10;labelBackgroundColor=${bgHex};`;
    cells.push(
      `<mxCell id="${cid}" value="${escapeXml(edge.label ?? '')}" style="${style}" edge="1" parent="1" source="${src}" target="${tgt}"><mxGeometry relative="1" as="geometry"/></mxCell>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="xyzicon.com" modified="${new Date().toISOString()}" agent="XYZ Architecture Studio" version="1.0.0">
  <diagram id="xyz-arch" name="${escapeXml(graph.title)}">
    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1600" pageHeight="900" background="${bgHex}">
      <root>
        ${cells.join('\n        ')}
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`;
}
