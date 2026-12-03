import { NODE_HEIGHT, NODE_WIDTH } from '../layout/elk';
import { PULSE_HEX, type DiagramGraph } from '../studio/types';
import { preloadGraphSvgs } from './svg';

function svgToDataUrl(svg: string): string {
  const b64 =
    typeof btoa === 'function'
      ? btoa(unescape(encodeURIComponent(svg.trim())))
      : Buffer.from(svg.trim(), 'utf8').toString('base64');
  return `data:image/svg+xml;base64,${b64}`;
}

/**
 * Generates a valid Excalidraw v2 `.excalidraw` JSON document with groups,
 * embedded SVG icon files, node cards, labels, and bound arrows.
 */
export async function generateExcalidrawJson(graph: DiagramGraph): Promise<string> {
  const svgMap = await preloadGraphSvgs(graph);
  const isDark = graph.theme === 'executive-dark';
  const strokeColor = isDark ? '#e2e8f0' : '#0f172a';
  const cardBg = isDark ? '#121620' : '#ffffff';
  const canvasBg = isDark ? '#090b10' : '#f8fafc';

  const elements: any[] = [];
  const files: Record<string, any> = {};
  const now = Date.now();
  let seedCounter = 1001;

  const baseProps = (id: string, x: number, y: number, width: number, height: number) => ({
    id,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor,
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1.5,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: { type: 3 },
    seed: seedCounter++,
    version: 1,
    versionNonce: seedCounter++,
    isDeleted: false,
    boundElements: [],
    updated: now,
    link: null,
    locked: false,
  });

  // Groups
  for (const g of graph.groups) {
    const gx = g.x ?? 40;
    const gy = g.y ?? 40;
    const gw = g.width ?? 340;
    const gh = g.height ?? 240;
    const accent = g.color || '#38bdf8';
    elements.push({
      ...baseProps(`grp_${g.id}`, gx, gy, gw, gh),
      type: 'rectangle',
      strokeColor: accent,
      strokeStyle: 'dashed',
      backgroundColor: isDark ? '#0d1522' : '#eff6ff',
      opacity: 45,
    });
    elements.push({
      ...baseProps(`grplbl_${g.id}`, gx + 14, gy + 10, gw - 28, 22),
      type: 'text',
      text: g.label.toUpperCase(),
      fontSize: 13,
      fontFamily: 3,
      textAlign: 'left',
      verticalAlign: 'top',
      strokeColor: accent,
      containerId: null,
      originalText: g.label.toUpperCase(),
      lineHeight: 1.25,
    });
  }

  // Nodes
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const node of graph.nodes) {
    const nx = node.x ?? 80;
    const ny = node.y ?? 80;
    const nw = node.width ?? NODE_WIDTH;
    const nh = node.height ?? NODE_HEIGHT;
    const fileId = `icon_${node.icon.replace(/[^a-zA-Z0-9]/g, '_')}`;

    if (!files[fileId]) {
      files[fileId] = {
        mimeType: 'image/svg+xml',
        id: fileId,
        dataURL: svgToDataUrl(svgMap.get(node.icon) ?? ''),
        created: now,
        lastRetrieved: now,
      };
    }

    elements.push({
      ...baseProps(`node_${node.id}`, nx, ny, nw, nh),
      type: 'rectangle',
      strokeColor: isDark ? '#334155' : '#cbd5e1',
      backgroundColor: cardBg,
    });

    elements.push({
      ...baseProps(`img_${node.id}`, nx + nw / 2 - 22, ny + 12, 44, 44),
      type: 'image',
      status: 'saved',
      fileId,
      scale: [1, 1],
    });

    elements.push({
      ...baseProps(`lbl_${node.id}`, nx + 6, ny + 66, nw - 12, 20),
      type: 'text',
      text: node.label,
      fontSize: 13,
      fontFamily: 2,
      textAlign: 'center',
      verticalAlign: 'top',
      strokeColor,
      containerId: null,
      originalText: node.label,
      lineHeight: 1.25,
    });
  }

  // Edges
  for (const edge of graph.edges) {
    const src = nodeMap.get(edge.source);
    const tgt = nodeMap.get(edge.target);
    if (!src || !tgt) continue;
    const sx = (src.x ?? 80) + (src.width ?? NODE_WIDTH);
    const sy = (src.y ?? 80) + (src.height ?? NODE_HEIGHT) / 2;
    const tx = tgt.x ?? 260;
    const ty = (tgt.y ?? 80) + (tgt.height ?? NODE_HEIGHT) / 2;
    const dx = tx - sx;
    const dy = ty - sy;
    const stroke = PULSE_HEX[edge.pulse ?? 'cyan'];

    elements.push({
      ...baseProps(`edge_${edge.id}`, sx, sy, Math.abs(dx), Math.abs(dy)),
      type: 'arrow',
      strokeColor: stroke,
      strokeStyle: edge.dashed ? 'dashed' : 'solid',
      points: [
        [0, 0],
        [dx, dy],
      ],
      startBinding: { elementId: `node_${src.id}`, focus: 0, gap: 4 },
      endBinding: { elementId: `node_${tgt.id}`, focus: 0, gap: 4 },
      startArrowhead: edge.bidirectional ? 'arrow' : null,
      endArrowhead: 'arrow',
    });

    if (edge.label) {
      elements.push({
        ...baseProps(`edgelbl_${edge.id}`, sx + dx / 2 - 40, sy + dy / 2 - 12, 80, 18),
        type: 'text',
        text: edge.label,
        fontSize: 11,
        fontFamily: 3,
        textAlign: 'center',
        verticalAlign: 'middle',
        strokeColor: stroke,
        containerId: null,
        originalText: edge.label,
        lineHeight: 1.2,
      });
    }
  }

  return JSON.stringify(
    {
      type: 'excalidraw',
      version: 2,
      source: 'https://xyzicon.com',
      elements,
      appState: {
        gridSize: 20,
        viewBackgroundColor: canvasBg,
      },
      files,
    },
    null,
    2
  );
}
