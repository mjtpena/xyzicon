import React, { useEffect, useMemo, useRef, useState } from 'react';
import { resolveIconSlug } from '../../lib/catalog';
import {
  buildIsoFloorPlate,
  buildIsoPlinth,
  buildRoutedEdgePoints,
  pointsToSvgPath,
  samplePolyline,
  unprojectIso,
} from '../../lib/isometric/math';
import { computeDiagramBounds } from '../../lib/exporters/svg';
import { NODE_HEIGHT, NODE_WIDTH, PULSE_HEX, type DiagramEdge, type DiagramGraph, type DiagramNode } from '../../lib/studio/types';
import { sanitizeHexColor } from '../../lib/url-state/codec';

interface DiagramCanvasProps {
  graph: DiagramGraph;
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  onSelectNode?: (id: string | null) => void;
  onSelectEdge?: (id: string | null) => void;
  onMoveNode?: (id: string, x: number, y: number) => void;
  interactive?: boolean;
  className?: string;
}

export const DiagramCanvas: React.FC<DiagramCanvasProps> = ({
  graph,
  selectedNodeId,
  selectedEdgeId,
  onSelectNode,
  onSelectEdge,
  onMoveNode,
  interactive = true,
  className = '',
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const frozenBoundsRef = useRef<ReturnType<typeof computeDiagramBounds> | null>(null);
  const [phase, setPhase] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<{
    type: 'node' | 'pan';
    nodeId?: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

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
      const elapsed = (ts - start) / 2800; // 2.8s seamless cycle
      setPhase(elapsed % 1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [hasAnimatedEdges]);

  // Non-passive wheel listener so preventDefault() blocks page scroll cleanly
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !interactive) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      setZoom((z) => Math.max(0.45, Math.min(2.4, +(z * factor).toFixed(2))));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [interactive]);

  const liveBounds = useMemo(() => computeDiagramBounds(graph), [graph]);
  const bounds = dragging?.type === 'node' && frozenBoundsRef.current ? frozenBoundsRef.current : liveBounds;
  const isDark = graph.theme === 'executive-dark';
  const iso = graph.view === 'isometric';

  const textPrimary = isDark ? '#F1F5F9' : '#0F172A';
  const textMuted = isDark ? '#94A3B8' : '#475569';
  const surface = isDark ? '#121620' : '#FFFFFF';
  const border = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.14)';

  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  const orderedNodes = useMemo(
    () =>
      [...graph.nodes].sort((a, b) =>
        iso ? (a.x ?? 0) + (a.y ?? 0) - ((b.x ?? 0) + (b.y ?? 0)) : 0
      ),
    [graph.nodes, iso]
  );

  const clientToSvgDelta = (dxPx: number, dyPx: number) => {
    const svg = svgRef.current;
    if (!svg) return { dx: dxPx, dy: dyPx };
    const rect = svg.getBoundingClientRect();
    const vbW = bounds.width / zoom;
    const vbH = bounds.height / zoom;
    const scaleX = vbW / Math.max(1, rect.width);
    const scaleY = vbH / Math.max(1, rect.height);
    const s = Math.max(scaleX, scaleY);
    return { dx: dxPx * s, dy: dyPx * s };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragging || !interactive) return;
    const { dx, dy } = clientToSvgDelta(
      e.clientX - dragging.startClientX,
      e.clientY - dragging.startClientY
    );
    if (dragging.type === 'pan') {
      setPan({ x: dragging.origX - dx, y: dragging.origY - dy });
    } else if (dragging.type === 'node' && dragging.nodeId && onMoveNode) {
      if (iso) {
        const deltaWorld = unprojectIso(dx, dy);
        onMoveNode(
          dragging.nodeId,
          Math.round(dragging.origX + deltaWorld.x),
          Math.round(dragging.origY + deltaWorld.y)
        );
      } else {
        onMoveNode(
          dragging.nodeId,
          Math.round(dragging.origX + dx),
          Math.round(dragging.origY + dy)
        );
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (dragging) {
      try {
        svgRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture was already released
      }
    }
    frozenBoundsRef.current = null;
    setDragging(null);
  };

  const vbW = bounds.width / zoom;
  const vbH = bounds.height / zoom;
  const vbX = bounds.minX + (bounds.width - vbW) / 2 + pan.x;
  const vbY = bounds.minY + (bounds.height - vbH) / 2 + pan.y;

  return (
    <div
      className={`relative h-full w-full overflow-hidden select-none ${
        isDark ? 'bg-[#090B10]' : 'bg-[#F8FAFC]'
      } ${className}`}
    >
      <svg
        ref={svgRef}
        role="img"
        aria-label={graph.title || 'Architecture Diagram Canvas'}
        viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
        className={`h-full w-full ${dragging?.type === 'pan' ? 'cursor-grabbing' : interactive ? 'cursor-grab' : ''}`}
        onPointerDown={(e) => {
          if (!interactive) return;
          if ((e.target as HTMLElement).dataset.role === 'bg') {
            onSelectNode?.(null);
            onSelectEdge?.(null);
            try {
              svgRef.current?.setPointerCapture(e.pointerId);
            } catch {
              // Ignore pointer capture errors
            }
            setDragging({
              type: 'pan',
              pointerId: e.pointerId,
              startClientX: e.clientX,
              startClientY: e.clientY,
              origX: pan.x,
              origY: pan.y,
            });
          }
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <defs>
          <filter id="studioGlow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <pattern id="studioDotGrid" width="32" height="32" patternUnits="userSpaceOnUse">
            <circle
              cx="1.5"
              cy="1.5"
              r="1.1"
              fill={isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.08)'}
            />
          </pattern>
        </defs>

        {/* Background Grid */}
        <rect
          data-role="bg"
          x={vbX - 2000}
          y={vbY - 2000}
          width={vbW + 4000}
          height={vbH + 4000}
          fill="url(#studioDotGrid)"
        />

        {/* Groups / Boundary Floor Plates */}
        {graph.groups.map((g) => {
          const gx = g.x ?? 40;
          const gy = g.y ?? 40;
          const gw = g.width ?? 320;
          const gh = g.height ?? 220;
          const accent = sanitizeHexColor(g.color, '#38BDF8');

          if (iso) {
            const plate = buildIsoFloorPlate(gx, gy, gw, gh, 10);
            return (
              <g key={g.id}>
                <polygon points={plate.left} fill={accent} fillOpacity={0.11} />
                <polygon points={plate.right} fill={accent} fillOpacity={0.16} />
                <polygon
                  points={plate.top}
                  fill={accent}
                  fillOpacity={isDark ? 0.06 : 0.07}
                  stroke={accent}
                  strokeOpacity={0.55}
                  strokeWidth={1.5}
                  strokeDasharray="6 4"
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
            <g key={g.id}>
              <rect
                x={gx}
                y={gy}
                width={gw}
                height={gh}
                rx={14}
                fill={accent}
                fillOpacity={isDark ? 0.06 : 0.05}
                stroke={accent}
                strokeOpacity={0.5}
                strokeWidth={1.5}
                strokeDasharray="6 4"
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

        {/* Edges & 60fps Glowing Packet Pulses */}
        {graph.edges.map((edge: DiagramEdge, idx: number) => {
          const src = nodeById.get(edge.source);
          const tgt = nodeById.get(edge.target);
          if (!src || !tgt) return null;

          const sx = (src.x ?? 80) + (src.width ?? NODE_WIDTH) / 2;
          const sy = (src.y ?? 80) + (src.height ?? NODE_HEIGHT) / 2;
          const tx = (tgt.x ?? 260) + (tgt.width ?? NODE_WIDTH) / 2;
          const ty = (tgt.y ?? 80) + (tgt.height ?? NODE_HEIGHT) / 2;
          const pts = buildRoutedEdgePoints(sx, sy, tx, ty, iso, 16);
          const d = pointsToSvgPath(pts);
          const stroke = PULSE_HEX[edge.pulse ?? 'cyan'] ?? PULSE_HEX.cyan;
          const isSelected = selectedEdgeId === edge.id;
          const mid = samplePolyline(pts, 0.5);
          const speed = edge.speed ?? 1;
          const t = (phase * speed + idx * 0.19) % 1;
          const pulsePt = samplePolyline(pts, t);
          const trailPt = samplePolyline(pts, (t - 0.045 + 1) % 1);

          return (
            <g
              key={edge.id}
              className={interactive ? 'cursor-pointer' : ''}
              onClick={(e) => {
                if (!interactive) return;
                e.stopPropagation();
                onSelectNode?.(null);
                onSelectEdge?.(edge.id);
              }}
            >
              {/* Hit area */}
              <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
              <path
                d={d}
                fill="none"
                stroke={stroke}
                strokeOpacity={isSelected ? 0.95 : 0.45}
                strokeWidth={isSelected ? 3 : 2}
                strokeDasharray={edge.dashed ? '6 4' : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {graph.animate && edge.pulse !== 'none' && (
                <>
                  <circle
                    cx={trailPt.x}
                    cy={trailPt.y}
                    r={2.8}
                    fill={stroke}
                    opacity={0.45}
                  />
                  <circle
                    cx={pulsePt.x}
                    cy={pulsePt.y}
                    r={4.8}
                    fill={stroke}
                    filter="url(#studioGlow)"
                  />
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

          const startNodeDrag = (e: React.PointerEvent) => {
            if (!interactive) return;
            e.stopPropagation();
            onSelectEdge?.(null);
            onSelectNode?.(node.id);
            frozenBoundsRef.current = liveBounds;
            try {
              svgRef.current?.setPointerCapture(e.pointerId);
            } catch {
              // Ignore pointer capture errors
            }
            setDragging({
              type: 'node',
              nodeId: node.id,
              pointerId: e.pointerId,
              startClientX: e.clientX,
              startClientY: e.clientY,
              origX: nx,
              origY: ny,
            });
          };

          if (iso) {
            const plinth = buildIsoPlinth(cx, cy, 44, 44, 16);
            return (
              <g
                key={node.id}
                onPointerDown={startNodeDrag}
                className={interactive ? 'cursor-move' : ''}
              >
                <polygon
                  points={plinth.shadow}
                  fill="#000000"
                  fillOpacity={isDark ? 0.48 : 0.13}
                />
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
                  stroke={isSelected ? '#38BDF8' : resolved.dominantColor}
                  strokeOpacity={isSelected ? 1 : 0.65}
                  strokeWidth={isSelected ? 2.4 : 1.4}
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
              </g>
            );
          }

          return (
            <g
              key={node.id}
              onPointerDown={startNodeDrag}
              className={interactive ? 'cursor-move' : ''}
            >
              <rect
                x={nx}
                y={ny}
                width={nw}
                height={nh}
                rx={12}
                fill={surface}
                stroke={isSelected ? '#38BDF8' : border}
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
              <image
                href={resolved.svgUrl}
                x={cx - 22}
                y={ny + 14}
                width={44}
                height={44}
              />
              <text
                x={cx}
                y={ny + 78}
                textAnchor="middle"
                fill={textPrimary}
                fontSize={12}
                fontWeight={600}
              >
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
            </g>
          );
        })}
      </svg>

      {/* Subtle Bottom-Right Zoom Pill */}
      {interactive && (
        <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-lg border border-white/10 bg-[#121620]/90 px-2 py-1 font-mono text-[11px] text-slate-300 backdrop-blur">
          <button
            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))}
            className="px-1.5 hover:text-white"
            aria-label="Zoom out"
          >
            −
          </button>
          <span className="w-10 text-center">{Math.round(zoom * 100)}%</span>
          <button
            onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.15).toFixed(2)))}
            className="px-1.5 hover:text-white"
            aria-label="Zoom in"
          >
            +
          </button>
          <button
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="ml-1 border-l border-white/10 pl-1.5 text-slate-400 hover:text-white"
          >
            Fit
          </button>
        </div>
      )}
    </div>
  );
};
