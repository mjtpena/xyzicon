import { loadIconSvg, resolveIconSlug } from '../catalog';
import {
  buildIsoFloorPlate,
  buildIsoPlinth,
  buildRoutedEdgePoints,
  pointsToSvgPath,
  projectIso,
  samplePolyline,
} from '../isometric/math';
import { NODE_HEIGHT, NODE_WIDTH, PULSE_HEX, type DiagramGraph } from '../studio/types';
import { sanitizeHexColor } from '../url-state/codec';

export interface SvgExportOptions {
  background?: 'theme' | 'transparent';
  watermark?: boolean;
  pulsePhase?: number; // 0..1
  includeTitle?: boolean;
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function utf8ToBase64(str: string): string {
  if (typeof btoa === 'function') {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  return Buffer.from(str, 'utf8').toString('base64');
}

export function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${utf8ToBase64(svg.trim())}`;
}

export async function preloadGraphSvgs(graph: DiagramGraph): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  await Promise.all(
    graph.nodes.map(async (node) => {
      const resolved = resolveIconSlug(node.icon);
      if (!map.has(node.icon)) {
        const svg = await loadIconSvg(resolved.id);
        map.set(node.icon, svg);
      }
    })
  );
  return map;
}

export function computeDiagramBounds(graph: DiagramGraph) {
  const iso = graph.view === 'isometric';
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (x: number, y: number, padX = 0, padY = 0) => {
    if (x - padX < minX) minX = x - padX;
    if (y - padY < minY) minY = y - padY;
    if (x + padX > maxX) maxX = x + padX;
    if (y + padY > maxY) maxY = y + padY;
  };

  for (const g of graph.groups) {
    const gx = g.x ?? 40;
    const gy = g.y ?? 40;
    const gw = g.width ?? 320;
    const gh = g.height ?? 220;
    if (iso) {
      for (const [px, py] of [
        [gx, gy],
        [gx + gw, gy],
        [gx + gw, gy + gh],
        [gx, gy + gh],
      ]) {
        const p = projectIso(px, py, 0);
        expand(p.x, p.y, 40, 40);
      }
    } else {
      expand(gx, gy, 24, 24);
      expand(gx + gw, gy + gh, 24, 24);
    }
  }

  for (const n of graph.nodes) {
    const nx = n.x ?? 80;
    const ny = n.y ?? 80;
    const nw = n.width ?? NODE_WIDTH;
    const nh = n.height ?? NODE_HEIGHT;
    if (iso) {
      const p = projectIso(nx + nw / 2, ny + nh / 2, 16);
      expand(p.x, p.y, 110, 90);
    } else {
      expand(nx, ny, 24, 24);
      expand(nx + nw, ny + nh, 24, 24);
    }
  }

  if (!isFinite(minX)) {
    return { minX: 0, minY: 0, width: 960, height: 540 };
  }

  const pad = 64;
  return {
    minX: Math.floor(minX - pad),
    minY: Math.floor(minY - pad - 36),
    width: Math.max(640, Math.ceil(maxX - minX + pad * 2)),
    height: Math.max(400, Math.ceil(maxY - minY + pad * 2 + 48)),
  };
}

/** Canvas size for a PNG export: 1280px-based width, height from the diagram's shape (or 16:9). */
export function pngExportSize(graph: DiagramGraph, scale = 2, aspect: 'fit' | '16:9' = 'fit') {
  const width = Math.round(1280 * scale);
  if (aspect === '16:9') return { width, height: Math.round(720 * scale) };
  const bounds = computeDiagramBounds(graph);
  // Padding mirrors renderFrameToCanvas (40px each side); clamp so extreme shapes stay usable.
  const ratio = Math.min(1.6, Math.max(0.35, (bounds.height + 80) / (bounds.width + 80)));
  return { width, height: Math.round(width * ratio) };
}

export async function renderDiagramToSvg(
  graph: DiagramGraph,
  options: SvgExportOptions = {}
): Promise<string> {
  const svgMap = await preloadGraphSvgs(graph);
  const bounds = computeDiagramBounds(graph);
  const isDark = graph.theme === 'executive-dark';
  const iso = graph.view === 'isometric';
  const bg = options.background === 'transparent' ? 'none' : isDark ? '#090B10' : '#F8FAFC';
  const textPrimary = isDark ? '#F1F5F9' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#475569';
  const surface = isDark ? '#121620' : '#FFFFFF';
  const border = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)';
  const pulsePhase = options.pulsePhase ?? 0.35;

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}" width="${bounds.width}" height="${bounds.height}" font-family="Inter, system-ui, -apple-system, sans-serif">`
  );

  const markerDefs = Object.entries(PULSE_HEX)
    .map(
      ([name, hex]) =>
        `<marker id="xyzArrow-${name}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="${hex}" fill-opacity="0.75"/></marker>`
    )
    .join('\n    ');

