import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Check,
  Code2,
  Download,
  FileCode2,
  Film,
  FolderPlus,
  Layers,
  LayoutGrid,
  Lock,
  Moon,
  PanelLeft,
  Pause,
  Play,
  Plus,
  Redo2,
  Search,
  Share2,
  Sparkles,
  Sun,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react';
import { BLUEPRINTS, getBlueprintBySlug } from '../../data/blueprints';
import { resolveIconSlug, searchIcons, type IconEntry } from '../../lib/catalog';
import { importIacToDiagram } from '../../lib/dsl/iac-importer';
import { parseXyzDsl, serializeXyzDsl } from '../../lib/dsl/parser';
import { generateDrawioXml } from '../../lib/exporters/drawio';
import { generateExcalidrawJson } from '../../lib/exporters/excalidraw';
import {
  exportAnimatedGif,
  exportAnimatedWebm,
  exportDiagramPng,
  triggerDownload,
} from '../../lib/exporters/png-video-gif';
import { exportDiagramPptx } from '../../lib/exporters/pptx';
import { downloadBlob, renderDiagramToSvg } from '../../lib/exporters/svg';
import { computeElkLayout } from '../../lib/layout/elk';
import {
  getVerifiedStoredLicense,
  saveStoredLicense,
  subscribeLicenseChanges,
  verifyProLicenseKey,
  type VerifiedLicense,
} from '../../lib/license/crypto';
import {
  DEFAULT_DIAGRAM,
  type DiagramGraph,
  type PulseColor,
} from '../../lib/studio/types';
import {
  buildShareUrl,
  decodeDiagramFromHash,
  encodeDiagramToHash,
  hasComputedPositions,
} from '../../lib/url-state/codec';
import { UpgradeModal } from '../monetization/UpgradeModal';
import { DiagramCanvas } from './DiagramCanvas';

type LeftTab = 'icons' | 'dsl' | 'iac' | 'blueprints';

const SAMPLE_TERRAFORM = `resource "aws_api_gateway_rest_api" "edge_api" {
  name = "edge-api"
}

resource "aws_lambda_function" "agent_handler" {
  function_name = "agent-handler"
  source_arn    = aws_api_gateway_rest_api.edge_api.execution_arn
}

resource "aws_dynamodb_table" "session_store" {
  name = "session-store"
}

resource "aws_sqs_queue" "async_jobs" {
  name = "async-jobs"
}`;

