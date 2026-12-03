import { NODE_HEIGHT, NODE_WIDTH } from '../layout/elk';
import { PULSE_HEX, type DiagramGraph } from '../studio/types';
import { sanitizeHexColor } from '../url-state/codec';
import { preloadGraphSvgs, svgToDataUri } from './svg';

/**
 * Generates a valid Excalidraw v2 `.excalidraw` JSON document with groups,
 * grouped node cards (card + icon + label + subtitle), embedded SVG files,
 * and properly bound arrows (`boundElements` + `startBinding`/`endBinding`).
 */
export async function generateExcalidrawJson(graph: DiagramGraph): Promise<string> {
  const svgMap = await preloadGraphSvgs(graph);
  const isDark = graph.theme === 'executive-dark';
  const strokeColor = isDark ? '#e2e8f0' : '#0f172a';
  const mutedColor = isDark ? '#94a3b8' : '#475569';
  const cardBg = isDark ? '#121620' : '#ffffff';
  const canvasBg = isDark ? '#090b10' : '#f8fafc';

  const elements: any[] = [];
  const files: Record<string, any> = {};
  const now = Date.now();
  let seedCounter = 1001;

  const baseProps = (
    id: string,
    x: number,
    y: number,
    width: number,
    height: number,
    groupIds: string[] = []
  ) => ({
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
    groupIds,
    frameId: null,
    roundness: { type: 3 },
    seed: seedCounter++,
    version: 1,
    versionNonce: seedCounter++,
    isDeleted: false,
    boundElements: [] as Array<{ id: string; type: string }>,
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
    const accent = sanitizeHexColor(g.color, '#38bdf8');
    const titleText = g.subtitle ? `${g.label.toUpperCase()} — ${g.subtitle}` : g.label.toUpperCase();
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
      text: titleText,
      fontSize: 13,
      fontFamily: 3,
      textAlign: 'left',
      verticalAlign: 'top',
      strokeColor: accent,
      containerId: null,
      originalText: titleText,
      lineHeight: 1.25,
    });
  }

  // Nodes (grouped so moving a node moves its icon and labels together)
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const nodeRectById = new Map<string, any>();

  for (const node of graph.nodes) {
    const nx = node.x ?? 80;
    const ny = node.y ?? 80;
    const nw = node.width ?? NODE_WIDTH;
    const nh = node.height ?? NODE_HEIGHT;
    const fileId = `icon_${node.icon.replace(/[^a-zA-Z0-9]/g, '_')}`;
    const nodeGroupId = `ngrp_${node.id}`;

    if (!files[fileId]) {
      files[fileId] = {
        mimeType: 'image/svg+xml',
        id: fileId,
        dataURL: svgToDataUri(svgMap.get(node.icon) ?? ''),
        created: now,
        lastRetrieved: now,
      };
    }

    const rectEl = {
      ...baseProps(`node_${node.id}`, nx, ny, nw, nh, [nodeGroupId]),
      type: 'rectangle',
      strokeColor: isDark ? '#334155' : '#cbd5e1',
      backgroundColor: cardBg,
    };
    nodeRectById.set(node.id, rectEl);
    elements.push(rectEl);

    elements.push({
      ...baseProps(`img_${node.id}`, nx + nw / 2 - 22, ny + 12, 44, 44, [nodeGroupId]),
      type: 'image',
      status: 'saved',
      fileId,
      scale: [1, 1],
    });

    elements.push({
      ...baseProps(`lbl_${node.id}`, nx + 6, ny + 64, nw - 12, 18, [nodeGroupId]),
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

    if (node.subtitle) {
      elements.push({
        ...baseProps(`sub_${node.id}`, nx + 6, ny + 84, nw - 12, 14, [nodeGroupId]),
        type: 'text',
        text: node.subtitle,
        fontSize: 10,
        fontFamily: 3,
        textAlign: 'center',
        verticalAlign: 'top',
        strokeColor: mutedColor,
        containerId: null,
        originalText: node.subtitle,
        lineHeight: 1.2,
      });
    }
  }

  // Edges with direction-aware anchors and live boundElements registration
  for (const edge of graph.edges) {
    const src = nodeMap.get(edge.source);
    const tgt = nodeMap.get(edge.target);
    if (!src || !tgt) continue;

    const sw = src.width ?? NODE_WIDTH;
    const sh = src.height ?? NODE_HEIGHT;
    const tw = tgt.width ?? NODE_WIDTH;
    const th = tgt.height ?? NODE_HEIGHT;
    const scx = (src.x ?? 80) + sw / 2;
    const scy = (src.y ?? 80) + sh / 2;
    const tcx = (tgt.x ?? 260) + tw / 2;
    const tcy = (tgt.y ?? 80) + th / 2;

    let sx = scx;
    let sy = scy;
    let tx = tcx;
    let ty = tcy;
    if (Math.abs(tcx - scx) >= Math.abs(tcy - scy)) {
      sx = tcx >= scx ? (src.x ?? 80) + sw : src.x ?? 80;
      tx = tcx >= scx ? tgt.x ?? 260 : (tgt.x ?? 260) + tw;
    } else {
      sy = tcy >= scy ? (src.y ?? 80) + sh : src.y ?? 80;
      ty = tcy >= scy ? tgt.y ?? 80 : (tgt.y ?? 80) + th;
    }

    const dx = tx - sx;
    const dy = ty - sy;
    const stroke = PULSE_HEX[edge.pulse ?? 'cyan'] ?? PULSE_HEX.cyan;
    const edgeElId = `edge_${edge.id}`;

    nodeRectById.get(src.id)?.boundElements.push({ id: edgeElId, type: 'arrow' });
    nodeRectById.get(tgt.id)?.boundElements.push({ id: edgeElId, type: 'arrow' });

    const labelElId = `edgelbl_${edge.id}`;
    const arrowEl = {
      ...baseProps(edgeElId, sx, sy, Math.abs(dx), Math.abs(dy)),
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
    };
    elements.push(arrowEl);

    if (edge.label) {
      // Bound label: Excalidraw keeps it centred on the arrow when either end moves.
      arrowEl.boundElements.push({ id: labelElId, type: 'text' });
      elements.push({
        ...baseProps(labelElId, sx + dx / 2 - 44, sy + dy / 2 - 12, 88, 18),
        type: 'text',
        text: edge.label,
        fontSize: 11,
        fontFamily: 3,
        textAlign: 'center',
        verticalAlign: 'middle',
        strokeColor: stroke,
        containerId: edgeElId,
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
