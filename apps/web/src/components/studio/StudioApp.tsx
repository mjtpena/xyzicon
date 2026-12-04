import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Check,
  Code2,
  Download,
  FileCode2,
  FilePlus2,
  Film,
  FolderOpen,
  FolderPlus,
  History,
  Keyboard,
  KeyRound,
  Layers,
  LayoutGrid,
  Lock,
  Moon,
  MoreHorizontal,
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
  X,
} from 'lucide-react';
import { BLUEPRINTS, getBlueprintBySlug } from '../../data/blueprints';
import { resolveIconSlug, searchIcons, type IconEntry } from '../../lib/catalog';
import { importIacToDiagram, type IacFormat } from '../../lib/dsl/iac-importer';
import { serializeMermaid } from '../../lib/dsl/mermaid-export';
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
import { unprojectIso } from '../../lib/isometric/math';
import { computeElkLayout } from '../../lib/layout/elk';
import {
  getVerifiedStoredLicense,
  saveStoredLicense,
  subscribeLicenseChanges,
  verifyProLicenseKey,
  type VerifiedLicense,
} from '../../lib/license/crypto';
import {
  addEdge,
  findFreePosition,
  gridFallbackLayout,
  hasEdgeBetween,
  mergeDslEdit,
  moveNodeToGroup,
  pasteNode,
  refitGroups,
  removeGroup,
  removeNode,
  uniqueId,
} from '../../lib/studio/graph-ops';
import { createHistory, historyReducer } from '../../lib/studio/history';
import {
  pushRecent,
  readAutosave,
  readRecent,
  sameDiagram,
  writeAutosave,
  type StorageLike,
  type StoredDiagram,
} from '../../lib/studio/recent';
import {
  DEFAULT_DIAGRAM,
  NODE_HEIGHT,
  NODE_WIDTH,
  PULSE_HEX,
  type DiagramGraph,
  type DiagramNode,
  type PulseColor,
} from '../../lib/studio/types';
import {
  buildShareUrl,
  decodeDiagramFromHash,
  encodeDiagramToHash,
  hasComputedPositions,
  sanitizeDiagramGraph,
} from '../../lib/url-state/codec';
import { useFocusTrap } from '../common/useFocusTrap';
import { LicenseActivatorCard } from '../monetization/LicenseActivatorCard';
import { UpgradeModal } from '../monetization/UpgradeModal';
import { DiagramCanvas, type DiagramCanvasHandle } from './DiagramCanvas';
import {
  defaultExportSettings,
  ExportDialog,
  exportNeedsPro,
  type MediaExportFormat,
  type MediaExportSettings,
} from './ExportDialog';

type LeftTab = 'icons' | 'dsl' | 'iac' | 'blueprints';
type Selection = { kind: 'node' | 'edge' | 'group'; id: string } | null;
type ToastState = { msg: string; kind: 'success' | 'error' } | null;

const AUTOSAVE_DELAY_MS = 600;
const TEXT_COMMIT_DELAY_MS = 600;
const MAX_OPEN_FILE_BYTES = 5 * 1024 * 1024;

/** localStorage, or null where it is blocked (some private modes and sandboxed iframes). */
function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Keeps a diagram that is about to be replaced in "Recent diagrams" (the untouched sample is skipped). */
function rememberDiagram(graph: DiagramGraph): void {
  if (sameDiagram(graph, DEFAULT_DIAGRAM)) return;
  const store = browserStorage();
  if (store) pushRecent(store, { savedAt: Date.now(), graph });
}

function timeAgo(ts: number): string {
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(ts).toLocaleDateString();
}

const IAC_FORMATS: Array<[IacFormat | 'auto', string]> = [
  ['auto', 'Auto-detect'],
  ['terraform', 'Terraform'],
  ['bicep', 'Bicep'],
  ['docker-compose', 'Docker Compose'],
  ['mermaid', 'Mermaid'],
];

/** File extensions the Studio can open, mapped to how they're read. */
function fileKind(name: string): 'diagram' | 'dsl' | IacFormat | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.json')) return 'diagram';
  if (lower.endsWith('.xyz') || lower.endsWith('.xyz.txt')) return 'dsl';
  if (lower.endsWith('.tf')) return 'terraform';
  if (lower.endsWith('.bicep')) return 'bicep';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'docker-compose';
  if (lower.endsWith('.mmd') || lower.endsWith('.mermaid')) return 'mermaid';
  return null;
}

const OPEN_FILE_ACCEPT = '.json,.xyz.json,.xyz,.tf,.bicep,.yml,.yaml,.mmd,.mermaid,application/json';
const GROUP_SWATCHES = ['#38BDF8', '#34D399', '#F59E0B', '#FB7185', '#A78BFA', '#94A3B8'];
const SPEED_MIN = 0.25;
const SPEED_MAX = 3;

const LEFT_TABS = [
  ['icons', 'Icons', LayoutGrid],
  ['dsl', 'DSL', Code2],
  ['iac', 'IaC', FileCode2],
  ['blueprints', 'Vault', Layers],
] as const;

const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl/⌘ + Z', 'Undo'],
  ['Ctrl/⌘ + Shift + Z  ·  Ctrl + Y', 'Redo'],
  ['Ctrl/⌘ + C / V', 'Copy / paste selected node'],
  ['Ctrl/⌘ + D', 'Duplicate selected node'],
  ['Ctrl/⌘ + O', 'Open .xyz.json'],
  ['Delete / Backspace', 'Delete selection'],
  ['Arrow keys (+ Shift)', 'Nudge selected node (8px / 32px)'],
  ['+  /  −', 'Zoom in / out'],
  ['0', 'Fit diagram to view'],
  ['Tab, then Enter', 'Focus and select nodes and flows'],
  ['Esc', 'Clear selection / close dialogs'],
  ['?', 'Show this help'],
];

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

const isNarrowViewport = () =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(max-width: 767px)').matches;

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');