export const StudioApp: React.FC = () => {
  const [graph, setGraph] = useState<DiagramGraph>(DEFAULT_DIAGRAM);
  const [dslText, setDslText] = useState(() => serializeXyzDsl(DEFAULT_DIAGRAM));
  const [dslErrors, setDslErrors] = useState<string[]>([]);
  const [iacText, setIacText] = useState(SAMPLE_TERRAFORM);
  const [leftTab, setLeftTab] = useState<LeftTab>('icons');
  const [iconQuery, setIconQuery] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [license, setLicense] = useState<VerifiedLicense | null>(null);
  const [upgradeModal, setUpgradeModal] = useState<{ open: boolean; feature?: string }>({ open: false });
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ label: string; pct: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dockOpen, setDockOpen] = useState(true);
  const [history, setHistory] = useState<{ past: DiagramGraph[]; future: DiagramGraph[] }>({
    past: [],
    future: [],
  });

  const toastTimerRef = useRef<number | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const dslTimerRef = useRef<number | null>(null);
  const dslLayoutSeqRef = useRef(0);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (dslTimerRef.current !== null) window.clearTimeout(dslTimerRef.current);
    };
  }, []);

  const commitGraph = useCallback((next: DiagramGraph, syncDsl = true) => {
    setGraph((prev) => {
      setHistory((h) => ({ past: [...h.past.slice(-29), prev], future: [] }));
      return next;
    });
    if (syncDsl) setDslText(serializeXyzDsl(next));
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      setGraph((cur) => {
        setHistory((currH) => ({
          past: currH.past.slice(0, -1),
          future: [cur, ...currH.future.slice(0, 29)],
        }));
        return previous;
      });
      setDslText(serializeXyzDsl(previous));
      return h;
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      setGraph((cur) => {
        setHistory((currH) => ({
          past: [...currH.past.slice(-29), cur],
          future: currH.future.slice(1),
        }));
        return next;
      });
      setDslText(serializeXyzDsl(next));
      return h;
    });
  }, []);

  const applyAutoLayout = useCallback(async (inputGraph: DiagramGraph, recordHistory = true) => {
    const laidOut = await computeElkLayout(inputGraph);
    if (recordHistory) {
      commitGraph(laidOut, true);
    } else {
      setGraph(laidOut);
      setDslText(serializeXyzDsl(laidOut));
    }
    return laidOut;
  }, [commitGraph]);

  // Close export dropdown on click-outside
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [exportMenuOpen]);

  // Keyboard shortcuts: Undo/Redo, Delete selected, Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape') {
        setExportMenuOpen(false);
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        return;
      }
      if (isEditing) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeId) {
          e.preventDefault();
          const next: DiagramGraph = {
            ...graph,
            nodes: graph.nodes.filter((n) => n.id !== selectedNodeId),
            edges: graph.edges.filter((ed) => ed.source !== selectedNodeId && ed.target !== selectedNodeId),
          };
          commitGraph(next);
          setSelectedNodeId(null);
        } else if (selectedEdgeId) {
          e.preventDefault();
          const next: DiagramGraph = {
            ...graph,
            edges: graph.edges.filter((ed) => ed.id !== selectedEdgeId),
          };
          commitGraph(next);
          setSelectedEdgeId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commitGraph, graph, handleRedo, handleUndo, selectedEdgeId, selectedNodeId]);

  // Hydrate license (with Ed25519 re-verification) + URL hash (#activate=... / #d=...) or query params
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeLicenseChanges((nextLic) => {
      if (active) setLicense(nextLic);
    });

    (async () => {
      let verifiedLicense = await getVerifiedStoredLicense();
      if (active) setLicense(verifiedLicense);

      const params = new URLSearchParams(window.location.search);
      const hashClean = window.location.hash.replace(/^#/, '');
      const hashActivateMatch = hashClean.match(/(?:^|&)activate=([^&]+)/);
      const activateKey = hashActivateMatch
        ? decodeURIComponent(hashActivateMatch[1])
        : params.get('activate');

      if (activateKey) {
        const res = await verifyProLicenseKey(activateKey);
        if (res.valid && res.license) {
          saveStoredLicense(res.license);
          verifiedLicense = res.license;
          if (active) setLicense(res.license);
          flash(`XYZ Architect Pro activated for ${res.license.email}`);
        } else {
          flash(res.error || 'Invalid or unverified license key');
        }
        // Always strip activation key from both query string and hash
        params.delete('activate');
        const cleanSearch = params.toString() ? `?${params.toString()}` : '';
        const cleanHash = hashActivateMatch ? '' : window.location.hash;
        window.history.replaceState(null, '', `${window.location.pathname}${cleanSearch}${cleanHash}`);
      }

      const hashGraph = decodeDiagramFromHash(window.location.hash);
      if (hashGraph) {
        if (hasComputedPositions(hashGraph)) {
          if (active) {
            setGraph(hashGraph);
            setDslText(serializeXyzDsl(hashGraph));
          }
        } else {
          await applyAutoLayout(hashGraph, false);
        }
        flash('Loaded diagram from shareable URL payload');
        return;
      }

      const bpSlug = params.get('blueprint');
      if (bpSlug) {
        const bp = getBlueprintBySlug(bpSlug);
        if (bp) {
          if (bp.tier === 'pro' && !verifiedLicense) {
            if (active) setUpgradeModal({ open: true, feature: bp.title });
            await applyAutoLayout(DEFAULT_DIAGRAM, false);
            return;
          }
          await applyAutoLayout(bp.graph, false);
          flash(`Loaded blueprint: ${bp.title}`);
          return;
        }
      }

      const addSlug = params.get('add');
      if (addSlug) {
        const resolved = resolveIconSlug(addSlug);
        const starter: DiagramGraph = {
          title: `${resolved.name} Reference Architecture`,
          theme: 'executive-dark',
          view: 'isometric',
          direction: 'LR',
          animate: true,
          groups: [
            { id: 'core_zone', label: 'Cloud Production Zone', subtitle: resolved.category, color: resolved.dominantColor },
          ],
          nodes: [
            { id: 'client', icon: 'generic/client-web', label: 'Enterprise Client', subtitle: 'HTTPS / SSO' },
            { id: 'gateway', icon: 'generic/load-balancer', label: 'Edge Gateway', subtitle: 'TLS + WAF', groupId: 'core_zone' },
            { id: 'primary', icon: resolved.id, label: resolved.name, subtitle: resolved.category, groupId: 'core_zone' },
            { id: 'ai_obs', icon: 'ai/eval-harness', label: 'Telemetry & Audit', subtitle: 'OpenTelemetry', groupId: 'core_zone' },
          ],
          edges: [
            { id: 'e1', source: 'client', target: 'gateway', label: 'HTTPS', pulse: 'cyan' },
            { id: 'e2', source: 'gateway', target: 'primary', label: 'gRPC / REST', pulse: 'emerald' },
            { id: 'e3', source: 'primary', target: 'ai_obs', label: 'Metrics', pulse: 'amber', dashed: true },
          ],
        };
        await applyAutoLayout(starter, false);
        return;
      }

      await applyAutoLayout(DEFAULT_DIAGRAM, false);
    })();

    return () => {
      active = false;
      unsubscribe();
    };
  }, [applyAutoLayout, flash]);

  const iconResults = useMemo(() => searchIcons(iconQuery, { limit: 48 }), [iconQuery]);
  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graph.nodes, selectedNodeId]
  );
  const selectedEdge = useMemo(
    () => graph.edges.find((e) => e.id === selectedEdgeId) ?? null,
    [graph.edges, selectedEdgeId]
  );

  const handleDslChange = (next: string) => {
    setDslText(next);
    const { graph: parsed, errors } = parseXyzDsl(next);
    setDslErrors(errors);
    if (parsed.nodes.length > 0) {
      const prevNodes = new Map(graph.nodes.map((n) => [n.id, n]));
      const prevGroups = new Map(graph.groups.map((g) => [g.id, g]));
      const needsLayout =
        parsed.direction !== graph.direction ||
        parsed.groups.length !== graph.groups.length ||
        parsed.nodes.some((n) => !prevNodes.has(n.id) || prevNodes.get(n.id)?.groupId !== n.groupId);

      if (needsLayout) {
        if (dslTimerRef.current !== null) window.clearTimeout(dslTimerRef.current);
        const seq = ++dslLayoutSeqRef.current;
        dslTimerRef.current = window.setTimeout(() => {
          computeElkLayout(parsed)
            .then((laid) => {
              if (dslLayoutSeqRef.current === seq) setGraph(laid);
            })
            .catch(() => {
              // Ignore transient layout errors while typing
            });
        }, 180);
      } else {
        setGraph({
          ...parsed,
          groups: parsed.groups.map((g) => ({ ...prevGroups.get(g.id), ...g })),
          nodes: parsed.nodes.map((n) => ({ ...prevNodes.get(n.id), ...n })),
        });
      }
    }
  };

  const handleAddIconNode = async (icon: IconEntry) => {
    const id = `${icon.slug.replace(/[^a-z0-9]/gi, '_')}_${graph.nodes.length + 1}`;
    const nextGraph: DiagramGraph = {
      ...graph,
      nodes: [
        ...graph.nodes,
        {
          id,
          icon: icon.id,
          label: icon.name,
          subtitle: icon.category,
          groupId: graph.groups[0]?.id,
        },
      ],
    };
    await applyAutoLayout(nextGraph);
    setSelectedNodeId(id);
    flash(`Added ${icon.name}`);
  };

  const handleAddGroup = async () => {
    const id = `zone_${graph.groups.length + 1}`;
    const next: DiagramGraph = {
      ...graph,
      groups: [
        ...graph.groups,
        {
          id,
          label: `Trust Zone ${graph.groups.length + 1}`,
          subtitle: '10.1.0.0/16',
          color: '#34D399',
        },
      ],
    };
    await applyAutoLayout(next);
    flash('Added boundary group');
  };

  const handleImportIac = async () => {
    const { format, graph: imported } = importIacToDiagram(iacText);
    if (imported.nodes.length === 0) {
      flash('No resources detected — paste Terraform, Bicep, Docker Compose, or Mermaid');
      return;
    }
    await applyAutoLayout(imported);
    flash(`Imported ${imported.nodes.length} resources from ${format.toUpperCase()} + ran ELK auto-layout`);
  };

  const handleShareUrl = async () => {
    const hash = encodeDiagramToHash(graph);
    window.history.replaceState(null, '', hash);
    const full = buildShareUrl(graph, `${window.location.origin}/studio`);
    try {
      await navigator.clipboard.writeText(full);
      flash('Copied zero-backend shareable URL (#d=...) to clipboard');
    } catch {
      flash('Updated URL bar with shareable #d= diagram link');
    }
  };

  const requirePro = (featureName: string, action: () => Promise<void>) => {
    setExportMenuOpen(false);
    if (!license) {
      setUpgradeModal({ open: true, feature: featureName });
      return;
    }
    action().catch((err) => {
      flash(`Export error: ${err instanceof Error ? err.message : 'Unknown error'}`);
      setExportProgress(null);
    });
  };

  const slugName =
    graph.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 42) || 'xyz-architecture';

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#090B10] text-slate-100">
      {/* Top Studio Header Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/8 bg-[#0D1017] px-3 sm:px-4">
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => setDockOpen((v) => !v)}
            aria-label={dockOpen ? 'Hide left dock' : 'Show left dock'}
            title="Toggle Left Dock"
            className="rounded-lg border border-white/10 bg-[#121620] p-1.5 text-slate-300 hover:border-white/20 hover:text-white"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <a
            href="/"
            className="flex items-center gap-2 font-mono text-sm font-bold tracking-tight text-white"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-400/15 text-sky-400 ring-1 ring-sky-400/30">
              XYZ
            </span>
            <span className="hidden sm:inline">Architecture Studio</span>
          </a>
          <span className="text-white/15">/</span>
          <input
            type="text"
            value={graph.title}
            onChange={(e) => {
              const next = { ...graph, title: e.target.value };
              setGraph(next);
              setDslText(serializeXyzDsl(next));
            }}
            className="w-40 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm font-medium text-slate-200 hover:border-white/10 focus:border-sky-400 focus:bg-[#121620] focus:outline-none sm:w-64"
            aria-label="Diagram title"
          />
        </div>

        {/* Center Spatial Controls */}
        <div className="flex items-center gap-1.5">
          {/* 2D <-> 3D Isometric Toggle */}
          <div className="flex rounded-lg border border-white/10 bg-[#121620] p-0.5 font-mono text-xs">
            <button
              type="button"
              onClick={() => commitGraph({ ...graph, view: '2d' })}
              className={`rounded-md px-2.5 py-1 transition ${
                graph.view === '2d'
                  ? 'bg-sky-400/20 text-sky-300'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              2D Flat
            </button>
            <button
              type="button"
              onClick={() => commitGraph({ ...graph, view: 'isometric' })}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                graph.view === 'isometric'
                  ? 'bg-sky-400 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Box className="h-3.5 w-3.5" /> 3D XYZ
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              commitGraph({
                ...graph,
                theme: graph.theme === 'executive-dark' ? 'executive-light' : 'executive-dark',
              })
            }
            aria-label="Toggle Dark or Executive Light Slide Theme"
            title="Toggle Dark / Executive Light Slide Theme"
            className="rounded-lg border border-white/10 bg-[#121620] p-2 text-slate-300 hover:border-white/20 hover:text-white"
          >
            {graph.theme === 'executive-dark' ? (
              <Moon className="h-4 w-4 text-sky-400" />
            ) : (
              <Sun className="h-4 w-4 text-amber-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => commitGraph({ ...graph, animate: !graph.animate })}
            aria-label="Toggle Animated Data Pulses"
            title="Toggle Animated Data Pulses"
            className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium sm:inline-flex ${
              graph.animate
                ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300'
                : 'border-white/10 bg-[#121620] text-slate-400'
            }`}
          >
            {graph.animate ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            Pulses
          </button>

          <button
            type="button"
            onClick={handleUndo}
            disabled={history.past.length === 0}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="hidden rounded-lg border border-white/10 bg-[#121620] p-2 text-slate-300 hover:border-white/20 hover:text-white disabled:opacity-35 md:inline-flex"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={history.future.length === 0}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            className="hidden rounded-lg border border-white/10 bg-[#121620] p-2 text-slate-300 hover:border-white/20 hover:text-white disabled:opacity-35 md:inline-flex"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={() => {
              const nextDir = graph.direction === 'LR' ? 'TB' : 'LR';
              applyAutoLayout({ ...graph, direction: nextDir });
              flash(`Auto-Layout (ELK ${nextDir})`);
            }}
            title="Run Deterministic ELK Auto-Layout (toggles LR / TB)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-400/40 hover:text-sky-300"
          >
            <Wand2 className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden md:inline">Auto-Layout ({graph.direction})</span>
          </button>
        </div>

        {/* Right Actions: Share, Pro Badge, Export */}
        <div ref={exportMenuRef} className="relative flex items-center gap-2">
          <button
            type="button"
            onClick={handleShareUrl}
            className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-[#121620] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-white/20 sm:inline-flex"
          >
            <Share2 className="h-3.5 w-3.5" /> Share
          </button>

          {license ? (
            <span className="hidden items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 lg:inline-flex">
              <Sparkles className="h-3 w-3" /> PRO ACTIVE
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setUpgradeModal({ open: true })}
              className="hidden items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/10 px-2.5 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-500/20 lg:inline-flex"
            >
              <Sparkles className="h-3.5 w-3.5" /> Pro $49
            </button>
          )}

          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={exportMenuOpen}
            onClick={() => setExportMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-300"
          >
            <Download className="h-3.5 w-3.5" /> Export
          </button>

          {/* Export Dropdown */}
          {exportMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-11 z-40 w-72 rounded-xl border border-white/12 bg-[#121620] p-2 shadow-2xl"
            >
              <div className="px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Free Tier Exports
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  setExportMenuOpen(false);
                  try {
                    const blob = await exportDiagramPng(
                      { ...graph, view: '2d' },
                      { scale: 1, background: 'theme', watermark: true }
                    );
                    triggerDownload(blob, `${slugName}-2d.png`);
                    flash('Exported 2D PNG');
                  } catch (err) {
                    flash(`Export error: ${err instanceof Error ? err.message : 'Unknown error'}`);
                  }
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 hover:bg-white/8"
              >
                <span>Standard 2D PNG (1x)</span>
                <span className="font-mono text-[10px] text-slate-500">FREE</span>
              </button>
              <button
                onClick={() => {
                  setExportMenuOpen(false);
                  downloadBlob(
                    new Blob([JSON.stringify(graph, null, 2)], { type: 'application/json' }),
                    `${slugName}.xyz.json`
                  );
                  flash('Exported .xyz.json');
                }}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 hover:bg-white/8"
              >
                <span>Raw Diagram JSON (.xyz)</span>
                <span className="font-mono text-[10px] text-slate-500">FREE</span>
              </button>

              <div className="my-1.5 border-t border-white/8" />
              <div className="flex items-center justify-between px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-sky-400">
                <span>XYZ Architect Pro Exports</span>
                {!license && <Lock className="h-3 w-3 text-amber-400" />}
              </div>

              <button
                onClick={() =>
                  requirePro('1080p Animated Flow Video (.webm)', async () => {
                    setExportProgress({ label: 'Recording 1080p WebM video…', pct: 0 });
                    const blob = await exportAnimatedWebm(
                      graph,
                      { fps: 30, durationSec: 4, width: 1920, height: 1080 },
                      (pct) => setExportProgress({ label: 'Recording 1080p WebM video…', pct })
                    );
                    triggerDownload(blob, `${slugName}-animated.webm`);
                    setExportProgress(null);
                    flash('Exported 1080p Animated .webm Video');
                  })
                }
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
              >
                <span className="flex items-center gap-2">
                  <Film className="h-3.5 w-3.5 text-sky-400" /> Animated Video (.webm 1080p)
                </span>
                <span className="font-mono text-[10px] text-sky-300">PRO</span>
              </button>

              <button
                onClick={() =>
                  requirePro('Looping Animated GIF', async () => {
                    setExportProgress({ label: 'Encoding looping .gif…', pct: 0 });
                    const blob = await exportAnimatedGif(
                      graph,
                      { fps: 15, durationSec: 3, width: 960, height: 540 },
                      (pct) => setExportProgress({ label: 'Encoding looping .gif…', pct })
                    );
                    triggerDownload(blob, `${slugName}-loop.gif`);
                    setExportProgress(null);
                    flash('Exported Looping Animated .gif');
                  })
                }
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
              >
                <span>Looping Animated GIF (.gif)</span>
                <span className="font-mono text-[10px] text-sky-300">PRO</span>
              </button>

              <button
                onClick={() =>
                  requirePro('4K Isometric PNG', async () => {
                    const blob = await exportDiagramPng(graph, {
                      scale: 3,
                      background: 'theme',
                      watermark: false,
                    });
                    triggerDownload(blob, `${slugName}-4k-${graph.view}.png`);
                    flash('Exported 4K Clean PNG');
                  })
                }
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
              >
                <span>4K Isometric PNG (Clean)</span>
                <span className="font-mono text-[10px] text-sky-300">PRO</span>
              </button>

              <button
                onClick={() =>
                  requirePro('Clean Vector SVG', async () => {
                    const svg = await renderDiagramToSvg(graph, {
                      background: 'theme',
                      watermark: false,
                    });
                    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${slugName}-${graph.view}.svg`);
                    flash('Exported Crisp Vector SVG');
                  })
                }
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
              >
                <span>Crisp Vector SVG (.svg)</span>
                <span className="font-mono text-[10px] text-sky-300">PRO</span>
              </button>

              <button
                onClick={() =>
                  requirePro('Native PowerPoint Deck (.pptx)', async () => {
                    setExportProgress({ label: 'Building 2-slide PowerPoint (.pptx)…', pct: 45 });
                    await exportDiagramPptx(graph);
                    setExportProgress(null);
                    flash('Exported Native PowerPoint (.pptx)');
                  })
                }
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
              >
                <span>PowerPoint Deck (.pptx)</span>
                <span className="font-mono text-[10px] text-emerald-300">2 SLIDES</span>
              </button>

              <button
                onClick={() =>
                  requirePro('Draw.io XML (.drawio)', async () => {
                    const xml = await generateDrawioXml(graph);
                    downloadBlob(new Blob([xml], { type: 'application/xml' }), `${slugName}.drawio`);
                    flash('Exported Native Draw.io (.drawio)');
                  })
                }
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
              >
                <span>Draw.io Editable (.drawio)</span>
                <span className="font-mono text-[10px] text-sky-300">PRO</span>
              </button>

              <button
                onClick={() =>
                  requirePro('Excalidraw JSON (.excalidraw)', async () => {
                    const json = await generateExcalidrawJson(graph);
                    downloadBlob(
                      new Blob([json], { type: 'application/json' }),
                      `${slugName}.excalidraw`
                    );
                    flash('Exported Native Excalidraw (.excalidraw)');
                  })
                }
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
              >
                <span>Excalidraw v2 (.excalidraw)</span>
                <span className="font-mono text-[10px] text-sky-300">PRO</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="relative flex min-h-0 flex-1">
        {/* Left Dock: Icons | DSL | IaC | Blueprints */}
        {dockOpen && (
        <aside className="absolute inset-y-0 left-0 z-20 flex w-72 shrink-0 flex-col border-r border-white/8 bg-[#0D1017] shadow-2xl md:static md:w-80 md:shadow-none">
          <div role="tablist" aria-label="Studio workspace panels" className="grid grid-cols-4 border-b border-white/8 p-1 font-mono text-[11px]">
            {(
              [
                ['icons', 'Icons', LayoutGrid],
                ['dsl', 'DSL', Code2],
                ['iac', 'IaC', FileCode2],
                ['blueprints', 'Vault', Layers],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={leftTab === id}
                onClick={() => setLeftTab(id)}
                className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 transition ${
                  leftTab === id
                    ? 'bg-sky-400/15 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {leftTab === 'icons' && (
              <div className="space-y-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={iconQuery}
                    onChange={(e) => setIconQuery(e.target.value)}
                    placeholder="Search 1,700+ icons…"
                    className="w-full rounded-lg border border-white/10 bg-[#121620] py-2 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <button
                  onClick={handleAddGroup}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-sky-400/35 bg-sky-500/5 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/10"
                >
                  <FolderPlus className="h-3.5 w-3.5" /> Add VPC / Boundary Group
                </button>
                <div className="grid grid-cols-3 gap-2">
                  {iconResults.map((icon) => (
                    <button
                      key={icon.id}
                      onClick={() => handleAddIconNode(icon)}
                      className="flex flex-col items-center rounded-lg border border-white/8 bg-[#121620] p-2 text-center transition hover:border-sky-400/50 hover:bg-[#161C2A]"
                      title={`Click to add ${icon.name}`}
                    >
                      <img src={icon.svgUrl} alt={icon.name} loading="lazy" className="mb-1 h-8 w-8 object-contain" />
                      <span className="line-clamp-1 w-full text-[10px] text-slate-300">
                        {icon.name.replace(/^(AWS|Azure|GCP)\s+/, '')}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {leftTab === 'dsl' && (
              <div className="flex h-full flex-col gap-2">
                <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span>LIVE XYZ DSL (TWO-WAY SYNC)</span>
                  <button
                    onClick={() => applyAutoLayout(graph)}
                    className="text-sky-400 hover:underline"
                  >
                    Re-Layout
                  </button>
                </div>
                <textarea
                  value={dslText}
                  onChange={(e) => handleDslChange(e.target.value)}
                  spellCheck={false}
                  className="min-h-[420px] flex-1 rounded-lg border border-white/10 bg-[#090B10] p-3 font-mono text-[11px] leading-relaxed text-sky-100 focus:border-sky-400 focus:outline-none"
                />
                {dslErrors.length > 0 && (
                  <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-2 font-mono text-[10px] text-rose-300">
                    {dslErrors.slice(0, 3).map((err, i) => (
                      <div key={i}>{err}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {leftTab === 'iac' && (
              <div className="flex h-full flex-col gap-2.5">
                <p className="text-xs text-slate-400">
                  Paste <span className="text-slate-200">Terraform (.tf)</span>,{' '}
                  <span className="text-slate-200">Azure Bicep</span>,{' '}
                  <span className="text-slate-200">Docker Compose</span>, or{' '}
                  <span className="text-slate-200">Mermaid</span>. Auto-maps cloud services & runs ELK layout.
                </p>
                <textarea
                  value={iacText}
                  onChange={(e) => setIacText(e.target.value)}
                  spellCheck={false}
                  className="min-h-[320px] flex-1 rounded-lg border border-white/10 bg-[#090B10] p-3 font-mono text-[11px] leading-relaxed text-emerald-100 focus:border-sky-400 focus:outline-none"
                />
                <button
                  onClick={handleImportIac}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-400 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-300"
                >
                  <Wand2 className="h-3.5 w-3.5" /> Parse & Generate 3D Diagram
                </button>
              </div>
            )}

            {leftTab === 'blueprints' && (
              <div className="space-y-2">
                {BLUEPRINTS.map((bp) => {
                  const locked = bp.tier === 'pro' && !license;
                  return (
                    <button
                      key={bp.slug}
                      onClick={() => {
                        if (locked) {
                          setUpgradeModal({ open: true, feature: bp.title });
                          return;
                        }
                        applyAutoLayout(bp.graph);
                        flash(`Loaded ${bp.title}`);
                      }}
                      className="w-full rounded-lg border border-white/8 bg-[#121620] p-2.5 text-left transition hover:border-sky-400/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100">{bp.title}</span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${
                            bp.tier === 'free'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : locked
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-sky-500/15 text-sky-300'
                          }`}
                        >
                          {bp.tier === 'free' ? 'FREE' : locked ? 'PRO 🔒' : 'PRO'}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-1 text-[11px] text-slate-400">{bp.subtitle}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
        )}

        {/* Center Interactive Canvas */}
        <main className="relative flex-1">
          <DiagramCanvas
            graph={graph}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            onSelectNode={setSelectedNodeId}
            onSelectEdge={setSelectedEdgeId}
            onMoveNode={(id, x, y) =>
              setGraph((prev) => ({
                ...prev,
                nodes: prev.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)),
              }))
            }
          />

          {/* Video / GIF / PPTX Export Progress Overlay */}
          {exportProgress && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/65 backdrop-blur-sm">
              <div className="w-80 rounded-2xl border border-white/12 bg-[#121620] p-5 shadow-2xl">
                <div className="mb-2 flex items-center justify-between text-xs font-medium text-white">
                  <span>{exportProgress.label}</span>
                  <span className="font-mono text-sky-400">{exportProgress.pct}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-sky-400 transition-all duration-150"
                    style={{ width: `${exportProgress.pct}%` }}
                  />
                </div>
              </div>
            </div>
          )}
        </main>

        {/* Right Inspector Panel (when a node or edge is selected) */}
        {(selectedNode || selectedEdge) && (
          <aside className="w-68 shrink-0 border-l border-white/8 bg-[#0D1017] p-4">
            {selectedNode && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] uppercase text-sky-400">Node Inspector</span>
                  <button
                    onClick={() => {
                      const next: DiagramGraph = {
                        ...graph,
                        nodes: graph.nodes.filter((n) => n.id !== selectedNode.id),
                        edges: graph.edges.filter(
                          (e) => e.source !== selectedNode.id && e.target !== selectedNode.id
                        ),
                      };
                      setGraph(next);
                      setDslText(serializeXyzDsl(next));
                      setSelectedNodeId(null);
                    }}
                    className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                    title="Delete node"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[10px] text-slate-400">LABEL</label>
                  <input
                    type="text"
                    value={selectedNode.label}
                    onChange={(e) => {
                      const next = {
                        ...graph,
                        nodes: graph.nodes.map((n) =>
                          n.id === selectedNode.id ? { ...n, label: e.target.value } : n
                        ),
                      };
                      setGraph(next);
                      setDslText(serializeXyzDsl(next));
                    }}
                    className="w-full rounded-lg border border-white/10 bg-[#121620] px-2.5 py-1.5 text-xs text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[10px] text-slate-400">SUBTITLE / SLA</label>
                  <input
                    type="text"
                    value={selectedNode.subtitle ?? ''}
                    onChange={(e) => {
                      const next = {
                        ...graph,
                        nodes: graph.nodes.map((n) =>
                          n.id === selectedNode.id ? { ...n, subtitle: e.target.value } : n
                        ),
                      };
                      setGraph(next);
                      setDslText(serializeXyzDsl(next));
                    }}
                    placeholder="e.g. Multi-Region • 99.999%"
                    className="w-full rounded-lg border border-white/10 bg-[#121620] px-2.5 py-1.5 font-mono text-xs text-slate-200 focus:border-sky-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[10px] text-slate-400">CONNECT TO NODE</label>
                  <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
                    {graph.nodes
                      .filter((n) => n.id !== selectedNode.id)
                      .map((target) => (
                        <button
                          key={target.id}
                          onClick={() => {
                            const next: DiagramGraph = {
                              ...graph,
                              edges: [
                                ...graph.edges,
                                {
                                  id: `e_${Date.now()}`,
                                  source: selectedNode.id,
                                  target: target.id,
                                  label: 'HTTPS',
                                  pulse: 'cyan',
                                },
                              ],
                            };
                            setGraph(next);
                            setDslText(serializeXyzDsl(next));
                            flash(`Connected ${selectedNode.label} → ${target.label}`);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-white/10 bg-[#121620] px-2 py-1 text-[10px] text-slate-300 hover:border-sky-400/50 hover:text-sky-200"
                        >
                          <Plus className="h-2.5 w-2.5" /> {target.label}
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            )}

            {selectedEdge && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] uppercase text-sky-400">Flow Inspector</span>
                  <button
                    onClick={() => {
                      const next = {
                        ...graph,
                        edges: graph.edges.filter((e) => e.id !== selectedEdge.id),
                      };
                      setGraph(next);
                      setDslText(serializeXyzDsl(next));
                      setSelectedEdgeId(null);
                    }}
                    className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                    title="Delete edge"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[10px] text-slate-400">PROTOCOL / LABEL</label>
                  <input
                    type="text"
                    value={selectedEdge.label ?? ''}
                    onChange={(e) => {
                      const next = {
                        ...graph,
                        edges: graph.edges.map((ed) =>
                          ed.id === selectedEdge.id ? { ...ed, label: e.target.value } : ed
                        ),
                      };
                      setGraph(next);
                      setDslText(serializeXyzDsl(next));
                    }}
                    className="w-full rounded-lg border border-white/10 bg-[#121620] px-2.5 py-1.5 font-mono text-xs text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[10px] text-slate-400">PULSE COLOR</label>
                  <div className="grid grid-cols-5 gap-1.5">
                    {(['cyan', 'emerald', 'amber', 'rose', 'none'] as PulseColor[]).map((c) => (
                      <button
                        key={c}
                        onClick={() => {
                          const next = {
                            ...graph,
                            edges: graph.edges.map((ed) =>
                              ed.id === selectedEdge.id ? { ...ed, pulse: c } : ed
                            ),
                          };
                          setGraph(next);
                          setDslText(serializeXyzDsl(next));
                        }}
                        className={`rounded border py-1 font-mono text-[9px] uppercase ${
                          selectedEdge.pulse === c
                            ? 'border-sky-400 bg-sky-400/20 text-white'
                            : 'border-white/10 bg-[#121620] text-slate-400'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      commitGraph({
                        ...graph,
                        edges: graph.edges.map((ed) =>
                          ed.id === selectedEdge.id ? { ...ed, dashed: !ed.dashed } : ed
                        ),
                      })
                    }
                    className={`flex-1 rounded border py-1.5 font-mono text-[10px] ${
                      selectedEdge.dashed
                        ? 'border-sky-400 bg-sky-400/20 text-white'
                        : 'border-white/10 bg-[#121620] text-slate-400'
                    }`}
                  >
                    Dashed: {selectedEdge.dashed ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      commitGraph({
                        ...graph,
                        edges: graph.edges.map((ed) =>
                          ed.id === selectedEdge.id
                            ? { ...ed, bidirectional: !ed.bidirectional }
                            : ed
                        ),
                      })
                    }
                    className={`flex-1 rounded border py-1.5 font-mono text-[10px] ${
                      selectedEdge.bidirectional
                        ? 'border-sky-400 bg-sky-400/20 text-white'
                        : 'border-white/10 bg-[#121620] text-slate-400'
                    }`}
                  >
                    Bi-Dir: {selectedEdge.bidirectional ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Upgrade Modal */}
      <UpgradeModal
        open={upgradeModal.open}
        featureName={upgradeModal.feature}
        onClose={() => setUpgradeModal({ open: false })}
        onUnlocked={(lic) => {
          setLicense(lic);
          flash(`XYZ Architect Pro unlocked for ${lic.email}`);
        }}
      />

      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-emerald-400/30 bg-[#0D1F1C] px-4 py-2 text-xs font-medium text-emerald-200 shadow-2xl"
        >
          <Check className="h-3.5 w-3.5 text-emerald-400" />
          {toast}
        </div>
      )}
    </div>
  );
};