  parts.push(`<defs>
    <filter id="xyzGlow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="3.5" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <pattern id="xyzGrid" width="32" height="32" patternUnits="userSpaceOnUse">
      <circle cx="1" cy="1" r="1" fill="${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'}"/>
    </pattern>
    ${markerDefs}
  </defs>`);

  if (bg !== 'none') {
    parts.push(`<rect x="${bounds.minX}" y="${bounds.minY}" width="${bounds.width}" height="${bounds.height}" fill="${bg}"/>`);
    parts.push(`<rect x="${bounds.minX}" y="${bounds.minY}" width="${bounds.width}" height="${bounds.height}" fill="url(#xyzGrid)"/>`);
  }

  // Title header
  if (options.includeTitle !== false && graph.title) {
    parts.push(
      `<text x="${bounds.minX + 28}" y="${bounds.minY + 36}" fill="${textPrimary}" font-size="18" font-weight="700">${escapeXml(graph.title)}</text>`
    );
    parts.push(
      `<text x="${bounds.minX + 28}" y="${bounds.minY + 54}" fill="${textMuted}" font-size="11" font-family="JetBrains Mono, monospace">${iso ? '3D ISOMETRIC XYZ' : '2D EXECUTIVE'} • ${graph.nodes.length} SERVICES • ${graph.edges.length} FLOWS</text>`
    );
  }

  // Groups
  for (const g of graph.groups) {
    const gx = g.x ?? 40;
    const gy = g.y ?? 40;
    const gw = g.width ?? 320;
    const gh = g.height ?? 220;
    const accent = sanitizeHexColor(g.color, '#38BDF8');
    if (iso) {
      const plate = buildIsoFloorPlate(gx, gy, gw, gh, 10);
      parts.push(`<polygon points="${plate.left}" fill="${accent}" fill-opacity="0.10"/>`);
      parts.push(`<polygon points="${plate.right}" fill="${accent}" fill-opacity="0.16"/>`);
      parts.push(
        `<polygon points="${plate.top}" fill="${accent}" fill-opacity="${isDark ? '0.06' : '0.07'}" stroke="${accent}" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="6 4"/>`
      );
      parts.push(
        `<text x="${plate.labelAnchor.x.toFixed(1)}" y="${(plate.labelAnchor.y - 6).toFixed(1)}" fill="${accent}" font-size="11" font-weight="600" font-family="JetBrains Mono, monospace">${escapeXml(g.label.toUpperCase())}</text>`
      );
    } else {
      parts.push(
        `<rect x="${gx}" y="${gy}" width="${gw}" height="${gh}" rx="14" fill="${accent}" fill-opacity="${isDark ? '0.06' : '0.05'}" stroke="${accent}" stroke-opacity="0.5" stroke-width="1.5" stroke-dasharray="6 4"/>`
      );
      parts.push(
        `<text x="${gx + 16}" y="${gy + 24}" fill="${accent}" font-size="11" font-weight="600" font-family="JetBrains Mono, monospace">${escapeXml(g.label.toUpperCase())}${g.subtitle ? ` — ${escapeXml(g.subtitle)}` : ''}</text>`
      );
    }
  }

  // Edges
  for (let idx = 0; idx < graph.edges.length; idx++) {
    const edge = graph.edges[idx];
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    if (!src || !tgt) continue;
    const sx = (src.x ?? 80) + (src.width ?? NODE_WIDTH) / 2;
    const sy = (src.y ?? 80) + (src.height ?? NODE_HEIGHT) / 2;
    const tx = (tgt.x ?? 260) + (tgt.width ?? NODE_WIDTH) / 2;
    const ty = (tgt.y ?? 80) + (tgt.height ?? NODE_HEIGHT) / 2;
    const pts = buildRoutedEdgePoints(sx, sy, tx, ty, iso, 16);
    const d = pointsToSvgPath(pts);
    const pulseKey = edge.pulse && edge.pulse in PULSE_HEX ? edge.pulse : 'cyan';
    const stroke = PULSE_HEX[pulseKey];
    const markerAttrs = `${edge.bidirectional ? `marker-start="url(#xyzArrow-${pulseKey})" ` : ''}marker-end="url(#xyzArrow-${pulseKey})"`;

    parts.push(
      `<path d="${d}" fill="none" stroke="${stroke}" stroke-opacity="0.45" stroke-width="2" ${edge.dashed ? 'stroke-dasharray="6 4"' : ''} ${markerAttrs} stroke-linecap="round" stroke-linejoin="round"/>`
    );

    if (graph.animate && pulseKey !== 'none') {
      const pPos = samplePolyline(pts, (pulsePhase + idx * 0.17) % 1);
      parts.push(
        `<circle cx="${pPos.x.toFixed(1)}" cy="${pPos.y.toFixed(1)}" r="4.5" fill="${stroke}" filter="url(#xyzGlow)"/>`
      );
    }

    if (edge.label) {
      const mid = samplePolyline(pts, 0.5);
      const pillW = Math.max(44, edge.label.length * 6.5 + 14);
      parts.push(
        `<rect x="${(mid.x - pillW / 2).toFixed(1)}" y="${(mid.y - 10).toFixed(1)}" width="${pillW.toFixed(1)}" height="20" rx="6" fill="${surface}" stroke="${border}" stroke-width="1"/>`
      );
      parts.push(
        `<text x="${mid.x.toFixed(1)}" y="${(mid.y + 3.5).toFixed(1)}" text-anchor="middle" fill="${textMuted}" font-size="10" font-family="JetBrains Mono, monospace">${escapeXml(edge.label)}</text>`
      );
    }
  }