/** Small accessible modal shell used by the help overlay and licence manager. */
const StudioDialog: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}> = ({ open, title, onClose, children, wide }) => {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, open);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);
  if (!open) return null;
  const titleId = `studio-dialog-${title.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`relative max-h-[90vh] w-full overflow-y-auto rounded-t-2xl border border-white/12 bg-[#10141E] p-5 shadow-2xl sm:rounded-2xl ${
          wide ? 'sm:max-w-2xl' : 'sm:max-w-md'
        }`}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-base font-semibold text-white">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

const fieldClass =
  'w-full rounded-lg border border-white/10 bg-[#121620] px-2.5 py-1.5 text-xs text-white focus:border-sky-400 focus:outline-none';
const labelClass = 'mb-1 block font-mono text-[10px] text-slate-400';

export const StudioApp: React.FC = () => {
  const [doc, dispatch] = useReducer(historyReducer, DEFAULT_DIAGRAM, createHistory);
  const graph = doc.graph;
  const graphRef = useRef(graph);
  graphRef.current = graph;

  const [dslText, setDslText] = useState(() => serializeXyzDsl(DEFAULT_DIAGRAM));
  const [dslErrors, setDslErrors] = useState<string[]>([]);
  const [dslWarnings, setDslWarnings] = useState<string[]>([]);
  const [iacText, setIacText] = useState(SAMPLE_TERRAFORM);
  const [leftTab, setLeftTab] = useState<LeftTab>('icons');
  const [iconQuery, setIconQuery] = useState('');
  const [selection, setSelection] = useState<Selection>(null);
  const [license, setLicense] = useState<VerifiedLicense | null>(null);
  const [upgradeModal, setUpgradeModal] = useState<{ open: boolean; feature?: string }>({ open: false });
  const [licenseManagerOpen, setLicenseManagerOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [recentList, setRecentList] = useState<StoredDiagram[] | null>(null);
  const lastAutosaveAtRef = useRef(0);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ label: string; pct: number } | null>(null);
  const [exportDialog, setExportDialog] = useState<MediaExportSettings | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const [iacFormat, setIacFormat] = useState<IacFormat | 'auto'>('auto');
  const [toast, setToast] = useState<ToastState>(null);
  const [dockOpen, setDockOpen] = useState(() => !isNarrowViewport());
  const [fitSignal, setFitSignal] = useState(0);
  const [dropActive, setDropActive] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [iconPickerQuery, setIconPickerQuery] = useState('');

  const canvasRef = useRef<DiagramCanvasHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const dslLayoutSeqRef = useRef(0);
  const dslSourceRef = useRef<DiagramGraph | null>(null);
  const hydratedRef = useRef(false);
  const hydratedGraphRef = useRef<DiagramGraph | null>(null);
  const clipboardRef = useRef<{ node: DiagramNode; pastes: number } | null>(null);
  const tabRefs = useRef<Record<LeftTab, HTMLButtonElement | null>>({
    icons: null,
    dsl: null,
    iac: null,
    blueprints: null,
  });

  const selectedNodeId = selection?.kind === 'node' ? selection.id : null;
  const selectedEdgeId = selection?.kind === 'edge' ? selection.id : null;
  const selectedGroupId = selection?.kind === 'group' ? selection.id : null;

  const flash = useCallback((msg: string, kind: 'success' | 'error' = 'success') => {
    setToast({ msg, kind });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(
      () => setToast((cur) => (cur?.msg === msg ? null : cur)),
      kind === 'error' ? 5000 : 2800
    );
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
    };
  }, []);

  // ---------------------------------------------------------------------------
  // History: every graph mutation goes through commit (one undo step) or live
  // (coalesced continuous edit, recorded once when flushed).
  // ---------------------------------------------------------------------------
  const clearFlushTimer = () => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  };

  const commitGraph = useCallback(
    (next: DiagramGraph | ((prev: DiagramGraph) => DiagramGraph)) => {
      clearFlushTimer();
      dispatch({ type: 'commit', next });
    },
    []
  );

  const liveGraph = useCallback(
    (key: string, next: DiagramGraph | ((prev: DiagramGraph) => DiagramGraph), flushAfterMs?: number) => {
      dispatch({ type: 'live', key, next });
      if (flushAfterMs !== undefined) {
        clearFlushTimer();
        flushTimerRef.current = window.setTimeout(() => {
          flushTimerRef.current = null;
          dispatch({ type: 'flush' });
        }, flushAfterMs);
      }
    },
    []
  );

  const flushGraph = useCallback(() => {
    clearFlushTimer();
    dispatch({ type: 'flush' });
  }, []);

  const handleUndo = useCallback(() => {
    clearFlushTimer();
    dispatch({ type: 'undo' });
  }, []);

  const handleRedo = useCallback(() => {
    clearFlushTimer();
    dispatch({ type: 'redo' });
  }, []);

  const canUndo = doc.past.length > 0 || (doc.pendingBase !== null && doc.pendingBase !== doc.graph);
  const canRedo = doc.future.length > 0;

  // Keep the DSL editor in sync with the graph, except for changes that came from the DSL itself.
  const dslVisible = dockOpen && leftTab === 'dsl';
  useEffect(() => {
    if (!dslVisible || graph === dslSourceRef.current) return;
    setDslText(serializeXyzDsl(graph));
    setDslErrors([]);
  }, [graph, dslVisible]);

  // ---------------------------------------------------------------------------
  // Loading diagrams (initial hydration, blueprints, IaC import, open file)
  // ---------------------------------------------------------------------------
  const layoutSafely = useCallback(
    async (input: DiagramGraph): Promise<DiagramGraph> => {
      if (input.nodes.length === 0) return input;
      try {
        return await computeElkLayout(input);
      } catch (err) {
        console.error('ELK layout failed', err);
        flash(`Auto-layout failed (${errorMessage(err)}) — placed nodes on a simple grid`, 'error');
        return gridFallbackLayout(input);
      }
    },
    [flash]
  );

  const loadGraph = useCallback(
    async (input: DiagramGraph, opts: { record: boolean; forceLayout?: boolean }) => {
      const nodeIds = new Set(input.nodes.map((n) => n.id));
      const clean: DiagramGraph = {
        ...input,
        edges: input.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target)),
      };
      const laid = opts.forceLayout || !hasComputedPositions(clean) ? await layoutSafely(clean) : clean;
      if (opts.record) {
        // Replacing the canvas (blueprint, import, open file, recent): keep the old one restorable.
        rememberDiagram(graphRef.current);
        commitGraph(laid);
      }
      else dispatch({ type: 'reset', graph: laid });
      setSelection(null);
      setFitSignal((n) => n + 1);
      return laid;
    },
    [commitGraph, layoutSafely]
  );

  const applyAutoLayout = useCallback(
    async (inputGraph: DiagramGraph) => {
      const laid = await layoutSafely(inputGraph);
      commitGraph(laid);
      setFitSignal((n) => n + 1);
      return laid;
    },
    [commitGraph, layoutSafely]
  );

  // Hydrate license (with Ed25519 re-verification) + URL hash (#activate=... / #d=...) or query
  // params, falling back to the localStorage autosave and finally the default diagram.
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeLicenseChanges((nextLic) => {
      if (active) setLicense(nextLic);
    });

    const finish = (g: DiagramGraph) => {
      hydratedGraphRef.current = g;
      hydratedRef.current = true;
    };
    // Opening a share link, blueprint or ?add= shows that diagram, but whatever was autosaved before
    // is kept in "Recent diagrams" (and the autosave itself is untouched until the first edit).
    const stashAutosave = () => {
      const store = browserStorage();
      const prev = store ? readAutosave(store) : null;
      if (store && prev) pushRecent(store, prev);
    };

    (async () => {
      let verifiedLicense = await getVerifiedStoredLicense();
      if (active) setLicense(verifiedLicense);

      const params = new URLSearchParams(window.location.search);
      const hashClean = window.location.hash.replace(/^#/, '');
      const hashActivateMatch = hashClean.match(/(?:^|&)activate=([^&]+)/);
      const activateKey = hashActivateMatch ? decodeURIComponent(hashActivateMatch[1]) : params.get('activate');

      if (activateKey) {
        const res = await verifyProLicenseKey(activateKey, undefined, { freshRevocations: true });
        if (res.valid && res.license) {
          saveStoredLicense(res.license);
          verifiedLicense = res.license;
          if (active) setLicense(res.license);
          flash(`XYZ Architect Pro activated for ${res.license.email}`);
        } else {
          flash(res.error || 'Invalid or unverified license key', 'error');
        }
        // Always strip activation key from both query string and hash
        params.delete('activate');
        const cleanSearch = params.toString() ? `?${params.toString()}` : '';
        const cleanHash = hashActivateMatch ? '' : window.location.hash;
        window.history.replaceState(null, '', `${window.location.pathname}${cleanSearch}${cleanHash}`);
      }
      if (!active) return;

      const hashGraph = decodeDiagramFromHash(window.location.hash);
      if (hashGraph) {
        stashAutosave();
        finish(await loadGraph(hashGraph, { record: false }));
        flash('Loaded diagram from shareable URL payload');
        return;
      }

      const bpSlug = params.get('blueprint');
      const bp = bpSlug ? getBlueprintBySlug(bpSlug) : undefined;
      if (bp) {
        if (bp.tier === 'pro' && !verifiedLicense) {
          if (active) setUpgradeModal({ open: true, feature: bp.title });
        } else {
          stashAutosave();
          finish(await loadGraph(bp.graph, { record: false, forceLayout: true }));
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
        stashAutosave();
        finish(await loadGraph(starter, { record: false, forceLayout: true }));
        return;
      }

      const store = browserStorage();
      const saved = store ? readAutosave(store) : null;
      if (saved) {
        lastAutosaveAtRef.current = saved.savedAt;
        finish(await loadGraph(saved.graph, { record: false }));
        flash('Restored your autosaved diagram');
        return;
      }

      finish(await loadGraph(DEFAULT_DIAGRAM, { record: false, forceLayout: true }));
    })();

    return () => {
      active = false;
      unsubscribe();
    };
  }, [flash, loadGraph]);

  // Autosave (debounced) once hydrated. On the first real edit, drop one-shot load params
  // (#d=, ?blueprint=, ?add=) from the URL so a refresh restores the autosave, not the original.
  useEffect(() => {
    // Nothing to save until the person edits what was loaded: just opening a share link or a
    // blueprint must never overwrite their autosaved work.
    if (!hydratedRef.current || graph === hydratedGraphRef.current) return;
    const timer = window.setTimeout(() => {
      const store = browserStorage();
      if (store) lastAutosaveAtRef.current = writeAutosave(store, graph, lastAutosaveAtRef.current);
    }, AUTOSAVE_DELAY_MS);

    if (graph !== hydratedGraphRef.current) {
      const url = new URL(window.location.href);
      const hadParams = url.searchParams.has('blueprint') || url.searchParams.has('add') || /(^#|&)d=/.test(url.hash);
      if (hadParams) {
        url.searchParams.delete('blueprint');
        url.searchParams.delete('add');
        if (/(^#|&)d=/.test(url.hash)) url.hash = '';
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }
    }
    return () => window.clearTimeout(timer);
  }, [graph]);

  useEffect(() => {
    const saveNow = () => {
      if (!hydratedRef.current || graphRef.current === hydratedGraphRef.current) return;
      const store = browserStorage();
      if (store) lastAutosaveAtRef.current = writeAutosave(store, graphRef.current, lastAutosaveAtRef.current);
    };
    window.addEventListener('pagehide', saveNow);
    return () => window.removeEventListener('pagehide', saveNow);
  }, []);

  // ---------------------------------------------------------------------------
  // Derived selection
  // ---------------------------------------------------------------------------
  const iconResults = useMemo(() => searchIcons(iconQuery, { limit: 48 }), [iconQuery]);
  const iconPickerResults = useMemo(
    () => (iconPickerOpen ? searchIcons(iconPickerQuery, { limit: 24 }) : []),
    [iconPickerOpen, iconPickerQuery]
  );
  const selectedNode = useMemo(
    () => (selectedNodeId ? graph.nodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [graph.nodes, selectedNodeId]
  );
  const selectedEdge = useMemo(
    () => (selectedEdgeId ? graph.edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [graph.edges, selectedEdgeId]
  );
  const selectedGroup = useMemo(
    () => (selectedGroupId ? graph.groups.find((g) => g.id === selectedGroupId) ?? null : null),
    [graph.groups, selectedGroupId]
  );

  useEffect(() => {
    setIconPickerOpen(false);
    setIconPickerQuery('');
  }, [selectedNodeId]);

  const selectNode = useCallback((id: string | null) => {
    setSelection((cur) => (id ? { kind: 'node', id } : cur?.kind === 'node' ? null : cur));
  }, []);
  const selectEdge = useCallback((id: string | null) => {
    setSelection((cur) => (id ? { kind: 'edge', id } : cur?.kind === 'edge' ? null : cur));
  }, []);
  const selectGroup = useCallback((id: string | null) => {
    setSelection((cur) => (id ? { kind: 'group', id } : cur?.kind === 'group' ? null : cur));
  }, []);

  // ---------------------------------------------------------------------------
  // Graph edits
  // ---------------------------------------------------------------------------
  const updateNode = (id: string, patch: Partial<DiagramNode>) => (g: DiagramGraph) => ({
    ...g,
    nodes: g.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
  });

  const deleteSelection = useCallback(() => {
    if (!selection) return;
    if (selection.kind === 'node') commitGraph((g) => removeNode(g, selection.id));
    else if (selection.kind === 'edge')
      commitGraph((g) => ({ ...g, edges: g.edges.filter((e) => e.id !== selection.id) }));
    else commitGraph((g) => removeGroup(g, selection.id));
    setSelection(null);
  }, [commitGraph, selection]);

  const connectNodes = useCallback(
    (source: string, target: string, selectNew: boolean) => {
      const g = graphRef.current;
      const { graph: next, id } = addEdge(g, source, target);
      if (!id) {
        flash('Those nodes are already connected', 'error');
        return;
      }
      commitGraph(next);
      const a = g.nodes.find((n) => n.id === source)?.label ?? source;
      const b = g.nodes.find((n) => n.id === target)?.label ?? target;
      if (selectNew) setSelection({ kind: 'edge', id });
      flash(`Connected ${a} → ${b}`);
    },
    [commitGraph, flash]
  );

  const pasteFromClipboard = useCallback(
    (node: DiagramNode, offsetSteps: number) => {
      const { graph: next, id } = pasteNode(graphRef.current, node, 32 * offsetSteps);
      commitGraph(next);
      setSelection({ kind: 'node', id });
      return id;
    },
    [commitGraph]
  );

  const nudgeSelected = useCallback(
    (dxScreen: number, dyScreen: number) => {
      if (!selectedNodeId) return;
      const iso = graphRef.current.view === 'isometric';
      const d = iso ? unprojectIso(dxScreen, dyScreen) : { x: dxScreen, y: dyScreen };
      liveGraph(
        `nudge:${selectedNodeId}`,
        (g) =>
          refitGroups({
            ...g,
            nodes: g.nodes.map((n) =>
              n.id === selectedNodeId
                ? { ...n, x: Math.round((n.x ?? 80) + d.x), y: Math.round((n.y ?? 80) + d.y) }
                : n
            ),
          }),
        TEXT_COMMIT_DELAY_MS
      );
    },
    [liveGraph, selectedNodeId]
  );

  const openFilePicker = useCallback(() => {
    setMoreMenuOpen(false);
    fileInputRef.current?.click();
  }, []);

  const openFile = useCallback(
    async (file: File) => {
      if (file.size > MAX_OPEN_FILE_BYTES) {
        flash(`${file.name} is too large to be a diagram (max 5 MB)`, 'error');
        return;
      }
      const kind = fileKind(file.name);
      if (kind === null) {
        flash(`${file.name}: unsupported file type. Open .xyz.json, .xyz, .tf, .bicep, .yml or .mmd`, 'error');
        return;
      }
      if (kind === 'dsl') {
        const { graph: parsedDsl, errors } = parseXyzDsl(await file.text());
        if (errors.length > 0 || parsedDsl.nodes.length === 0) {
          flash(`${file.name}: ${errors[0] ?? 'no nodes found in DSL'}`, 'error');
          return;
        }
        await loadGraph(parsedDsl, { record: true, forceLayout: true });
        flash(`Opened ${file.name}`);
        return;
      }
      if (kind !== 'diagram') {
        const text = await file.text();
        try {
          const { graph: imported } = importIacToDiagram(text, kind);
          if (imported.nodes.length === 0) {
            flash(`${file.name}: no resources detected`, 'error');
            return;
          }
          await loadGraph(imported, { record: true, forceLayout: true });
          setIacText(text);
          flash(`Imported ${imported.nodes.length} resources from ${file.name}`);
        } catch (err) {
          flash(`Import failed: ${errorMessage(err)}`, 'error');
        }
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        flash(`${file.name} isn't valid JSON — expected an .xyz.json diagram`, 'error');
        return;
      }
      const safe = sanitizeDiagramGraph(parsed);
      if (!safe) {
        flash(`${file.name} isn't an XYZ diagram (.xyz.json)`, 'error');
        return;
      }
      await loadGraph(safe, { record: true });
      flash(`Opened ${file.name}`);
    },
    [flash, loadGraph]
  );

  const handleNew = useCallback(() => {
    setMoreMenuOpen(false);
    rememberDiagram(graphRef.current);
    commitGraph((g) => ({
      title: 'Untitled Architecture',
      theme: g.theme,
      view: g.view,
      direction: g.direction,
      animate: g.animate,
      groups: [],
      nodes: [],
      edges: [],
    }));
    setSelection(null);
    setFitSignal((n) => n + 1);
    flash('Started a new diagram — Ctrl+Z brings the previous one back');
  }, [commitGraph, flash]);

  // Close dropdowns on click-outside
  useEffect(() => {
    if (!exportMenuOpen && !moreMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (exportMenuOpen && exportMenuRef.current && !exportMenuRef.current.contains(t)) setExportMenuOpen(false);
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(t)) setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [exportMenuOpen, moreMenuOpen]);

  const modalOpen = upgradeModal.open || licenseManagerOpen || helpOpen || !!exportDialog;

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (modalOpen) return; // dialogs handle their own keys (Escape, focus trap)
      const target = e.target as HTMLElement | null;
      const isEditing =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (e.key === 'Escape') {
        if (exportMenuOpen || moreMenuOpen) {
          setExportMenuOpen(false);
          setMoreMenuOpen(false);
          return;
        }
        if (isEditing) {
          target?.blur();
          return;
        }
        setSelection(null);
        return;
      }
      if (isEditing || e.altKey) return;

      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && key === 'o') {
        e.preventDefault();
        openFilePicker();
        return;
      }
      if (mod && key === 'c') {
        if (selectedNode && !window.getSelection()?.toString()) {
          clipboardRef.current = { node: selectedNode, pastes: 0 };
          flash(`Copied ${selectedNode.label}`);
        }
        return;
      }
      if (mod && key === 'v') {
        const clip = clipboardRef.current;
        if (!clip) return;
        e.preventDefault();
        clip.pastes += 1;
        pasteFromClipboard(clip.node, clip.pastes);
        return;
      }
      if (mod && key === 'd') {
        if (!selectedNode) return;
        e.preventDefault();
        pasteFromClipboard(selectedNode, 1);
        flash(`Duplicated ${selectedNode.label}`);
        return;
      }
      if (mod) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selection) {
          e.preventDefault();
          deleteSelection();
        }
        return;
      }
      if (e.key.startsWith('Arrow')) {
        if (!selectedNodeId || target?.closest('[role="tablist"],[role="menu"]')) return;
        e.preventDefault();
        const step = e.shiftKey ? 32 : 8;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        nudgeSelected(dx, dy);
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        canvasRef.current?.zoomIn();
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        canvasRef.current?.zoomOut();
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        canvasRef.current?.fit();
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setHelpOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    deleteSelection,
    exportMenuOpen,
    flash,
    handleRedo,
    handleUndo,
    modalOpen,
    moreMenuOpen,
    nudgeSelected,
    openFilePicker,
    pasteFromClipboard,
    selectedNode,
    selectedNodeId,
    selection,
  ]);

  const handleDslChange = (next: string) => {
    setDslText(next);
    const { graph: parsed, errors, warnings } = parseXyzDsl(next);
    setDslErrors(errors);
    setDslWarnings(warnings);
    // While the text has a syntax error, keep the diagram as it was: applying a partial parse would
    // drop the broken line's node (and swap it for a placeholder if an edge still points at it).
    if (parsed.nodes.length === 0 || errors.length > 0) return;
    const { graph: merged, needsLayout } = mergeDslEdit(graphRef.current, parsed);
    const seq = ++dslLayoutSeqRef.current;
    if (needsLayout) {
      computeElkLayout(merged)
        .then((laid) => {
          if (dslLayoutSeqRef.current !== seq) return;
          dslSourceRef.current = laid;
          liveGraph('dsl', laid, TEXT_COMMIT_DELAY_MS);
        })
        .catch(() => {
          // Ignore transient layout errors while typing; keep the merged positions instead
          if (dslLayoutSeqRef.current !== seq) return;
          dslSourceRef.current = merged;
          liveGraph('dsl', merged, TEXT_COMMIT_DELAY_MS);
        });
    } else {
      dslSourceRef.current = merged;
      liveGraph('dsl', merged, TEXT_COMMIT_DELAY_MS);
    }
  };

  const insertionGroupId =
    selectedGroup?.id ?? (selectedNode?.groupId && graph.groups.some((g) => g.id === selectedNode.groupId)
      ? selectedNode.groupId
      : undefined);
  const insertionGroupLabel = insertionGroupId
    ? graph.groups.find((g) => g.id === insertionGroupId)?.label
    : undefined;

  const handleAddIconNode = (icon: IconEntry) => {
    const g = graphRef.current;
    const id = uniqueId(icon.slug, g.nodes.map((n) => n.id));
    // Land next to the selected node (where the person is looking) when it shares the target group.
    const anchor =
      selectedNode && (selectedNode.groupId ?? undefined) === insertionGroupId && typeof selectedNode.x === 'number'
        ? { x: selectedNode.x, y: selectedNode.y ?? 0 }
        : undefined;
    const pos = findFreePosition(g, insertionGroupId, anchor);
    const next = refitGroups({
      ...g,
      nodes: [
        ...g.nodes,
        {
          id,
          icon: icon.id,
          label: icon.name,
          subtitle: icon.category,
          groupId: insertionGroupId,
          x: pos.x,
          y: pos.y,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
        },
      ],
    });
    commitGraph(next);
    if (!insertionGroupId) setSelection({ kind: 'node', id });
    flash(insertionGroupLabel ? `Added ${icon.name} to ${insertionGroupLabel}` : `Added ${icon.name}`);
    if (isNarrowViewport()) setDockOpen(false);
    // Wait for the render (and the inspector opening, which narrows the canvas) before panning.
    requestAnimationFrame(() => requestAnimationFrame(() => canvasRef.current?.revealNode(id)));
  };

  const handleAddGroup = () => {
    const g = graphRef.current;
    const id = uniqueId(`zone_${g.groups.length + 1}`, g.groups.map((gr) => gr.id));
    const pos = findFreePosition(g);
    commitGraph({
      ...g,
      groups: [
        ...g.groups,
        {
          id,
          label: `Trust Zone ${g.groups.length + 1}`,
          subtitle: '10.1.0.0/16',
          color: '#34D399',
          x: pos.x,
          y: pos.y,
          width: 320,
          height: 220,
        },
      ],
    });
    setSelection({ kind: 'group', id });
    flash('Added boundary group — new icons will be placed inside it while it is selected');
  };

  const handleImportIac = async () => {
    try {
      const { format, graph: imported } = importIacToDiagram(iacText, iacFormat === 'auto' ? undefined : iacFormat);
      if (imported.nodes.length === 0) {
        flash('No resources detected — paste Terraform, Bicep, Docker Compose, or Mermaid', 'error');
        return;
      }
      await loadGraph(imported, { record: true, forceLayout: true });
      flash(`Imported ${imported.nodes.length} resources from ${format.toUpperCase()} + ran ELK auto-layout`);
    } catch (err) {
      flash(`Import failed: ${errorMessage(err)}`, 'error');
    }
  };

  const handleShareUrl = async () => {
    setMoreMenuOpen(false);
    const hash = encodeDiagramToHash(graph);
    window.history.replaceState(null, '', hash);
    hydratedGraphRef.current = graph; // the URL now matches the current diagram
    const full = buildShareUrl(graph, `${window.location.origin}/studio`);
    try {
      await navigator.clipboard.writeText(full);
      flash('Copied zero-backend shareable URL (#d=...) to clipboard');
    } catch {
      flash('Updated URL bar with shareable #d= diagram link');
    }
  };

  const toggleDirectionLayout = () => {
    setMoreMenuOpen(false);
    const nextDir = graph.direction === 'LR' ? 'TB' : 'LR';
    void applyAutoLayout({ ...graph, direction: nextDir });
    flash(`Auto-Layout (ELK ${nextDir})`);
  };

  const requirePro = (featureName: string, action: () => Promise<void>) => {
    setExportMenuOpen(false);
    if (!license) {
      setUpgradeModal({ open: true, feature: featureName });
      return;
    }
    action().catch((err) => {
      flash(`Export error: ${err instanceof Error ? err.message : 'Unknown error'}`, 'error');
      setExportProgress(null);
    });
  };

  const openExportDialog = (format: MediaExportFormat) => {
    setExportMenuOpen(false);
    setExportDialog(defaultExportSettings(format, graph, !!license));
  };

  const runMediaExport = async (settings: MediaExportSettings) => {
    setExportDialog(null);
    if (exportNeedsPro(settings) && !license) {
      setUpgradeModal({ open: true, feature: settings.format === 'png' ? 'High-resolution & 3D PNG' : `${settings.format.toUpperCase()} export` });
      return;
    }
    const g: DiagramGraph = { ...graph, view: settings.view };
    const base = `${slugName}-${settings.view === 'isometric' ? '3d' : '2d'}`;
    const controller = new AbortController();
    try {
      if (settings.format === 'png') {
        const blob = await exportDiagramPng(g, {
          scale: settings.scale,
          background: settings.background,
          watermark: !license,
          includeTitle: settings.includeTitle,
        });
        triggerDownload(blob, `${base}${settings.scale === 3 ? '-4k' : ''}.png`);
        flash(`Exported ${settings.scale === 3 ? '4K ' : ''}PNG`);
      } else if (settings.format === 'svg') {
        const svg = await renderDiagramToSvg(g, {
          background: settings.background,
          watermark: false,
          includeTitle: settings.includeTitle,
        });
        downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `${base}.svg`);
        flash('Exported vector SVG');
      } else if (settings.format === 'webm') {
        exportAbortRef.current = controller;
        const label = `Recording ${settings.fps}fps WebM (${settings.durationSec}s)…`;
        setExportProgress({ label, pct: 0 });
        const blob = await exportAnimatedWebm(
          g,
          { fps: settings.fps, durationSec: settings.durationSec, width: 1920, height: 1080, includeTitle: settings.includeTitle, signal: controller.signal },
          (pct) => setExportProgress({ label, pct })
        );
        triggerDownload(blob, `${base}-animated.webm`);
        flash(`Exported 1080p ${settings.fps}fps .webm video`);
      } else {
        exportAbortRef.current = controller;
        const label = 'Encoding looping .gif…';
        setExportProgress({ label, pct: 0 });
        const blob = await exportAnimatedGif(
          g,
          { fps: 15, durationSec: settings.durationSec, width: 960, height: 540, includeTitle: settings.includeTitle, signal: controller.signal },
          (pct) => setExportProgress({ label, pct })
        );
        triggerDownload(blob, `${base}-loop.gif`);
        flash('Exported looping .gif');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') flash('Export cancelled');
      else flash(`Export error: ${errorMessage(err)}`, 'error');
    } finally {
      exportAbortRef.current = null;
      setExportProgress(null);
    }
  };

  const exportText = (kind: 'dsl' | 'mermaid') => {
    setExportMenuOpen(false);
    const text = kind === 'dsl' ? serializeXyzDsl(graph) : serializeMermaid(graph);
    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${slugName}.${kind === 'dsl' ? 'xyz' : 'mmd'}`);
    flash(kind === 'dsl' ? 'Exported XYZ DSL (.xyz)' : 'Exported Mermaid flowchart (.mmd)');
  };

  const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % LEFT_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + LEFT_TABS.length) % LEFT_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = LEFT_TABS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const id = LEFT_TABS[nextIdx][0];
    setLeftTab(id);
    tabRefs.current[id]?.focus();
  };

  const slugName = graph.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 42) || 'xyz-architecture';
  const connectTargets = selectedNode
    ? graph.nodes.filter((n) => n.id !== selectedNode.id && !hasEdgeBetween(graph, selectedNode.id, n.id))
    : [];
  const showInspector = !!(selectedNode || selectedEdge || selectedGroup);
  const headerBtn =
    'rounded-lg border border-white/10 bg-[#121620] p-2 text-slate-300 hover:border-white/20 hover:text-white disabled:opacity-35';
  const menuItem =
    'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 hover:bg-white/8 disabled:opacity-40';

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#090B10] text-slate-100">
      <input
        ref={fileInputRef}
        type="file"
        accept={OPEN_FILE_ACCEPT}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void openFile(file);
        }}
      />

      {/* Top Studio Header Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/8 bg-[#0D1017] px-2 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-3">
          <button
            type="button"
            onClick={() => setDockOpen((v) => !v)}
            aria-label={dockOpen ? 'Hide left dock' : 'Show left dock'}
            aria-expanded={dockOpen}
            aria-controls="studio-left-dock"
            title="Toggle Left Dock"
            className="shrink-0 rounded-lg border border-white/10 bg-[#121620] p-1.5 text-slate-300 hover:border-white/20 hover:text-white"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <a href="/" className="flex shrink-0 items-center gap-2 font-mono text-sm font-bold tracking-tight text-white">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-400/15 text-sky-400 ring-1 ring-sky-400/30">
              XYZ
            </span>
            <span className="hidden xl:inline">Architecture Studio</span>
          </a>
          <span className="hidden text-white/15 sm:inline">/</span>
          <input
            type="text"
            value={graph.title}
            onChange={(e) => {
              const title = e.target.value;
              liveGraph('title', (g) => ({ ...g, title }), TEXT_COMMIT_DELAY_MS);
            }}
            className="w-full min-w-20 max-w-64 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm font-medium text-slate-200 hover:border-white/10 focus:border-sky-400 focus:bg-[#121620] focus:outline-none"
            aria-label="Diagram title"
          />
          <div className="hidden items-center gap-1 md:flex">
            <button type="button" onClick={handleNew} aria-label="New diagram" title="New diagram" className={headerBtn}>
              <FilePlus2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={openFilePicker}
              aria-label="Open .xyz.json file"
              title="Open .xyz.json (Ctrl+O) — or drop a file on the canvas"
              className={headerBtn}
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Center Spatial Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* 2D <-> 3D Isometric Toggle */}
          <div
            role="group"
            aria-label="View mode"
            className="flex rounded-lg border border-white/10 bg-[#121620] p-0.5 font-mono text-xs"
          >
            <button
              type="button"
              aria-pressed={graph.view === '2d'}
              onClick={() => commitGraph((g) => ({ ...g, view: '2d' }))}
              className={`rounded-md px-2 py-1 transition sm:px-2.5 ${
                graph.view === '2d' ? 'bg-sky-400/20 text-sky-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              2D<span className="hidden sm:inline"> Flat</span>
            </button>
            <button
              type="button"
              aria-pressed={graph.view === 'isometric'}
              onClick={() => commitGraph((g) => ({ ...g, view: 'isometric' }))}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition sm:px-2.5 ${
                graph.view === 'isometric' ? 'bg-sky-400 font-semibold text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Box className="hidden h-3.5 w-3.5 sm:block" /> 3D<span className="hidden sm:inline"> XYZ</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              commitGraph((g) => ({
                ...g,
                theme: g.theme === 'executive-dark' ? 'executive-light' : 'executive-dark',
              }))
            }
            aria-label="Toggle Dark or Executive Light Slide Theme"
            title="Toggle Dark / Executive Light Slide Theme"
            className={`hidden md:inline-flex ${headerBtn}`}
          >
            {graph.theme === 'executive-dark' ? (
              <Moon className="h-4 w-4 text-sky-400" />
            ) : (
              <Sun className="h-4 w-4 text-amber-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => commitGraph((g) => ({ ...g, animate: !g.animate }))}
            aria-pressed={graph.animate}
            aria-label="Animated data pulses"
            title="Toggle Animated Data Pulses"
            className={`hidden items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium md:inline-flex xl:px-2.5 ${
              graph.animate
                ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300'
                : 'border-white/10 bg-[#121620] text-slate-400'
            }`}
          >
            {graph.animate ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span className="hidden xl:inline">Pulses</span>
          </button>

          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className={`hidden md:inline-flex ${headerBtn}`}
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            className={`hidden md:inline-flex ${headerBtn}`}
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleDirectionLayout}
            title="Run Deterministic ELK Auto-Layout (toggles LR / TB)"
            className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-[#121620] p-2 text-xs font-medium text-slate-200 hover:border-sky-400/40 hover:text-sky-300 md:inline-flex xl:px-2.5 xl:py-1.5"
          >
            <Wand2 className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden xl:inline">Auto-Layout ({graph.direction})</span>
            <span className="sr-only xl:hidden">Auto-Layout</span>
          </button>
        </div>

        {/* Right Actions: Share, Pro Badge, More, Export */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleShareUrl}
            aria-label="Copy share link"
            className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-[#121620] p-2 text-xs font-medium text-slate-200 hover:border-white/20 md:inline-flex xl:px-3 xl:py-1.5"
          >
            <Share2 className="h-3.5 w-3.5" /> <span className="hidden xl:inline">Share</span>
          </button>

          {license ? (
            <button
              type="button"
              onClick={() => setLicenseManagerOpen(true)}
              title="Manage license"
              aria-label="XYZ Architect Pro active — manage license"
              className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-1 font-mono text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20 sm:px-2.5"
            >
              <Sparkles className="h-3 w-3" /> PRO<span className="hidden xl:inline"> ACTIVE</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setUpgradeModal({ open: true })}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/10 px-2 py-1.5 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-500/20 sm:px-2.5"
            >
              <Sparkles className="h-3.5 w-3.5" /> Pro<span className="hidden xl:inline"> $49</span>
            </button>
          )}

          {/* Overflow menu: everything hidden on small screens, plus file / help / license entries */}
          <div ref={moreMenuRef} className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              aria-controls="studio-more-menu"
              aria-label="More actions"
              onClick={() => {
                setExportMenuOpen(false);
                setMoreMenuOpen((v) => !v);
              }}
              className={headerBtn}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
            {moreMenuOpen && (
              <div
                id="studio-more-menu"
                role="menu"
                aria-label="More actions"
                className="absolute right-0 top-11 z-40 w-60 rounded-xl border border-white/12 bg-[#121620] p-1.5 shadow-2xl"
              >
                <button type="button" role="menuitem" onClick={handleNew} className={menuItem}>
                  <FilePlus2 className="h-3.5 w-3.5 text-sky-400" /> New diagram
                </button>
                <button type="button" role="menuitem" onClick={openFilePicker} className={menuItem}>
                  <FolderOpen className="h-3.5 w-3.5 text-sky-400" /> Open .xyz.json…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    const store = browserStorage();
                    setRecentList(store ? readRecent(store) : []);
                  }}
                  className={menuItem}
                >
                  <History className="h-3.5 w-3.5 text-sky-400" /> Recent diagrams…
                </button>
                <div className="md:hidden">
                  <div className="my-1 border-t border-white/8" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canUndo}
                    onClick={handleUndo}
                    className={menuItem}
                  >
                    <Undo2 className="h-3.5 w-3.5" /> Undo
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canRedo}
                    onClick={handleRedo}
                    className={menuItem}
                  >
                    <Redo2 className="h-3.5 w-3.5" /> Redo
                  </button>
                  <button type="button" role="menuitem" onClick={toggleDirectionLayout} className={menuItem}>
                    <Wand2 className="h-3.5 w-3.5 text-sky-400" /> Auto-Layout ({graph.direction === 'LR' ? 'TB' : 'LR'})
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={graph.theme === 'executive-light'}
                    onClick={() =>
                      commitGraph((g) => ({
                        ...g,
                        theme: g.theme === 'executive-dark' ? 'executive-light' : 'executive-dark',
                      }))
                    }
                    className={menuItem}
                  >
                    <Sun className="h-3.5 w-3.5 text-amber-400" /> Light slide theme
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={graph.animate}
                    onClick={() => commitGraph((g) => ({ ...g, animate: !g.animate }))}
                    className={menuItem}
                  >
                    <Play className="h-3.5 w-3.5 text-emerald-400" /> Animated pulses
                  </button>
                  <button type="button" role="menuitem" onClick={handleShareUrl} className={menuItem}>
                    <Share2 className="h-3.5 w-3.5" /> Copy share link
                  </button>
                </div>
                <div className="my-1 border-t border-white/8" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setHelpOpen(true);
                  }}
                  className={menuItem}
                >
                  <Keyboard className="h-3.5 w-3.5" /> Keyboard shortcuts
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setLicenseManagerOpen(true);
                  }}
                  className={menuItem}
                >
                  <KeyRound className="h-3.5 w-3.5 text-amber-300" /> Manage license
                </button>
              </div>
            )}
          </div>

          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              aria-label="Export"
              onClick={() => {
                setMoreMenuOpen(false);
                setExportMenuOpen((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-2.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-300 sm:px-3.5"
            >
              <Download className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Export</span>
            </button>

            {/* Export Dropdown */}
            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-11 z-40 w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-white/12 bg-[#121620] p-2 shadow-2xl"
              >
                <div className="px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-500">
                  Images &amp; video
                </div>
                {(
                  [
                    ['png', 'PNG image…', license ? '4K · 3D' : 'FREE'],
                    ['svg', 'Vector SVG…', 'PRO'],
                    ['webm', 'Animated video (.webm)…', 'PRO'],
                    ['gif', 'Looping GIF…', 'PRO'],
                  ] as Array<[MediaExportFormat, string, string]>
                ).map(([format, label, tag]) => (
                  <button
                    key={format}
                    type="button"
                    role="menuitem"
                    onClick={() => openExportDialog(format)}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
                  >
                    <span className="flex items-center gap-2">
                      {format === 'webm' ? <Film className="h-3.5 w-3.5 text-sky-400" /> : null}
                      {label}
                    </span>
                    <span className={`font-mono text-[10px] ${tag === 'FREE' ? 'text-slate-400' : 'text-sky-300'}`}>
                      {license && tag === 'PRO' ? '' : tag}
                    </span>
                  </button>
                ))}

                <div className="my-1.5 border-t border-white/8" />
                <div className="flex items-center justify-between px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-sky-400">
                  <span>Editable formats</span>
                  {!license && <Lock className="h-3 w-3 text-amber-400" />}
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    requirePro('Native PowerPoint Deck (.pptx)', async () => {
                      const label = 'Building PowerPoint (.pptx)…';
                      setExportProgress({ label, pct: 0 });
                      await exportDiagramPptx(graph, {
                        fileName: slugName,
                        onProgress: (pct) => setExportProgress({ label, pct }),
                      });
                      setExportProgress(null);
                      flash('Exported PowerPoint (.pptx)');
                    })
                  }
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
                >
                  <span>PowerPoint deck (.pptx)</span>
                  <span className="font-mono text-[10px] text-sky-300">{license ? '2 slides' : 'PRO'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    requirePro('Draw.io XML (.drawio)', async () => {
                      const xml = await generateDrawioXml(graph);
                      downloadBlob(new Blob([xml], { type: 'application/xml' }), `${slugName}.drawio`);
                      flash('Exported draw.io (.drawio)');
                    })
                  }
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
                >
                  <span>draw.io (.drawio)</span>
                  <span className="font-mono text-[10px] text-sky-300">{license ? '' : 'PRO'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    requirePro('Excalidraw JSON (.excalidraw)', async () => {
                      const json = await generateExcalidrawJson(graph);
                      downloadBlob(new Blob([json], { type: 'application/json' }), `${slugName}.excalidraw`);
                      flash('Exported Excalidraw (.excalidraw)');
                    })
                  }
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-100 hover:bg-sky-500/15"
                >
                  <span>Excalidraw (.excalidraw)</span>
                  <span className="font-mono text-[10px] text-sky-300">{license ? '' : 'PRO'}</span>
                </button>

                <div className="my-1.5 border-t border-white/8" />
                <div className="px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-500">
                  Source (free)
                </div>
                <button
                  type="button"
                  role="menuitem"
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
                  <span>Diagram file (.xyz.json)</span>
                  <span className="font-mono text-[10px] text-slate-400">re-openable</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => exportText('dsl')}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 hover:bg-white/8"
                >
                  <span>XYZ DSL text (.xyz)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => exportText('mermaid')}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 hover:bg-white/8"
                >
                  <span>Mermaid flowchart (.mmd)</span>
                  <span className="font-mono text-[10px] text-slate-400">GitHub/Notion</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="relative flex min-h-0 flex-1">
        {/* Left Dock: Icons | DSL | IaC | Blueprints */}
        {dockOpen && (
          <aside
            id="studio-left-dock"
            aria-label="Studio dock"
            className="absolute inset-y-0 left-0 z-20 flex w-72 max-w-[85vw] shrink-0 flex-col border-r border-white/8 bg-[#0D1017] shadow-2xl md:static md:w-80 md:shadow-none"
          >
            <div
              role="tablist"
              aria-label="Studio workspace panels"
              className="grid grid-cols-4 border-b border-white/8 p-1 font-mono text-[11px]"
            >
              {LEFT_TABS.map(([id, label, Icon], idx) => (
                <button
                  key={id}
                  ref={(el) => {
                    tabRefs.current[id] = el;
                  }}
                  id={`studio-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={leftTab === id}
                  aria-controls={`studio-panel-${id}`}
                  tabIndex={leftTab === id ? 0 : -1}
                  onClick={() => setLeftTab(id)}
                  onKeyDown={(e) => onTabKeyDown(e, idx)}
                  className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 transition ${
                    leftTab === id ? 'bg-sky-400/15 text-sky-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            <div
              id={`studio-panel-${leftTab}`}
              role="tabpanel"
              aria-labelledby={`studio-tab-${leftTab}`}
              tabIndex={0}
              className="flex-1 overflow-y-auto p-3 focus:outline-none"
            >
              {leftTab === 'icons' && (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      type="search"
                      value={iconQuery}
                      onChange={(e) => setIconQuery(e.target.value)}
                      placeholder="Search 1,700+ icons…"
                      aria-label="Search icons to add"
                      className="w-full rounded-lg border border-white/10 bg-[#121620] py-2 pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddGroup}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-sky-400/35 bg-sky-500/5 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/10"
                  >
                    <FolderPlus className="h-3.5 w-3.5" /> Add VPC / Boundary Group
                  </button>
                  <p className="font-mono text-[10px] text-slate-500" aria-live="polite">
                    {insertionGroupLabel ? (
                      <>
                        Adding into <span className="text-sky-300">{insertionGroupLabel}</span>
                      </>
                    ) : (
                      'Adding outside any group — select a group to add into it'
                    )}
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {iconResults.map((icon) => (
                      <button
                        key={icon.id}
                        type="button"
                        onClick={() => handleAddIconNode(icon)}
                        className="flex flex-col items-center rounded-lg border border-white/8 bg-[#121620] p-2 text-center transition hover:border-sky-400/50 hover:bg-[#161C2A]"
                        title={`Click to add ${icon.name}`}
                        aria-label={`Add ${icon.name}`}
                      >
                        <img src={icon.svgUrl} alt="" loading="lazy" className="mb-1 h-8 w-8 object-contain" />
                        <span className="line-clamp-1 w-full text-[10px] text-slate-300">
                          {icon.name.replace(/^(AWS|Azure|GCP)\s+/, '')}
                        </span>
                      </button>
                    ))}
                  </div>
                  {iconResults.length === 0 && (
                    <p className="mt-3 rounded-lg border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-400">
                      No icons match “{iconQuery.trim()}”. Try the service name (e.g. “queue”, “cdn”, “redis”) or a
                      shorter word.
                    </p>
                  )}
                </div>
              )}

              {leftTab === 'dsl' && (
                <div className="flex h-full flex-col gap-2">
                  <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                    <label htmlFor="studio-dsl-source">LIVE XYZ DSL (TWO-WAY SYNC)</label>
                    <button type="button" onClick={() => void applyAutoLayout(graph)} className="text-sky-400 hover:underline">
                      Re-Layout
                    </button>
                  </div>
                  <textarea
                    id="studio-dsl-source"
                    value={dslText}
                    onChange={(e) => handleDslChange(e.target.value)}
                    spellCheck={false}
                    aria-invalid={dslErrors.length > 0}
                    aria-describedby={dslErrors.length > 0 ? 'studio-dsl-errors' : undefined}
                    className="min-h-[420px] flex-1 rounded-lg border border-white/10 bg-[#090B10] p-3 font-mono text-[11px] leading-relaxed text-sky-100 focus:border-sky-400 focus:outline-none"
                  />
                  {dslErrors.length > 0 && (
                    <div
                      id="studio-dsl-errors"
                      className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-2 font-mono text-[10px] text-rose-300"
                    >
                      {dslErrors.slice(0, 5).map((err, i) => (
                        <div key={i}>{err}</div>
                      ))}
                      {dslErrors.length > 5 && <div>…and {dslErrors.length - 5} more</div>}
                    </div>
                  )}
                  {dslWarnings.length > 0 && (
                    <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 font-mono text-[10px] text-amber-200">
                      {dslWarnings.slice(0, 5).map((warning, i) => (
                        <div key={i}>{warning}</div>
                      ))}
                      {dslWarnings.length > 5 && <div>…and {dslWarnings.length - 5} more</div>}
                    </div>
                  )}
                </div>
              )}

              {leftTab === 'iac' && (
                <div className="flex h-full flex-col gap-2.5">
                  <p id="studio-iac-help" className="text-xs text-slate-400">
                    Paste <span className="text-slate-200">Terraform (.tf)</span>,{' '}
                    <span className="text-slate-200">Azure Bicep</span>,{' '}
                    <span className="text-slate-200">Docker Compose</span>, or{' '}
                    <span className="text-slate-200">Mermaid</span>. Auto-maps cloud services & runs ELK layout.
                  </p>
                  <label className="flex items-center gap-2 text-xs text-slate-400">
                    Format
                    <select
                      value={iacFormat}
                      onChange={(e) => setIacFormat(e.target.value as IacFormat | 'auto')}
                      className="flex-1 rounded-lg border border-white/10 bg-[#090B10] px-2 py-1.5 text-xs text-slate-200 focus:border-sky-400 focus:outline-none"
                    >
                      {IAC_FORMATS.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <textarea
                    value={iacText}
                    onChange={(e) => setIacText(e.target.value)}
                    spellCheck={false}
                    aria-label="Infrastructure-as-code source to import"
                    aria-describedby="studio-iac-help"
                    className="min-h-[320px] flex-1 rounded-lg border border-white/10 bg-[#090B10] p-3 font-mono text-[11px] leading-relaxed text-emerald-100 focus:border-sky-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={openFilePicker}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 hover:border-white/20 hover:text-white"
                  >
                    <FolderOpen className="h-3.5 w-3.5" /> Open .tf / .bicep / .yml / .mmd file…
                  </button>
                  <button
                    type="button"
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
                        type="button"
                        onClick={() => {
                          if (locked) {
                            setUpgradeModal({ open: true, feature: bp.title });
                            return;
                          }
                          void loadGraph(bp.graph, { record: true, forceLayout: true }).then(() =>
                            flash(`Loaded ${bp.title}`)
                          );
                          if (isNarrowViewport()) setDockOpen(false);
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

        {/* Center Interactive Canvas (also accepts dropped .xyz.json files) */}
        <main
          className="relative min-w-0 flex-1"
          onDragOver={(e) => {
            if (!Array.from(e.dataTransfer.types).includes('Files')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDropActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropActive(false);
          }}
          onDrop={(e) => {
            if (!Array.from(e.dataTransfer.types).includes('Files')) return;
            e.preventDefault();
            setDropActive(false);
            const file = e.dataTransfer.files[0];
            if (file) void openFile(file);
          }}
        >
          <DiagramCanvas
            ref={canvasRef}
            graph={graph}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            selectedGroupId={selectedGroupId}
            onSelectNode={selectNode}
            onSelectEdge={selectEdge}
            onSelectGroup={selectGroup}
            onMoveNode={(id, x, y) =>
              liveGraph(`drag:${id}`, (g) =>
                refitGroups({ ...g, nodes: g.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)) })
              )
            }
            onMoveEnd={flushGraph}
            onConnect={(source, target) => connectNodes(source, target, true)}
            fitSignal={fitSignal}
          />

          {graph.nodes.length === 0 && graph.groups.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="max-w-sm rounded-2xl border border-dashed border-white/12 bg-[#0D1017]/80 p-5 text-center text-xs text-slate-400">
                <p className="mb-1 text-sm font-semibold text-slate-200">Empty canvas</p>
                Add icons from the dock, paste IaC, pick a blueprint, or drop an <code>.xyz.json</code> file here.
              </div>
            </div>
          )}

          {dropActive && (
            <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-sky-400 bg-sky-500/10 text-sm font-semibold text-sky-200">
              Drop a diagram (.xyz.json, .xyz) or IaC file (.tf, .bicep, .yml, .mmd)
            </div>
          )}

          {/* Video / GIF / PPTX Export Progress Overlay */}
          {exportProgress && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/65 backdrop-blur-sm">
              <div className="w-80 rounded-2xl border border-white/12 bg-[#121620] p-5 shadow-2xl" role="status">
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
                {exportAbortRef.current && (
                  <button
                    type="button"
                    onClick={() => exportAbortRef.current?.abort()}
                    className="mt-3 w-full rounded-lg border border-white/10 py-1.5 text-xs text-slate-300 hover:border-rose-400/40 hover:text-rose-200"
                  >
                    Cancel export
                  </button>
                )}
              </div>
            </div>
          )}
        </main>

        {/* Right Inspector: side panel on md+, bottom sheet on small screens */}
        {showInspector && (
          <aside
            aria-label="Inspector"
            className="fixed inset-x-0 bottom-0 z-30 max-h-[60vh] overflow-y-auto rounded-t-2xl border-t border-white/10 bg-[#0D1017] p-4 shadow-[0_-12px_40px_rgba(0,0,0,0.5)] md:static md:z-auto md:max-h-none md:w-72 md:shrink-0 md:rounded-none md:border-l md:border-t-0 md:border-white/8 md:shadow-none"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 md:hidden" aria-hidden="true" />

            {selectedNode && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] uppercase text-sky-400">Node Inspector</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={deleteSelection}
                      className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                      title="Delete node"
                      aria-label="Delete node"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelection(null)}
                      className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                      aria-label="Close inspector"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div>
                  <span className={labelClass} id="node-icon-label">
                    ICON
                  </span>
                  <button
                    type="button"
                    aria-labelledby="node-icon-label node-icon-name"
                    aria-expanded={iconPickerOpen}
                    aria-controls="node-icon-picker"
                    onClick={() => setIconPickerOpen((v) => !v)}
                    className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-[#121620] px-2.5 py-1.5 text-left text-xs text-white hover:border-sky-400/50"
                  >
                    <img src={resolveIconSlug(selectedNode.icon).svgUrl} alt="" className="h-6 w-6 object-contain" />
                    <span id="node-icon-name" className="line-clamp-1 flex-1">
                      {resolveIconSlug(selectedNode.icon).name}
                    </span>
                    <span className="font-mono text-[10px] text-sky-400">{iconPickerOpen ? 'Close' : 'Change'}</span>
                  </button>
                  {iconPickerOpen && (
                    <div id="node-icon-picker" className="mt-2 space-y-2 rounded-lg border border-white/8 bg-[#090B10] p-2">
                      <input
                        type="search"
                        value={iconPickerQuery}
                        onChange={(e) => setIconPickerQuery(e.target.value)}
                        placeholder="Search icons…"
                        aria-label="Search replacement icon"
                        autoFocus
                        className={fieldClass}
                      />
                      <div className="grid max-h-48 grid-cols-4 gap-1.5 overflow-y-auto">
                        {iconPickerResults.map((icon) => (
                          <button
                            key={icon.id}
                            type="button"
                            title={icon.name}
                            aria-label={`Use ${icon.name} icon`}
                            aria-pressed={resolveIconSlug(selectedNode.icon).id === icon.id}
                            onClick={() => {
                              commitGraph(updateNode(selectedNode.id, { icon: icon.id }));
                              setIconPickerOpen(false);
                            }}
                            className="flex items-center justify-center rounded border border-white/8 bg-[#121620] p-1.5 hover:border-sky-400/50"
                          >
                            <img src={icon.svgUrl} alt="" loading="lazy" className="h-7 w-7 object-contain" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="node-label" className={labelClass}>
                    LABEL
                  </label>
                  <input
                    id="node-label"
                    type="text"
                    value={selectedNode.label}
                    onChange={(e) =>
                      liveGraph(
                        `node:${selectedNode.id}:label`,
                        updateNode(selectedNode.id, { label: e.target.value }),
                        TEXT_COMMIT_DELAY_MS
                      )
                    }
                    className={fieldClass}
                  />
                </div>

                <div>
                  <label htmlFor="node-subtitle" className={labelClass}>
                    SUBTITLE / SLA
                  </label>
                  <input
                    id="node-subtitle"
                    type="text"
                    value={selectedNode.subtitle ?? ''}
                    onChange={(e) =>
                      liveGraph(
                        `node:${selectedNode.id}:subtitle`,
                        updateNode(selectedNode.id, { subtitle: e.target.value || undefined }),
                        TEXT_COMMIT_DELAY_MS
                      )
                    }
                    placeholder="e.g. Multi-Region • 99.999%"
                    className={`${fieldClass} font-mono text-slate-200`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="node-badge" className={labelClass}>
                      BADGE
                    </label>
                    <input
                      id="node-badge"
                      type="text"
                      maxLength={12}
                      value={selectedNode.badge ?? ''}
                      onChange={(e) =>
                        liveGraph(
                          `node:${selectedNode.id}:badge`,
                          updateNode(selectedNode.id, { badge: e.target.value || undefined }),
                          TEXT_COMMIT_DELAY_MS
                        )
                      }
                      placeholder="e.g. NEW, x3"
                      className={`${fieldClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label htmlFor="node-group" className={labelClass}>
                      GROUP
                    </label>
                    <select
                      id="node-group"
                      value={selectedNode.groupId ?? ''}
                      onChange={(e) =>
                        commitGraph((g) => moveNodeToGroup(g, selectedNode.id, e.target.value || undefined))
                      }
                      className={fieldClass}
                    >
                      <option value="">No group</option>
                      {graph.groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <span className={labelClass} id="connect-to-label">
                    CONNECT TO NODE
                  </span>
                  <p className="mb-1.5 text-[10px] text-slate-500">
                    Or drag from the <span className="text-sky-300">+</span> handle on the canvas.
                  </p>
                  {connectTargets.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      {graph.nodes.length > 1 ? 'Already connected to every node.' : 'Add another node to connect.'}
                    </p>
                  ) : (
                    <div
                      role="group"
                      aria-labelledby="connect-to-label"
                      className="flex max-h-40 flex-wrap gap-1 overflow-y-auto"
                    >
                      {connectTargets.map((target) => (
                        <button
                          key={target.id}
                          type="button"
                          onClick={() => connectNodes(selectedNode.id, target.id, false)}
                          aria-label={`Connect ${selectedNode.label} to ${target.label}`}
                          className="inline-flex items-center gap-1 rounded border border-white/10 bg-[#121620] px-2 py-1 text-[10px] text-slate-300 hover:border-sky-400/50 hover:text-sky-200"
                        >
                          <Plus className="h-2.5 w-2.5" /> {target.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {selectedEdge && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] uppercase text-sky-400">Flow Inspector</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={deleteSelection}
                      className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                      title="Delete flow"
                      aria-label="Delete flow"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelection(null)}
                      className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                      aria-label="Close inspector"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p className="font-mono text-[10px] text-slate-500">
                  {graph.nodes.find((n) => n.id === selectedEdge.source)?.label ?? selectedEdge.source} →{' '}
                  {graph.nodes.find((n) => n.id === selectedEdge.target)?.label ?? selectedEdge.target}
                </p>

                <div>
                  <label htmlFor="edge-label" className={labelClass}>
                    PROTOCOL / LABEL
                  </label>
                  <input
                    id="edge-label"
                    type="text"
                    value={selectedEdge.label ?? ''}
                    placeholder="e.g. HTTPS, gRPC"
                    onChange={(e) => {
                      const label = e.target.value || undefined;
                      liveGraph(
                        `edge:${selectedEdge.id}:label`,
                        (g) => ({ ...g, edges: g.edges.map((ed) => (ed.id === selectedEdge.id ? { ...ed, label } : ed)) }),
                        TEXT_COMMIT_DELAY_MS
                      );
                    }}
                    className={`${fieldClass} font-mono`}
                  />
                </div>

                <fieldset>
                  <legend className={labelClass}>PULSE COLOR</legend>
                  <div className="grid grid-cols-5 gap-1.5">
                    {(['cyan', 'emerald', 'amber', 'rose', 'none'] as PulseColor[]).map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={(selectedEdge.pulse ?? 'cyan') === c}
                        onClick={() =>
                          commitGraph((g) => ({
                            ...g,
                            edges: g.edges.map((ed) => (ed.id === selectedEdge.id ? { ...ed, pulse: c } : ed)),
                          }))
                        }
                        className={`flex items-center justify-center gap-1 rounded border py-1 font-mono text-[9px] uppercase ${
                          (selectedEdge.pulse ?? 'cyan') === c
                            ? 'border-sky-400 bg-sky-400/20 text-white'
                            : 'border-white/10 bg-[#121620] text-slate-400'
                        }`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: PULSE_HEX[c] }} aria-hidden="true" />
                        {c}
                      </button>
                    ))}
                  </div>
                </fieldset>

                <div>
                  <label htmlFor="edge-speed" className={`${labelClass} flex justify-between`}>
                    <span>PULSE SPEED</span>
                    <span className="text-slate-300">{(selectedEdge.speed ?? 1).toFixed(2)}×</span>
                  </label>
                  <input
                    id="edge-speed"
                    type="range"
                    min={SPEED_MIN}
                    max={SPEED_MAX}
                    step={0.25}
                    value={selectedEdge.speed ?? 1}
                    onChange={(e) => {
                      const speed = Number(e.target.value);
                      liveGraph(
                        `edge:${selectedEdge.id}:speed`,
                        (g) => ({ ...g, edges: g.edges.map((ed) => (ed.id === selectedEdge.id ? { ...ed, speed } : ed)) }),
                        TEXT_COMMIT_DELAY_MS
                      );
                    }}
                    className="w-full accent-sky-400"
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-pressed={!!selectedEdge.dashed}
                    onClick={() =>
                      commitGraph((g) => ({
                        ...g,
                        edges: g.edges.map((ed) => (ed.id === selectedEdge.id ? { ...ed, dashed: !ed.dashed } : ed)),
                      }))
                    }
                    className={`flex-1 rounded border py-1.5 font-mono text-[10px] ${
                      selectedEdge.dashed ? 'border-sky-400 bg-sky-400/20 text-white' : 'border-white/10 bg-[#121620] text-slate-400'
                    }`}
                  >
                    Dashed: {selectedEdge.dashed ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={!!selectedEdge.bidirectional}
                    onClick={() =>
                      commitGraph((g) => ({
                        ...g,
                        edges: g.edges.map((ed) =>
                          ed.id === selectedEdge.id ? { ...ed, bidirectional: !ed.bidirectional } : ed
                        ),
                      }))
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

            {selectedGroup && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] uppercase text-sky-400">Group Inspector</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={deleteSelection}
                      className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                      title="Delete group (keeps its nodes)"
                      aria-label="Delete group (keeps its nodes)"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelection(null)}
                      className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                      aria-label="Close inspector"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  {graph.nodes.filter((n) => n.groupId === selectedGroup.id).length} nodes · new icons from the dock go
                  into this group.
                </p>

                <div>
                  <label htmlFor="group-label" className={labelClass}>
                    NAME
                  </label>
                  <input
                    id="group-label"
                    type="text"
                    value={selectedGroup.label}
                    onChange={(e) => {
                      const label = e.target.value;
                      liveGraph(
                        `group:${selectedGroup.id}:label`,
                        (g) => ({ ...g, groups: g.groups.map((gr) => (gr.id === selectedGroup.id ? { ...gr, label } : gr)) }),
                        TEXT_COMMIT_DELAY_MS
                      );
                    }}
                    className={fieldClass}
                  />
                </div>

                <div>
                  <label htmlFor="group-subtitle" className={labelClass}>
                    SUBTITLE / CIDR
                  </label>
                  <input
                    id="group-subtitle"
                    type="text"
                    value={selectedGroup.subtitle ?? ''}
                    onChange={(e) => {
                      const subtitle = e.target.value || undefined;
                      liveGraph(
                        `group:${selectedGroup.id}:subtitle`,
                        (g) => ({
                          ...g,
                          groups: g.groups.map((gr) => (gr.id === selectedGroup.id ? { ...gr, subtitle } : gr)),
                        }),
                        TEXT_COMMIT_DELAY_MS
                      );
                    }}
                    className={`${fieldClass} font-mono`}
                  />
                </div>

                <fieldset>
                  <legend className={labelClass}>COLOR</legend>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {GROUP_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Use color ${hex}`}
                        aria-pressed={(selectedGroup.color ?? '').toLowerCase() === hex.toLowerCase()}
                        onClick={() =>
                          commitGraph((g) => ({
                            ...g,
                            groups: g.groups.map((gr) => (gr.id === selectedGroup.id ? { ...gr, color: hex } : gr)),
                          }))
                        }
                        className={`h-6 w-6 rounded-full border-2 ${
                          (selectedGroup.color ?? '').toLowerCase() === hex.toLowerCase()
                            ? 'border-white'
                            : 'border-transparent'
                        }`}
                        style={{ background: hex }}
                      />
                    ))}
                    <input
                      type="color"
                      aria-label="Custom group color"
                      value={/^#[0-9a-fA-F]{6}$/.test(selectedGroup.color ?? '') ? selectedGroup.color : '#38BDF8'}
                      onChange={(e) => {
                        const color = e.target.value;
                        liveGraph(
                          `group:${selectedGroup.id}:color`,
                          (g) => ({ ...g, groups: g.groups.map((gr) => (gr.id === selectedGroup.id ? { ...gr, color } : gr)) }),
                          TEXT_COMMIT_DELAY_MS
                        );
                      }}
                      className="h-6 w-8 cursor-pointer rounded border border-white/10 bg-transparent"
                    />
                  </div>
                </fieldset>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Upgrade Modal */}
      {exportDialog && (
        <ExportDialog
          open
          initial={exportDialog}
          graph={graph}
          isPro={!!license}
          onClose={() => setExportDialog(null)}
          onExport={(settings) => void runMediaExport(settings)}
        />
      )}

      <UpgradeModal
        open={upgradeModal.open}
        featureName={upgradeModal.feature}
        onClose={() => setUpgradeModal({ open: false })}
        onUnlocked={(lic) => {
          setLicense(lic);
          flash(`XYZ Architect Pro unlocked for ${lic.email}`);
        }}
      />

      <StudioDialog
        open={licenseManagerOpen}
        title="Manage XYZ Architect Pro license"
        onClose={() => setLicenseManagerOpen(false)}
        wide
      >
        <LicenseActivatorCard />
        {!license && (
          <p className="mt-3 text-xs text-slate-400">
            Don&apos;t have a key yet?{' '}
            <button
              type="button"
              onClick={() => {
                setLicenseManagerOpen(false);
                setUpgradeModal({ open: true });
              }}
              className="text-sky-300 underline-offset-2 hover:underline"
            >
              See Pro plans
            </button>
          </p>
        )}
      </StudioDialog>

      <StudioDialog open={recentList !== null} title="Recent diagrams" onClose={() => setRecentList(null)}>
        {recentList && recentList.length === 0 ? (
          <p className="text-xs text-slate-400">
            Nothing here yet. When a share link, blueprint, import or New replaces your diagram, the previous one is
            kept here (in this browser only).
          </p>
        ) : (
          <ul className="space-y-1.5">
            {recentList?.map((entry, i) => (
              <li key={`${entry.savedAt}-${i}`}>
                <button
                  type="button"
                  onClick={() => {
                    setRecentList(null);
                    void loadGraph(entry.graph, { record: true }).then(() =>
                      flash(`Opened "${entry.graph.title}" — Ctrl+Z goes back`)
                    );
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2 text-left text-xs hover:border-sky-400/50"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-slate-100">{entry.graph.title || 'Untitled'}</span>
                    <span className="text-[11px] text-slate-400">
                      {entry.graph.nodes.length} nodes · {entry.graph.edges.length} connections
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] text-slate-500">{timeAgo(entry.savedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </StudioDialog>

      <StudioDialog open={helpOpen} title="Keyboard shortcuts" onClose={() => setHelpOpen(false)}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
          {SHORTCUTS.map(([keys, action]) => (
            <React.Fragment key={keys}>
              <dt>
                <kbd className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 font-mono text-[11px] text-slate-200">
                  {keys}
                </kbd>
              </dt>
              <dd className="text-slate-400">{action}</dd>
            </React.Fragment>
          ))}
        </dl>
        <p className="mt-4 text-[11px] text-slate-500">
          Drag the <span className="text-sky-300">+</span> handle on a node to connect it. Pinch or scroll to zoom; drag
          the background to pan. Your diagram autosaves in this browser.
        </p>
      </StudioDialog>

      {/* Toast */}
      {toast && (
        <div
          role={toast.kind === 'error' ? 'alert' : 'status'}
          aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
          className={`fixed bottom-5 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-xl border px-4 py-2 text-xs font-medium shadow-2xl ${
            toast.kind === 'error'
              ? 'border-rose-400/40 bg-[#2A1117] text-rose-200'
              : 'border-emerald-400/30 bg-[#0D1F1C] text-emerald-200'
          }`}
        >
          {toast.kind === 'error' ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
          ) : (
            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          )}
          {toast.msg}
        </div>
      )}
    </div>
  );
};
