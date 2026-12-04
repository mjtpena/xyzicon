import React, {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { resolveIconSlug } from '../../lib/catalog';
import {
  buildIsoFloorPlate,
  buildIsoPlinth,
  buildRoutedEdgePoints,
  pointsToSvgPath,
  projectIso,
  samplePolyline,
  unprojectIso,
  type Point2D,
} from '../../lib/isometric/math';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  PULSE_HEX,
  type DiagramEdge,
  type DiagramGraph,
  type DiagramNode,
} from '../../lib/studio/types';
import { sanitizeHexColor } from '../../lib/url-state/codec';

/** One set of zoom limits shared by wheel, pinch, buttons and keyboard shortcuts. */
export const ZOOM_MIN = 0.15;
export const ZOOM_MAX = 3;
const FIT_MAX_ZOOM = 1.25;
const FIT_PADDING_PX = 40;
const ZOOM_STEP = 1.2;
const DRAG_THRESHOLD_PX = 3;
const NODE_Z = 16;
const FALLBACK_SIZE = { w: 960, h: 540 };

const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

interface Camera {
  /** World coordinate at the viewport's top-left corner. */
  x: number;
  y: number;
  /** Screen pixels per world unit. */
  zoom: number;
}

interface Bounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

type Gesture =
  | { type: 'pan'; pointerId: number; startX: number; startY: number; orig: Camera; moved: boolean; groupId?: string }
  | {
      type: 'node';
      pointerId: number;
      nodeId: string;
      startX: number;
      startY: number;
      origX: number;
      origY: number;
      moved: boolean;
    }
  | { type: 'connect'; pointerId: number; sourceId: string }
  | { type: 'pinch'; startDist: number; startMid: Point2D; orig: Camera };

export interface DiagramCanvasHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  /** Pans (without zooming) just enough to bring a node fully into view; no-op if it already is. */
  revealNode: (id: string) => void;
}

interface DiagramCanvasProps {
  graph: DiagramGraph;
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  selectedGroupId?: string | null;
  onSelectNode?: (id: string | null) => void;
  onSelectEdge?: (id: string | null) => void;
  onSelectGroup?: (id: string | null) => void;
  /** Called continuously while a node is dragged. */
  onMoveNode?: (id: string, x: number, y: number) => void;
  /** Called once when a node drag that actually moved the node ends. */
  onMoveEnd?: (id: string) => void;
  /** Enables the drag-from-handle connector when provided. */
  onConnect?: (sourceId: string, targetId: string) => void;
  /** Bump to re-fit the camera to the diagram (e.g. after loading a new diagram). */
  fitSignal?: number;
  interactive?: boolean;
  className?: string;
}

const nodeCenter = (n: DiagramNode): Point2D => ({
  x: (n.x ?? 80) + (n.width ?? NODE_WIDTH) / 2,
  y: (n.y ?? 80) + (n.height ?? NODE_HEIGHT) / 2,
});

