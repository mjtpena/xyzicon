import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { resolveIconSlug } from '../catalog';
import {
  buildIsoFloorPlate,
  buildIsoPlinth,
  buildRoutedEdgePoints,
  samplePolyline,
} from '../isometric/math';
import { NODE_HEIGHT, NODE_WIDTH } from '../layout/elk';
import { PULSE_HEX, type DiagramGraph } from '../studio/types';
import { sanitizeHexColor } from '../url-state/codec';
import { computeDiagramBounds, downloadBlob, pngExportSize, preloadGraphSvgs } from './svg';

export { pngExportSize };

function drawRoundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  const radius = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

async function loadImageFromSvg(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

async function preloadIconImages(graph: DiagramGraph): Promise<Map<string, HTMLImageElement>> {
  const svgs = await preloadGraphSvgs(graph);
  const imgs = new Map<string, HTMLImageElement>();
  await Promise.all(
    Array.from(svgs.entries()).map(async ([key, svg]) => {
      try {
        imgs.set(key, await loadImageFromSvg(svg));
      } catch {
        // Fallback if browser fails to decode a complex SVG
      }
    })
  );
  return imgs;
}

function drawPolygon(ctx: CanvasRenderingContext2D, ptsStr: string) {
  const coords = ptsStr.split(' ').map((pair) => pair.split(',').map(Number));
  if (coords.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(coords[0][0], coords[0][1]);
  for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i][0], coords[i][1]);
  ctx.closePath();
}