  // Nodes (depth-sorted in isometric mode so back tiles render before front tiles)
  const orderedNodes = [...graph.nodes].sort((a, b) => {
    if (!iso) return 0;
    return (a.x ?? 0) + (a.y ?? 0) - ((b.x ?? 0) + (b.y ?? 0));
  });

  for (const node of orderedNodes) {
    const nx = node.x ?? 80;
    const ny = node.y ?? 80;
    const nw = node.width ?? NODE_WIDTH;
    const nh = node.height ?? NODE_HEIGHT;
    const cx = nx + nw / 2;
    const cy = ny + nh / 2;
    const resolved = resolveIconSlug(node.icon);
    const iconUri = svgToDataUri(svgMap.get(node.icon) ?? '');
    const dominant = sanitizeHexColor(resolved.dominantColor, '#38BDF8');

    if (iso) {
      const plinth = buildIsoPlinth(cx, cy, 44, 44, 16);
      const topFill = isDark ? '#161C2A' : '#FFFFFF';
      const leftFill = isDark ? '#0E131E' : '#E2E8F0';
      const rightFill = isDark ? '#0A0E17' : '#CBD5E1';
      parts.push(`<polygon points="${plinth.shadow}" fill="#000000" fill-opacity="${isDark ? '0.45' : '0.12'}"/>`);
      parts.push(`<polygon points="${plinth.left}" fill="${leftFill}" stroke="${border}" stroke-width="0.8"/>`);
      parts.push(`<polygon points="${plinth.right}" fill="${rightFill}" stroke="${border}" stroke-width="0.8"/>`);
      parts.push(
        `<polygon points="${plinth.top}" fill="${topFill}" stroke="${dominant}" stroke-opacity="0.65" stroke-width="1.4"/>`
      );
      parts.push(
        `<image href="${iconUri}" x="${(plinth.centerTop.x - 24).toFixed(1)}" y="${(plinth.centerTop.y - 34).toFixed(1)}" width="48" height="48"/>`
      );
      parts.push(
        `<text x="${plinth.centerTop.x.toFixed(1)}" y="${(plinth.centerTop.y + 38).toFixed(1)}" text-anchor="middle" fill="${textPrimary}" font-size="12" font-weight="600">${escapeXml(node.label)}</text>`
      );
      if (node.subtitle) {
        parts.push(
          `<text x="${plinth.centerTop.x.toFixed(1)}" y="${(plinth.centerTop.y + 52).toFixed(1)}" text-anchor="middle" fill="${textMuted}" font-size="9.5" font-family="JetBrains Mono, monospace">${escapeXml(node.subtitle)}</text>`
        );
      }
    } else {
      parts.push(
        `<rect x="${nx}" y="${ny}" width="${nw}" height="${nh}" rx="12" fill="${surface}" stroke="${border}" stroke-width="1.2"/>`
      );
      parts.push(
        `<rect x="${nx + 10}" y="${ny}" width="${nw - 20}" height="3" rx="1.5" fill="${dominant}" fill-opacity="0.8"/>`
      );
      parts.push(
        `<image href="${iconUri}" x="${(cx - 22).toFixed(1)}" y="${(ny + 14).toFixed(1)}" width="44" height="44"/>`
      );
      parts.push(
        `<text x="${cx.toFixed(1)}" y="${(ny + 78).toFixed(1)}" text-anchor="middle" fill="${textPrimary}" font-size="12" font-weight="600">${escapeXml(node.label)}</text>`
      );
      if (node.subtitle) {
        parts.push(
          `<text x="${cx.toFixed(1)}" y="${(ny + 94).toFixed(1)}" text-anchor="middle" fill="${textMuted}" font-size="9.5" font-family="JetBrains Mono, monospace">${escapeXml(node.subtitle)}</text>`
        );
      }
    }
  }

  if (options.watermark) {
    parts.push(
      `<text x="${bounds.minX + bounds.width - 20}" y="${bounds.minY + bounds.height - 16}" text-anchor="end" fill="${textMuted}" font-size="10" font-family="JetBrains Mono, monospace" opacity="0.75">Made with xyzicon.com</text>`
    );
  }

  parts.push('</svg>');
  return parts.join('\n');
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