/** Tight bounding box of everything drawn on the canvas, in SVG (screen-projected) coordinates. */
export function computeContentBounds(graph: DiagramGraph): Bounds {
  const iso = graph.view === 'isometric';
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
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
        add(p.x, p.y - 18);
        add(p.x, p.y + 12);
      }
    } else {
      add(gx, gy);
      add(gx + gw, gy + gh);
    }
  }

  for (const n of graph.nodes) {
    const nw = n.width ?? NODE_WIDTH;
    const nh = n.height ?? NODE_HEIGHT;
    const c = nodeCenter(n);
    const textHalf = Math.max(n.label.length, (n.subtitle ?? '').length * 0.85) * 3.6;
    if (iso) {
      const top = projectIso(c.x, c.y, NODE_Z);
      const halfX = Math.max(80, textHalf);
      add(top.x - halfX, top.y - 44);
      add(top.x + halfX, top.y + 66);
    } else {
      const halfX = Math.max(nw / 2, textHalf);
      add(c.x - halfX, c.y - nh / 2);
      add(c.x + halfX, c.y + nh / 2);
    }
  }

  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, width: 960, height: 540 };
  return { minX, minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

function fitCamera(b: Bounds, size: { w: number; h: number }): Camera {
  const availW = Math.max(80, size.w - FIT_PADDING_PX * 2);
  const availH = Math.max(80, size.h - FIT_PADDING_PX * 2);
  const zoom = clampZoom(Math.min(FIT_MAX_ZOOM, availW / b.width, availH / b.height));
  const cx = b.minX + b.width / 2;
  const cy = b.minY + b.height / 2;
  return { zoom, x: cx - size.w / (2 * zoom), y: cy - size.h / (2 * zoom) };
}

/** Shortens a polyline at both ends so arrowheads land on the node's edge rather than its centre. */
function trimPolyline(pts: Point2D[], startTrim: number, endTrim: number): Point2D[] {
  if (pts.length < 2) return pts;
  const out = pts.map((p) => ({ ...p }));
  const shorten = (from: Point2D, to: Point2D, by: number) => {
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    if (len < 1) return;
    const k = Math.min(by, Math.max(0, len - 2)) / len;
    to.x -= (to.x - from.x) * k;
    to.y -= (to.y - from.y) * k;
  };
  shorten(out[out.length - 2], out[out.length - 1], endTrim);
  shorten(out[1], out[0], startTrim);
  return out;
}

function edgeGeometry(src: DiagramNode, tgt: DiagramNode, iso: boolean): Point2D[] {
  const s = nodeCenter(src);
  const t = nodeCenter(tgt);
  const world = buildRoutedEdgePoints(s.x, s.y, t.x, t.y, false);
  const firstHorizontal = Math.abs(world[1].x - world[0].x) >= Math.abs(world[1].y - world[0].y);
  const n = world.length;
  const lastHorizontal = Math.abs(world[n - 1].x - world[n - 2].x) >= Math.abs(world[n - 1].y - world[n - 2].y);
  const half = (node: DiagramNode, horizontal: boolean) =>
    iso ? 52 : (horizontal ? node.width ?? NODE_WIDTH : node.height ?? NODE_HEIGHT) / 2 + 5;
  const trimmed = trimPolyline(world, half(src, firstHorizontal), half(tgt, lastHorizontal));
  return iso ? trimmed.map((p) => projectIso(p.x, p.y, NODE_Z)) : trimmed;
}

export const DiagramCanvas = forwardRef<DiagramCanvasHandle, DiagramCanvasProps>(function DiagramCanvas(
  {
    graph,
    selectedNodeId,
    selectedEdgeId,
    selectedGroupId,
    onSelectNode,
    onSelectEdge,
    onSelectGroup,
    onMoveNode,
    onMoveEnd,
    onConnect,
    fitSignal,
    interactive = true,
    className = '',
  },
  ref
) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const contentBounds = useMemo(() => computeContentBounds(graph), [graph]);
  const boundsRef = useRef(contentBounds);
  boundsRef.current = contentBounds;

  const [size, setSize] = useState(FALLBACK_SIZE);
  const sizeRef = useRef(size);
  const [camera, setCamera] = useState<Camera>(() => fitCamera(contentBounds, FALLBACK_SIZE));
  const userMovedRef = useRef(false);
  const [phase, setPhase] = useState(0);
  const [panning, setPanning] = useState(false);
  const [connectPreview, setConnectPreview] = useState<{ sourceId: string; x: number; y: number } | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const pointersRef = useRef(new Map<number, Point2D>());
  const gestureRef = useRef<Gesture | null>(null);

  const isDark = graph.theme === 'executive-dark';
  const iso = graph.view === 'isometric';
  const textPrimary = isDark ? '#F1F5F9' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#475569';
  const surface = isDark ? '#121620' : '#FFFFFF';
  const border = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.14)';

  const hasAnimatedEdges = useMemo(
    () => graph.animate && graph.edges.some((e) => e.pulse !== 'none'),
    [graph.animate, graph.edges]
  );

  // 60fps request-pulse animation loop (respects prefers-reduced-motion & pauses when no pulses)
  useEffect(() => {
    if (!hasAnimatedEdges) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    let raf = 0;
    let start: number | null = null;
    const tick = (ts: number) => {
      if (start === null) start = ts;
      setPhase(((ts - start) / 2800) % 1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [hasAnimatedEdges]);

  /** Reads the live canvas size (panels may have just opened or closed) and syncs state. */
  const measure = useCallback(() => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect && rect.width >= 1 && rect.height >= 1) {
      const cur = sizeRef.current;
      if (Math.abs(cur.w - rect.width) > 0.5 || Math.abs(cur.h - rect.height) > 0.5) {
        sizeRef.current = { w: rect.width, h: rect.height };
        setSize(sizeRef.current);
      }
    }
    return sizeRef.current;
  }, []);

  const fit = useCallback(() => {
    userMovedRef.current = false;
    setCamera(fitCamera(boundsRef.current, measure()));
  }, [measure]);

  const zoomBy = useCallback((factor: number, anchor?: Point2D) => {
    userMovedRef.current = true;
    const size = measure();
    setCamera((c) => {
      const zoom = clampZoom(c.zoom * factor);
      const ax = anchor?.x ?? size.w / 2;
      const ay = anchor?.y ?? size.h / 2;
      const wx = c.x + ax / c.zoom;
      const wy = c.y + ay / c.zoom;
      return { zoom, x: wx - ax / zoom, y: wy - ay / zoom };
    });
  }, [measure]);

  const graphRef = useRef(graph);
  graphRef.current = graph;
  const revealNode = useCallback(
    (id: string) => {
      const g = graphRef.current;
      const node = g.nodes.find((n) => n.id === id);
      if (!node) return;
      const b = computeContentBounds({ ...g, groups: [], edges: [], nodes: [node] });
      const size = measure();
      const margin = 24;
      setCamera((c) => {
        const viewW = size.w / c.zoom;
        const viewH = size.h / c.zoom;
        const pad = margin / c.zoom;
        let { x, y } = c;
        if (b.minX - pad < x) x = b.minX - pad;
        else if (b.minX + b.width + pad > x + viewW) x = Math.min(b.minX - pad, b.minX + b.width + pad - viewW);
        if (b.minY - pad < y) y = b.minY - pad;
        else if (b.minY + b.height + pad > y + viewH) y = Math.min(b.minY - pad, b.minY + b.height + pad - viewH);
        if (x === c.x && y === c.y) return c;
        userMovedRef.current = true;
        return { ...c, x, y };
      });
    },
    [measure]
  );

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => zoomBy(ZOOM_STEP),
      zoomOut: () => zoomBy(1 / ZOOM_STEP),
      fit,
      revealNode,
    }),
    [fit, zoomBy, revealNode]
  );

  // Track the viewport size. The first real measurement fits the diagram; after that, canvases
  // that manage fitting explicitly (the Studio) keep their camera so opening a side panel doesn't
  // rescale the diagram mid-edit, while passive previews stay fitted.
  const autoFitRef = useRef(fitSignal === undefined);
  autoFitRef.current = fitSignal === undefined;
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let measured = false;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width < 1 || rect.height < 1) return;
      const next = { w: rect.width, h: rect.height };
      sizeRef.current = next;
      setSize(next);
      if (!measured || (autoFitRef.current && !userMovedRef.current)) {
        setCamera(fitCamera(boundsRef.current, next));
      }
      measured = true;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Re-fit when asked to, when switching 2D/3D (different coordinate space), or — for canvases
  // that don't drive fitting explicitly — whenever the diagram changes and the user hasn't moved.
  useEffect(() => {
    fit();
  }, [fitSignal, graph.view, fit]);
  useEffect(() => {
    if (fitSignal === undefined && !userMovedRef.current) {
      setCamera(fitCamera(contentBounds, sizeRef.current));
    }
  }, [contentBounds, fitSignal]);

  // Non-passive wheel listener so preventDefault() blocks page scroll; zooms toward the cursor.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !interactive) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015));
      zoomBy(factor, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [interactive, zoomBy]);

  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  // Bring a newly selected node into view if it is off-screen (e.g. after adding or tabbing to it).
  useEffect(() => {
    if (!interactive || !selectedNodeId) return;
    const node = nodeById.get(selectedNodeId);
    if (!node) return;
    const c = nodeCenter(node);
    const p = iso ? projectIso(c.x, c.y, NODE_Z) : c;
    const { w, h } = measure();
    setCamera((cam) => {
      const sx = (p.x - cam.x) * cam.zoom;
      const sy = (p.y - cam.y) * cam.zoom;
      const margin = 60;
      if (sx > margin && sy > margin && sx < w - margin && sy < h - margin) return cam;
      return { ...cam, x: p.x - w / (2 * cam.zoom), y: p.y - h / (2 * cam.zoom) };
    });
    // Only react to selection changes, not to the node moving while it is dragged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodeId, interactive]);

  const orderedNodes = useMemo(
    () =>
      [...graph.nodes].sort((a, b) => (iso ? (a.x ?? 0) + (a.y ?? 0) - ((b.x ?? 0) + (b.y ?? 0)) : 0)),
    [graph.nodes, iso]
  );

  const toLocal = (clientX: number, clientY: number): Point2D => {
    const rect = svgRef.current?.getBoundingClientRect();
    return rect ? { x: clientX - rect.left, y: clientY - rect.top } : { x: clientX, y: clientY };
  };
  const toWorld = (local: Point2D, cam: Camera = camera): Point2D => ({
    x: cam.x + local.x / cam.zoom,
    y: cam.y + local.y / cam.zoom,
  });

  const capture = (pointerId: number) => {
    try {
      svgRef.current?.setPointerCapture(pointerId);
    } catch {
      // Ignore pointer capture errors (e.g. synthetic events)
    }
  };

  const startPinchIfTwoPointers = (): boolean => {
    const pts = [...pointersRef.current.values()];
    if (pts.length !== 2) return false;
    const g = gestureRef.current;
    if (g && g.type !== 'pan') return false;
    gestureRef.current = {
      type: 'pinch',
      startDist: Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
      startMid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
      orig: camera,
    };
    setPanning(true);
    return true;
  };

  const handleBackgroundPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!interactive || e.button > 0) return;
    const target = e.target as Element;
    const groupEl = target.closest?.('[data-group-id]');
    const isBg = (target as SVGElement).dataset?.role === 'bg';
    if (!isBg && !groupEl) return;
    const local = toLocal(e.clientX, e.clientY);
    pointersRef.current.set(e.pointerId, local);
    capture(e.pointerId);
    if (startPinchIfTwoPointers()) return;
    gestureRef.current = {
      type: 'pan',
      pointerId: e.pointerId,
      startX: local.x,
      startY: local.y,
      orig: camera,
      moved: false,
      groupId: groupEl?.getAttribute('data-group-id') ?? undefined,
    };
  };

  const startNodeDrag = (e: React.PointerEvent, node: DiagramNode) => {
    if (!interactive || e.button > 0) return;
    e.stopPropagation();
    const local = toLocal(e.clientX, e.clientY);
    pointersRef.current.set(e.pointerId, local);
    onSelectEdge?.(null);
    onSelectGroup?.(null);
    onSelectNode?.(node.id);
    if (gestureRef.current) return; // a second finger on a node doesn't start another gesture
    capture(e.pointerId);
    gestureRef.current = {
      type: 'node',
      pointerId: e.pointerId,
      nodeId: node.id,
      startX: local.x,
      startY: local.y,
      origX: node.x ?? 80,
      origY: node.y ?? 80,
      moved: false,
    };
  };

  const startConnect = (e: React.PointerEvent, node: DiagramNode) => {
    if (!interactive || !onConnect || e.button > 0) return;
    e.stopPropagation();
    e.preventDefault();
    const local = toLocal(e.clientX, e.clientY);
    pointersRef.current.set(e.pointerId, local);
    capture(e.pointerId);
    gestureRef.current = { type: 'connect', pointerId: e.pointerId, sourceId: node.id };
    const w = toWorld(local);
    setConnectPreview({ sourceId: node.id, x: w.x, y: w.y });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!interactive) return;
    const g = gestureRef.current;
    if (!g) return;
    const local = toLocal(e.clientX, e.clientY);
    if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, local);

    if (g.type === 'pinch') {
      const pts = [...pointersRef.current.values()];
      if (pts.length < 2) return;
      const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const zoom = clampZoom(g.orig.zoom * (dist / g.startDist));
      const anchorWorld = toWorld(g.startMid, g.orig);
      userMovedRef.current = true;
      setCamera({ zoom, x: anchorWorld.x - mid.x / zoom, y: anchorWorld.y - mid.y / zoom });
      return;
    }
    if (e.pointerId !== g.pointerId) return;

    if (g.type === 'connect') {
      const w = toWorld(local);
      setConnectPreview({ sourceId: g.sourceId, x: w.x, y: w.y });
      return;
    }

    const dxPx = local.x - g.startX;
    const dyPx = local.y - g.startY;
    if (!g.moved && Math.hypot(dxPx, dyPx) < DRAG_THRESHOLD_PX) return;
    g.moved = true;

    if (g.type === 'pan') {
      userMovedRef.current = true;
      setPanning(true);
      setCamera({ ...g.orig, x: g.orig.x - dxPx / g.orig.zoom, y: g.orig.y - dyPx / g.orig.zoom });
    } else if (g.type === 'node' && onMoveNode) {
      const dx = dxPx / camera.zoom;
      const dy = dyPx / camera.zoom;
      const delta = iso ? unprojectIso(dx, dy) : { x: dx, y: dy };
      onMoveNode(g.nodeId, Math.round(g.origX + delta.x), Math.round(g.origY + delta.y));
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const g = gestureRef.current;
    pointersRef.current.delete(e.pointerId);
    try {
      svgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture was already released
    }
    if (!g) return;

    if (g.type === 'pinch') {
      // Continue as a pan with the remaining finger.
      const [remainingId, remaining] = [...pointersRef.current.entries()][0] ?? [];
      gestureRef.current =
        remaining !== undefined && remainingId !== undefined
          ? { type: 'pan', pointerId: remainingId, startX: remaining.x, startY: remaining.y, orig: camera, moved: true }
          : null;
      if (!gestureRef.current) setPanning(false);
      return;
    }
    if (e.pointerId !== g.pointerId) return;
    gestureRef.current = null;
    setPanning(false);

    if (g.type === 'pan' && !g.moved && e.type === 'pointerup') {
      onSelectNode?.(null);
      onSelectEdge?.(null);
      onSelectGroup?.(g.groupId ?? null);
    } else if (g.type === 'node' && g.moved) {
      onMoveEnd?.(g.nodeId);
    } else if (g.type === 'connect') {
      setConnectPreview(null);
      if (e.type !== 'pointerup') return;
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node-id]');
      const targetId = hit?.getAttribute('data-node-id');
      if (targetId && targetId !== g.sourceId) onConnect?.(g.sourceId, targetId);
    }
  };

  const vbW = size.w / camera.zoom;
  const vbH = size.h / camera.zoom;
  const markerId = (pulse: string) => `${uid}-arrow-${pulse}`;

  const selectByKey = (e: React.KeyboardEvent, select: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      select();
    }
  };
  const trackFocus = (id: string) => ({
    onFocus: (e: React.FocusEvent<SVGGElement>) => {
      let visible = true;
      try {
        visible = e.currentTarget.matches(':focus-visible');
      } catch {
        // older browsers: always show the ring
      }
      if (visible) setFocusedId(id);
    },
    onBlur: () => setFocusedId((cur) => (cur === id ? null : cur)),
  });

  const connectSource = connectPreview ? nodeById.get(connectPreview.sourceId) : undefined;
  const connectFrom = connectSource
    ? iso
      ? projectIso(nodeCenter(connectSource).x, nodeCenter(connectSource).y, NODE_Z)
      : nodeCenter(connectSource)
    : null;

  return (
    <div
      ref={wrapRef}
      className={`relative h-full w-full overflow-hidden select-none ${
        isDark ? 'bg-[#090B10]' : 'bg-[#F8FAFC]'
      } ${className}`}
    >
      <svg
        ref={svgRef}
        role={interactive ? 'group' : 'img'}
        aria-roledescription={interactive ? 'diagram canvas' : undefined}
        aria-label={graph.title || 'Architecture Diagram Canvas'}
        viewBox={`${camera.x} ${camera.y} ${vbW} ${vbH}`}
        className={`h-full w-full ${panning ? 'cursor-grabbing' : interactive ? 'cursor-grab' : ''}`}
        style={interactive ? { touchAction: 'none' } : undefined}
        onPointerDown={handleBackgroundPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <defs>
          <filter id={`${uid}-glow`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <pattern id={`${uid}-grid`} width="32" height="32" patternUnits="userSpaceOnUse">
            <circle cx="1.5" cy="1.5" r="1.1" fill={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.08)'} />
          </pattern>
          {Object.entries(PULSE_HEX).map(([name, hex]) => (
            <marker
              key={name}
              id={markerId(name)}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={hex} fillOpacity={0.85} />
            </marker>
          ))}
        </defs>

        {/* Background Grid */}
        <rect
          data-role="bg"
          x={camera.x - vbW}
          y={camera.y - vbH}
          width={vbW * 3}
          height={vbH * 3}
          fill={`url(#${uid}-grid)`}
        />

        {/* Groups / Boundary Floor Plates */}
        {graph.groups.map((g) => {
          const gx = g.x ?? 40;
          const gy = g.y ?? 40;
          const gw = g.width ?? 320;
          const gh = g.height ?? 220;
          const accent = sanitizeHexColor(g.color, '#38BDF8');
          const isSelected = selectedGroupId === g.id;

          if (iso) {
            const plate = buildIsoFloorPlate(gx, gy, gw, gh, 10);
            return (
              <g key={g.id} data-group-id={g.id} className={interactive ? 'cursor-pointer' : ''}>
                <polygon points={plate.left} fill={accent} fillOpacity={0.11} />
                <polygon points={plate.right} fill={accent} fillOpacity={0.16} />
                <polygon
                  points={plate.top}
                  fill={accent}
                  fillOpacity={isDark ? 0.06 : 0.07}
                  stroke={accent}
                  strokeOpacity={isSelected ? 1 : 0.55}
                  strokeWidth={isSelected ? 2.5 : 1.5}
                  strokeDasharray={isSelected ? undefined : '6 4'}
                />
                <text
                  x={plate.labelAnchor.x}
                  y={plate.labelAnchor.y - 6}
                  fill={accent}
                  fontSize={11}
                  fontWeight={600}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {g.label.toUpperCase()}
                </text>
              </g>
            );
          }

          return (
            <g key={g.id} data-group-id={g.id} className={interactive ? 'cursor-pointer' : ''}>
              <rect
                x={gx}
                y={gy}
                width={gw}
                height={gh}
                rx={14}
                fill={accent}
                fillOpacity={isDark ? 0.06 : 0.05}
                stroke={accent}
                strokeOpacity={isSelected ? 1 : 0.5}
                strokeWidth={isSelected ? 2.5 : 1.5}
                strokeDasharray={isSelected ? undefined : '6 4'}
              />
              <text
                x={gx + 16}
                y={gy + 24}
                fill={accent}
                fontSize={11}
                fontWeight={600}
                fontFamily="JetBrains Mono, monospace"
              >
                {g.label.toUpperCase()}
                {g.subtitle ? ` — ${g.subtitle}` : ''}
              </text>
            </g>
          );
        })}

        {/* Edges, arrowheads & 60fps glowing packet pulses */}
        {graph.edges.map((edge: DiagramEdge, idx: number) => {
          const src = nodeById.get(edge.source);
          const tgt = nodeById.get(edge.target);
          if (!src || !tgt) return null;

          const pts = edgeGeometry(src, tgt, iso);
          const d = pointsToSvgPath(pts);
          const pulseKey = edge.pulse && edge.pulse in PULSE_HEX ? edge.pulse : 'cyan';
          const stroke = PULSE_HEX[pulseKey];
          const isSelected = selectedEdgeId === edge.id;
          const mid = samplePolyline(pts, 0.5);
          const speed = edge.speed ?? 1;
          const t = (phase * speed + idx * 0.19) % 1;
          const pulsePt = samplePolyline(pts, t);
          const trailPt = samplePolyline(pts, (t - 0.045 + 1) % 1);
          const select = () => {
            onSelectNode?.(null);
            onSelectGroup?.(null);
            onSelectEdge?.(edge.id);
          };

          return (
            <g
              key={edge.id}
              className={interactive ? 'cursor-pointer outline-none' : ''}
              tabIndex={interactive ? 0 : undefined}
              role={interactive ? 'button' : undefined}
              aria-pressed={interactive ? isSelected : undefined}
              aria-label={
                interactive
                  ? `Flow from ${src.label} to ${tgt.label}${edge.label ? `: ${edge.label}` : ''}`
                  : undefined
              }
              onKeyDown={interactive ? (e) => selectByKey(e, select) : undefined}
              {...(interactive ? trackFocus(`edge:${edge.id}`) : {})}
              onClick={(e) => {
                if (!interactive) return;
                e.stopPropagation();
                select();
              }}
            >
              {/* Hit area */}
              <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
              {focusedId === `edge:${edge.id}` && (
                <path d={d} fill="none" stroke="#38BDF8" strokeOpacity={0.5} strokeWidth={8} strokeLinecap="round" />
              )}
              <path
                d={d}
                fill="none"
                stroke={stroke}
                strokeOpacity={isSelected ? 0.95 : 0.5}
                strokeWidth={isSelected ? 3 : 2}
                strokeDasharray={edge.dashed ? '6 4' : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
                markerEnd={`url(#${markerId(pulseKey)})`}
                markerStart={edge.bidirectional ? `url(#${markerId(pulseKey)})` : undefined}
              />
              {graph.animate && pulseKey !== 'none' && (
                <>
                  <circle cx={trailPt.x} cy={trailPt.y} r={2.8} fill={stroke} opacity={0.45} />
                  <circle cx={pulsePt.x} cy={pulsePt.y} r={4.8} fill={stroke} filter={`url(#${uid}-glow)`} />
                </>
              )}
              {edge.label && (
                <g>
                  <rect
                    x={mid.x - Math.max(44, edge.label.length * 6.5 + 14) / 2}
                    y={mid.y - 10}
                    width={Math.max(44, edge.label.length * 6.5 + 14)}
                    height={20}
                    rx={6}
                    fill={surface}
                    stroke={isSelected ? stroke : border}
                    strokeWidth={1}
                  />
                  <text
                    x={mid.x}
                    y={mid.y + 3.5}
                    textAnchor="middle"
                    fill={textMuted}
                    fontSize={10}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {edge.label}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Nodes (Flat Cards or 3D Isometric Extruded Plinths) */}
        {orderedNodes.map((node: DiagramNode) => {
          const nx = node.x ?? 80;
          const ny = node.y ?? 80;
          const nw = node.width ?? NODE_WIDTH;
          const nh = node.height ?? NODE_HEIGHT;
          const cx = nx + nw / 2;
          const cy = ny + nh / 2;
          const resolved = resolveIconSlug(node.icon);
          const isSelected = selectedNodeId === node.id;
          const isFocused = focusedId === `node:${node.id}`;
          const isConnectTarget = !!connectPreview && connectPreview.sourceId !== node.id;
          const select = () => {
            onSelectEdge?.(null);
            onSelectGroup?.(null);
            onSelectNode?.(node.id);
          };
          const a11y = interactive
            ? {
                tabIndex: 0,
                role: 'button',
                'aria-pressed': isSelected,
                'aria-label': `${node.label}${node.subtitle ? `, ${node.subtitle}` : ''}`,
                onKeyDown: (e: React.KeyboardEvent) => selectByKey(e, select),
                ...trackFocus(`node:${node.id}`),
              }
            : {};
          const plinth = iso ? buildIsoPlinth(cx, cy, 44, 44, NODE_Z) : null;
          const handlePos = plinth
            ? { x: projectIso(cx + 44, cy - 44, NODE_Z).x + 12, y: projectIso(cx + 44, cy - 44, NODE_Z).y }
            : { x: nx + nw, y: cy };
          const badgeAnchor = plinth
            ? { x: plinth.centerTop.x + 34, y: plinth.centerTop.y - 40 }
            : { x: nx + nw - 8, y: ny + 8 };

          const badge = node.badge ? (
            <g pointerEvents="none">
              <rect
                x={badgeAnchor.x - Math.max(26, node.badge.length * 6 + 10)}
                y={badgeAnchor.y}
                width={Math.max(26, node.badge.length * 6 + 10)}
                height={16}
                rx={8}
                fill="#F59E0B"
                fillOpacity={0.95}
              />
              <text
                x={badgeAnchor.x - Math.max(26, node.badge.length * 6 + 10) / 2}
                y={badgeAnchor.y + 11.5}
                textAnchor="middle"
                fill="#0F172A"
                fontSize={9}
                fontWeight={700}
                fontFamily="JetBrains Mono, monospace"
              >
                {node.badge}
              </text>
            </g>
          ) : null;

          const handle =
            interactive && onConnect ? (
              <g
                data-role="handle"
                className={`cursor-crosshair transition-opacity ${
                  isSelected || isFocused ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                }`}
                onPointerDown={(e) => startConnect(e, node)}
              >
                <title>Drag to connect</title>
                <circle cx={handlePos.x} cy={handlePos.y} r={14} fill="transparent" />
                <circle
                  cx={handlePos.x}
                  cy={handlePos.y}
                  r={6.5}
                  fill={isDark ? '#0D1017' : '#FFFFFF'}
                  stroke="#38BDF8"
                  strokeWidth={2}
                />
                <path
                  d={`M ${handlePos.x - 3} ${handlePos.y} h 6 M ${handlePos.x} ${handlePos.y - 3} v 6`}
                  stroke="#38BDF8"
                  strokeWidth={1.6}
                  strokeLinecap="round"
                />
              </g>
            ) : null;

          const ringColor = isConnectTarget ? '#34D399' : '#38BDF8';

          if (plinth) {
            return (
              <g
                key={node.id}
                data-node-id={node.id}
                onPointerDown={(e) => startNodeDrag(e, node)}
                className={`group outline-none ${interactive ? 'cursor-move' : ''}`}
                {...a11y}
              >
                <polygon points={plinth.shadow} fill="#000000" fillOpacity={isDark ? 0.48 : 0.13} />
                <polygon
                  points={plinth.left}
                  fill={isDark ? '#0E131E' : '#E2E8F0'}
                  stroke={border}
                  strokeWidth={0.8}
                />
                <polygon
                  points={plinth.right}
                  fill={isDark ? '#0A0E17' : '#CBD5E1'}
                  stroke={border}
                  strokeWidth={0.8}
                />
                <polygon
                  points={plinth.top}
                  fill={isDark ? '#161C2A' : '#FFFFFF'}
                  stroke={isSelected || isFocused ? ringColor : resolved.dominantColor}
                  strokeOpacity={isSelected || isFocused ? 1 : 0.65}
                  strokeWidth={isSelected ? 2.4 : 1.4}
                  strokeDasharray={isFocused && !isSelected ? '4 3' : undefined}
                />
                <image
                  href={resolved.svgUrl}
                  x={plinth.centerTop.x - 24}
                  y={plinth.centerTop.y - 34}
                  width={48}
                  height={48}
                />
                <text
                  x={plinth.centerTop.x}
                  y={plinth.centerTop.y + 38}
                  textAnchor="middle"
                  fill={textPrimary}
                  fontSize={12}
                  fontWeight={600}
                >
                  {node.label}
                </text>
                {node.subtitle && (
                  <text
                    x={plinth.centerTop.x}
                    y={plinth.centerTop.y + 52}
                    textAnchor="middle"
                    fill={textMuted}
                    fontSize={9.5}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {node.subtitle}
                  </text>
                )}
                {badge}
                {handle}
              </g>
            );
          }

          return (
            <g
              key={node.id}
              data-node-id={node.id}
              onPointerDown={(e) => startNodeDrag(e, node)}
              className={`group outline-none ${interactive ? 'cursor-move' : ''}`}
              {...a11y}
            >
              {isFocused && (
                <rect
                  x={nx - 4}
                  y={ny - 4}
                  width={nw + 8}
                  height={nh + 8}
                  rx={15}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                />
              )}
              <rect
                x={nx}
                y={ny}
                width={nw}
                height={nh}
                rx={12}
                fill={surface}
                stroke={isSelected ? ringColor : border}
                strokeWidth={isSelected ? 2 : 1.2}
              />
              <rect
                x={nx + 12}
                y={ny}
                width={nw - 24}
                height={3}
                rx={1.5}
                fill={resolved.dominantColor}
                fillOpacity={0.85}
              />
              <image href={resolved.svgUrl} x={cx - 22} y={ny + 14} width={44} height={44} />
              <text x={cx} y={ny + 78} textAnchor="middle" fill={textPrimary} fontSize={12} fontWeight={600}>
                {node.label}
              </text>
              {node.subtitle && (
                <text
                  x={cx}
                  y={ny + 94}
                  textAnchor="middle"
                  fill={textMuted}
                  fontSize={9.5}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {node.subtitle}
                </text>
              )}
              {badge}
              {handle}
            </g>
          );
        })}

        {/* Live connector preview while dragging from a node handle */}
        {connectPreview && connectFrom && (
          <line
            x1={connectFrom.x}
            y1={connectFrom.y}
            x2={connectPreview.x}
            y2={connectPreview.y}
            stroke="#38BDF8"
            strokeWidth={2}
            strokeDasharray="6 4"
            markerEnd={`url(#${markerId('cyan')})`}
            pointerEvents="none"
          />
        )}
      </svg>

      {/* Bottom-right zoom controls */}
      {interactive && (
        <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-lg border border-white/10 bg-[#121620]/90 px-2 py-1 font-mono text-[11px] text-slate-300 backdrop-blur">
          <button
            type="button"
            onClick={() => zoomBy(1 / ZOOM_STEP)}
            disabled={camera.zoom <= ZOOM_MIN + 1e-3}
            className="px-1.5 hover:text-white disabled:opacity-35"
            aria-label="Zoom out"
            title="Zoom out (−)"
          >
            −
          </button>
          <span className="w-10 text-center" aria-live="polite">
            {Math.round(camera.zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => zoomBy(ZOOM_STEP)}
            disabled={camera.zoom >= ZOOM_MAX - 1e-3}
            className="px-1.5 hover:text-white disabled:opacity-35"
            aria-label="Zoom in"
            title="Zoom in (+)"
          >
            +
          </button>
          <button
            type="button"
            onClick={fit}
            className="ml-1 border-l border-white/10 pl-1.5 text-slate-400 hover:text-white"
            aria-label="Fit diagram to view"
            title="Fit diagram to view (0)"
          >
            Fit
          </button>
        </div>
      )}
    </div>
  );
});