export function renderFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  graph: DiagramGraph,
  images: Map<string, HTMLImageElement>,
  pulsePhase: number,
  options: { background?: 'theme' | 'transparent'; watermark?: boolean; includeTitle?: boolean } = {}
) {
  const bounds = computeDiagramBounds(graph);
  const isDark = graph.theme === 'executive-dark';
  const iso = graph.view === 'isometric';
  const textPrimary = isDark ? '#F1F5F9' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#475569';
  const surface = isDark ? '#121620' : '#FFFFFF';
  const border = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)';

  ctx.clearRect(0, 0, width, height);

  if (options.background !== 'transparent') {
    ctx.fillStyle = isDark ? '#090B10' : '#F8FAFC';
    ctx.fillRect(0, 0, width, height);

    // Subtle executive dot grid
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    for (let gx = 16; gx < width; gx += 32) {
      for (let gy = 16; gy < height; gy += 32) {
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }
    }
  }

  // Fit diagram bounds cleanly into target canvas
  const scale = Math.min((width - 80) / bounds.width, (height - 80) / bounds.height);
  const offsetX = (width - bounds.width * scale) / 2 - bounds.minX * scale;
  const offsetY = (height - bounds.height * scale) / 2 - bounds.minY * scale;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  // Title
  if (options.includeTitle !== false && graph.title) {
    ctx.fillStyle = textPrimary;
    ctx.font = '700 18px Inter, system-ui, sans-serif';
    ctx.fillText(graph.title, bounds.minX + 24, bounds.minY + 34);
    ctx.fillStyle = textMuted;
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillText(
      `${iso ? '3D ISOMETRIC XYZ' : '2D EXECUTIVE'} • ${graph.nodes.length} SERVICES • ${graph.edges.length} FLOWS`,
      bounds.minX + 24,
      bounds.minY + 52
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
      ctx.save();
      ctx.globalAlpha = 0.11;
      ctx.fillStyle = accent;
      drawPolygon(ctx, plate.left);
      ctx.fill();
      ctx.globalAlpha = 0.16;
      drawPolygon(ctx, plate.right);
      ctx.fill();
      ctx.globalAlpha = 0.06;
      drawPolygon(ctx, plate.top);
      ctx.fill();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = accent;
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillText(g.label.toUpperCase(), plate.labelAnchor.x, plate.labelAnchor.y - 6);
    } else {
      ctx.save();
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.06;
      ctx.beginPath();
      drawRoundRectPath(ctx, gx, gy, gw, gh, 14);
      ctx.fill();
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = accent;
      ctx.font = '600 11px "JetBrains Mono", monospace';
      const titleText = g.subtitle ? `${g.label.toUpperCase()} — ${g.subtitle}` : g.label.toUpperCase();
      ctx.fillText(titleText, gx + 16, gy + 24);
    }
  }

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  // Edges & animated pulses
  for (let ei = 0; ei < graph.edges.length; ei++) {
    const edge = graph.edges[ei];
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    if (!src || !tgt) continue;
    const sx = (src.x ?? 80) + (src.width ?? NODE_WIDTH) / 2;
    const sy = (src.y ?? 80) + (src.height ?? NODE_HEIGHT) / 2;
    const tx = (tgt.x ?? 260) + (tgt.width ?? NODE_WIDTH) / 2;
    const ty = (tgt.y ?? 80) + (tgt.height ?? NODE_HEIGHT) / 2;
    const pts = buildRoutedEdgePoints(sx, sy, tx, ty, iso, 16);
    const pulseKey = edge.pulse && edge.pulse in PULSE_HEX ? edge.pulse : 'cyan';
    const stroke = PULSE_HEX[pulseKey];

    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 2.2;
    if (edge.dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.restore();

    // Glowing request pulse + trail
    if (graph.animate && pulseKey !== 'none') {
      const speed = edge.speed ?? 1;
      const t = (pulsePhase * speed + ei * 0.17) % 1;
      for (let trail = 3; trail >= 0; trail--) {
        const pt = samplePolyline(pts, (t - trail * 0.028 + 1) % 1);
        ctx.save();
        ctx.fillStyle = stroke;
        ctx.shadowColor = stroke;
        ctx.shadowBlur = trail === 0 ? 14 : 6;
        ctx.globalAlpha = trail === 0 ? 1 : 0.4 - trail * 0.09;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, trail === 0 ? 4.8 : 3.2 - trail * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    if (edge.label) {
      const mid = samplePolyline(pts, 0.5);
      ctx.font = '500 10px "JetBrains Mono", monospace';
      const w = Math.max(46, ctx.measureText(edge.label).width + 14);
      ctx.fillStyle = surface;
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      drawRoundRectPath(ctx, mid.x - w / 2, mid.y - 10, w, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = textMuted;
      ctx.textAlign = 'center';
      ctx.fillText(edge.label, mid.x, mid.y + 3.5);
      ctx.textAlign = 'left';
    }
  }

  // Nodes
  const orderedNodes = [...graph.nodes].sort((a, b) =>
    iso ? (a.x ?? 0) + (a.y ?? 0) - ((b.x ?? 0) + (b.y ?? 0)) : 0
  );

  for (const node of orderedNodes) {
    const nx = node.x ?? 80;
    const ny = node.y ?? 80;
    const nw = node.width ?? NODE_WIDTH;
    const nh = node.height ?? NODE_HEIGHT;
    const cx = nx + nw / 2;
    const cy = ny + nh / 2;
    const resolved = resolveIconSlug(node.icon);
    const img = images.get(node.icon);
    const dominant = sanitizeHexColor(resolved.dominantColor, '#38BDF8');

    if (iso) {
      const plinth = buildIsoPlinth(cx, cy, 44, 44, 16);
      ctx.save();
      ctx.fillStyle = isDark ? 'rgba(0,0,0,0.45)' : 'rgba(15,23,42,0.12)';
      drawPolygon(ctx, plinth.shadow);
      ctx.fill();

      ctx.fillStyle = isDark ? '#0E131E' : '#E2E8F0';
      drawPolygon(ctx, plinth.left);
      ctx.fill();

      ctx.fillStyle = isDark ? '#0A0E17' : '#CBD5E1';
      drawPolygon(ctx, plinth.right);
      ctx.fill();

      ctx.fillStyle = isDark ? '#161C2A' : '#FFFFFF';
      ctx.strokeStyle = dominant;
      ctx.lineWidth = 1.4;
      drawPolygon(ctx, plinth.top);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      if (img) {
        ctx.drawImage(img, plinth.centerTop.x - 24, plinth.centerTop.y - 34, 48, 48);
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = textPrimary;
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      ctx.fillText(node.label, plinth.centerTop.x, plinth.centerTop.y + 38);
      if (node.subtitle) {
        ctx.fillStyle = textMuted;
        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        ctx.fillText(node.subtitle, plinth.centerTop.x, plinth.centerTop.y + 52);
      }
      ctx.textAlign = 'left';
    } else {
      ctx.fillStyle = surface;
      ctx.strokeStyle = border;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      drawRoundRectPath(ctx, nx, ny, nw, nh, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = dominant;
      ctx.fillRect(nx + 10, ny, nw - 20, 3);

      if (img) {
        ctx.drawImage(img, cx - 22, ny + 14, 44, 44);
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = textPrimary;
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      ctx.fillText(node.label, cx, ny + 78);
      if (node.subtitle) {
        ctx.fillStyle = textMuted;
        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        ctx.fillText(node.subtitle, cx, ny + 94);
      }
      ctx.textAlign = 'left';
    }
  }

  ctx.restore();

  if (options.watermark) {
    ctx.fillStyle = textMuted;
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText('Made with xyzicon.com', width - 20, height - 18);
    ctx.textAlign = 'left';
  }
}

export interface PngExportOptions {
  /** Width multiplier of the 1280px base (1 = 1280px, 3 = 3840px "4K"). */
  scale?: number;
  background?: 'theme' | 'transparent';
  watermark?: boolean;
  includeTitle?: boolean;
  /** 'fit' sizes the canvas to the diagram's aspect ratio; '16:9' keeps a slide-shaped canvas. */
  aspect?: 'fit' | '16:9';
}

export async function exportDiagramPng(graph: DiagramGraph, options: PngExportOptions = {}): Promise<Blob> {
  const { width, height } = pngExportSize(graph, options.scale ?? 2, options.aspect ?? 'fit');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const images = await preloadIconImages(graph);
  renderFrameToCanvas(ctx, width, height, graph, images, 0.35, options);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG blob'));
    }, 'image/png');
  });
}

function selectSupportedWebmMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return null;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface AnimatedExportOptions {
  fps?: number;
  durationSec?: number;
  width?: number;
  height?: number;
  includeTitle?: boolean;
  signal?: AbortSignal;
}

export async function exportAnimatedWebm(
  graph: DiagramGraph,
  options: AnimatedExportOptions & { background?: 'theme' | 'transparent' } = {},
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const mimeType = selectSupportedWebmMime();
  if (!mimeType) {
    throw new Error('WebM video recording is not supported in this browser. Use GIF export or Chrome/Edge/Firefox.');
  }

  const fps = options.fps ?? 30;
  const durationSec = options.durationSec ?? 4;
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const images = await preloadIconImages(graph);

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const done = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    recorder.onerror = (ev) => reject(new Error(`MediaRecorder error: ${(ev as any)?.error?.message || 'recording failed'}`));
  });

  try {
    recorder.start();
    const totalFrames = Math.round(fps * durationSec);
    const frameInterval = 1000 / fps;
    // MediaRecorder timestamps frames by wall clock, so pace against an absolute schedule
    // (not a fixed sleep per frame) to keep the video's real speed independent of render cost.
    const start = performance.now();

    for (let f = 0; f < totalFrames; f++) {
      if (options.signal?.aborted) {
        recorder.stop();
        throwIfAborted(options.signal);
      }
      const phase = f / totalFrames;
      renderFrameToCanvas(ctx, width, height, { ...graph, animate: true }, images, phase, {
        background: options.background ?? 'theme',
        watermark: false,
        includeTitle: options.includeTitle,
      });
      onProgress?.(Math.round(((f + 1) / totalFrames) * 100));
      await sleep(Math.max(0, start + (f + 1) * frameInterval - performance.now()));
    }

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    return await done;
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

export async function exportAnimatedGif(
  graph: DiagramGraph,
  options: AnimatedExportOptions = {},
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const fps = options.fps ?? 15;
  const durationSec = options.durationSec ?? 3;
  const width = options.width ?? 960;
  const height = options.height ?? 540;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const images = await preloadIconImages(graph);

  const gif = GIFEncoder();
  const totalFrames = Math.round(fps * durationSec);
  const delayMs = Math.round(1000 / fps);
  const frameOpts = { background: 'theme' as const, watermark: false, includeTitle: options.includeTitle };
  const animated = { ...graph, animate: true };

  // One global palette sampled from a few frames: quantizing every frame separately is slow and
  // makes static areas shimmer as colours shift between frames.
  const samplePhases = [0, 0.25, 0.5, 0.75];
  const stride = 4; // sample every 4th pixel
  const pixelsPerFrame = Math.ceil((width * height) / stride);
  const sample = new Uint8ClampedArray(pixelsPerFrame * 4 * samplePhases.length);
  let offset = 0;
  for (const phase of samplePhases) {
    renderFrameToCanvas(ctx, width, height, animated, images, phase, frameOpts);
    const { data } = ctx.getImageData(0, 0, width, height);
    for (let p = 0; p < width * height; p += stride) {
      sample[offset++] = data[p * 4];
      sample[offset++] = data[p * 4 + 1];
      sample[offset++] = data[p * 4 + 2];
      sample[offset++] = data[p * 4 + 3];
    }
  }
  const palette = quantize(sample.subarray(0, offset), 256);

  for (let f = 0; f < totalFrames; f++) {
    throwIfAborted(options.signal);
    const phase = f / totalFrames;
    renderFrameToCanvas(ctx, width, height, animated, images, phase, frameOpts);
    const { data } = ctx.getImageData(0, 0, width, height);
    const index = applyPalette(data, palette);
    gif.writeFrame(index, width, height, f === 0 ? { palette, delay: delayMs, repeat: 0 } : { delay: delayMs });
    onProgress?.(Math.round(((f + 1) / totalFrames) * 100));
    await sleep(0);
  }

  gif.finish();
  return new Blob([gif.bytes() as unknown as BlobPart], { type: 'image/gif' });
}

export function triggerDownload(blob: Blob, filename: string) {
  downloadBlob(blob, filename);
}
