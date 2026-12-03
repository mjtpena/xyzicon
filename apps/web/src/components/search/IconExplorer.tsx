import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Search,
  SearchX,
  X,
} from 'lucide-react';
import {
  getVendorCounts,
  loadIconSvg,
  searchIcons,
  VENDOR_META,
  type IconEntry,
  type VendorId,
} from '../../lib/catalog';
import { svgToReactJsx } from '../../lib/catalog/jsx';
import { utf8ToBase64 } from '../../lib/exporters/svg';
import { copyPng, copyText, describeError, toPascalCase } from './clipboard';

interface IconExplorerProps {
  initialVendor?: VendorId | 'all';
  /** Page size: how many icons are shown before (and added by each) "Load more". */
  limit?: number;
  compact?: boolean;
  /** Mirror query and filters to `?q=&vendor=&category=`. */
  syncUrl?: boolean;
}

type Toast = { msg: string; kind: 'success' | 'error' };

const VENDORS: Array<VendorId | 'all'> = ['all', 'aws', 'azure', 'gcp', 'k8s', 'ai', 'entra', 'generic'];
const ALL = 'all';
const NO_LIMIT = Number.MAX_SAFE_INTEGER;
const PNG_SIZE = 512;

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#090B10]';

function isVendor(v: string | null): v is VendorId | 'all' {
  return v !== null && (VENDORS as string[]).includes(v);
}

export const IconExplorer: React.FC<IconExplorerProps> = ({
  initialVendor = 'all',
  limit = 64,
  compact = false,
  syncUrl = true,
}) => {
  const pageSize = Math.max(1, limit);
  const [query, setQuery] = useState('');
  const [vendor, setVendor] = useState<VendorId | 'all'>(initialVendor);
  const [category, setCategory] = useState<string>(ALL);
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const [toast, setToast] = useState<Toast | null>(null);
  const [selected, setSelected] = useState<IconEntry | null>(null);
  const [isMac, setIsMac] = useState(false);
  const [urlReady, setUrlReady] = useState(!syncUrl);

  const inputRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const drawerFirstActionRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const pendingFocusIndex = useRef<number | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const vendorCounts = useMemo(() => getVendorCounts(), []);
  const totalCount = useMemo(
    () => Object.values(vendorCounts).reduce((a, b) => a + b, 0),
    [vendorCounts]
  );

  // All matches for query + vendor (unpaginated); category and paging are applied below.
  const matches = useMemo(() => searchIcons(query, { vendor, limit: NO_LIMIT }), [query, vendor]);

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const icon of matches) counts.set(icon.category, (counts.get(icon.category) ?? 0) + 1);
    if (category !== ALL && !counts.has(category)) counts.set(category, 0);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [matches, category]);

  const filtered = useMemo(
    () => (category === ALL ? matches : matches.filter((i) => i.category === category)),
    [matches, category]
  );
  const results = filtered.slice(0, visibleCount);
  const remaining = filtered.length - results.length;

  const hasActiveFilters = query.trim() !== '' || vendor !== initialVendor || category !== ALL;

  // Count matches across every vendor/category so the empty state can suggest broadening.
  const broaderCount = useMemo(() => {
    if (filtered.length > 0 || !query.trim()) return 0;
    if (vendor === 'all' && category === ALL) return 0;
    return searchIcons(query, { vendor: 'all', limit: NO_LIMIT }).length;
  }, [filtered.length, query, vendor, category]);

  // Reset paging whenever the result set changes.
  useEffect(() => {
    setVisibleCount(pageSize);
  }, [query, vendor, category, pageSize]);

  // Platform-specific shortcut hint (after mount to keep SSR markup stable).
  useEffect(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
    setIsMac(/mac|iphone|ipad|ipod/i.test(platform));
  }, []);

  // Read initial state from the URL once hydrated.
  useEffect(() => {
    if (!syncUrl) return;
    const params = new URLSearchParams(window.location.search);
    const q = params.get('q');
    const v = params.get('vendor');
    const c = params.get('category');
    if (q) setQuery(q);
    if (isVendor(v)) setVendor(v);
    if (c) setCategory(c);
    setUrlReady(true);
  }, [syncUrl]);

  // Mirror state back to the URL.
  useEffect(() => {
    if (!syncUrl || !urlReady) return;
    const url = new URL(window.location.href);
    const set = (key: string, value: string | null) => {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    };
    set('q', query.trim() || null);
    set('vendor', vendor !== initialVendor ? vendor : null);
    set('category', category !== ALL ? category : null);
    if (url.href !== window.location.href) {
      window.history.replaceState(window.history.state, '', url);
    }
  }, [syncUrl, urlReady, query, vendor, category, initialVendor]);

  // ⌘K / Ctrl K focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const closeDrawer = useCallback(() => {
    setSelected(null);
    const trigger = triggerRef.current;
    triggerRef.current = null;
    if (trigger && document.contains(trigger)) trigger.focus();
  }, []);

  // Escape closes the drawer.
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDrawer();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, closeDrawer]);

  // Move keyboard focus to the first newly revealed card after "Load more".
  useEffect(() => {
    const idx = pendingFocusIndex.current;
    if (idx === null) return;
    pendingFocusIndex.current = null;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-card-index="${idx}"]`)?.focus();
  }, [visibleCount]);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const flash = (msg: string, kind: Toast['kind'] = 'success') => {
    setToast({ msg, kind });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), kind === 'error' ? 4500 : 2200);
  };

  const run = async (label: string, action: () => Promise<string>) => {
    try {
      flash(await action());
    } catch (err) {
      flash(`Couldn't copy ${label}: ${describeError(err)}`, 'error');
    }
  };

  const handleCopySvg = (icon: IconEntry) =>
    run('SVG', async () => {
      await copyText(await loadIconSvg(icon.id));
      return `Copied raw SVG for ${icon.name}`;
    });

  const handleCopyPng = (icon: IconEntry) =>
    run('PNG', async () => {
      const outcome = await copyPng(loadIconSvg(icon.id), PNG_SIZE, `${icon.slug}-${PNG_SIZE}.png`);
      return outcome === 'copied'
        ? `Copied ${PNG_SIZE}px transparent PNG for ${icon.name}`
        : `Image clipboard unsupported — downloaded ${icon.slug}-${PNG_SIZE}.png`;
    });

  const handleCopyReact = (icon: IconEntry) =>
    run('JSX', async () => {
      const svg = await loadIconSvg(icon.id);
      const compName = `${toPascalCase(icon.slug)}Icon`;
      await copyText(svgToReactJsx(compName, svg));
      return `Copied React JSX component <${compName} />`;
    });

  const handleCopyExcalidraw = (icon: IconEntry) =>
    run('Excalidraw JSON', async () => {
      const svg = await loadIconSvg(icon.id);
      const payload = {
        type: 'excalidraw/clipboard',
        elements: [
          {
            type: 'image',
            id: `xyz_${icon.slug}`,
            x: 0,
            y: 0,
            width: 64,
            height: 64,
            status: 'saved',
            fileId: icon.id,
            scale: [1, 1],
          },
        ],
        files: {
          [icon.id]: {
            mimeType: 'image/svg+xml',
            id: icon.id,
            dataURL: `data:image/svg+xml;base64,${utf8ToBase64(svg)}`,
            created: Date.now(),
          },
        },
      };
      await copyText(JSON.stringify(payload));
      return `Copied Excalidraw clipboard JSON for ${icon.name}`;
    });

  const selectIcon = (icon: IconEntry, trigger: HTMLElement) => {
    if (selected?.id === icon.id) {
      closeDrawer();
      return;
    }
    triggerRef.current = trigger;
    setSelected(icon);
    // Let the drawer render, then hand focus to its first action.
    requestAnimationFrame(() => drawerFirstActionRef.current?.focus());
  };

  const changeVendor = (v: VendorId | 'all') => {
    setVendor(v);
    if (category !== ALL) {
      const stillPresent = searchIcons(query, { vendor: v, limit: NO_LIMIT }).some(
        (i) => i.category === category
      );
      if (!stillPresent) setCategory(ALL);
    }
  };

  const clearFilters = () => {
    setQuery('');
    setVendor(initialVendor);
    setCategory(ALL);
    inputRef.current?.focus();
  };

  const broadenSearch = () => {
    setVendor('all');
    setCategory(ALL);
    inputRef.current?.focus();
  };

  const loadMore = () => {
    pendingFocusIndex.current = results.length;
    setVisibleCount((n) => n + pageSize);
  };

  const vendorLabel = vendor === 'all' ? 'all vendors' : VENDOR_META[vendor].short;
  const chipBtn = `rounded border border-white/10 bg-[#090B10] px-1.5 py-1 font-mono text-[10px] text-slate-300 hover:border-sky-400/50 hover:text-sky-300 ${FOCUS_RING}`;
  const drawerBtn = `inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 ${FOCUS_RING}`;

  return (
    <div className={`space-y-4 ${selected ? 'pb-32 sm:pb-24' : ''}`}>
      {/* Search Bar + Category */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search icons"
            aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
            placeholder={`Search ${totalCount.toLocaleString()} cloud & AI icons (e.g. cosmosdb, s3, gke, mcp, kafka)…`}
            className="w-full rounded-xl border border-white/10 bg-[#121620] py-3 pl-10 pr-20 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/40 [&::-webkit-search-cancel-button]:hidden"
          />
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
          >
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        </div>
        <label className="relative sm:w-64">
          <span className="sr-only">Filter by category</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full appearance-none rounded-xl border border-white/10 bg-[#121620] py-3 pl-3 pr-8 text-sm text-slate-200 focus:border-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/40"
          >
            <option value={ALL}>All categories ({matches.length})</option>
            {categoryOptions.map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-500"
          >
            ▼
          </span>
        </label>
      </div>

      {/* Vendor Filter Pills */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by vendor">
        {VENDORS.map((v) => {
          const active = vendor === v;
          const label =
            v === 'all' ? `All (${totalCount.toLocaleString()})` : `${VENDOR_META[v].short} (${vendorCounts[v]})`;
          return (
            <button
              key={v}
              type="button"
              aria-pressed={active}
              onClick={() => changeVendor(v)}
              className={`rounded-lg border px-3 py-1.5 font-mono text-xs transition ${FOCUS_RING} ${
                active
                  ? 'border-sky-400/50 bg-sky-400/15 text-sky-200'
                  : 'border-white/8 bg-[#121620] text-slate-400 hover:border-white/20 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Result summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-500">
        <p role="status" aria-live="polite">
          {filtered.length === 0
            ? 'No icons found'
            : `Showing ${results.length.toLocaleString()} of ${filtered.length.toLocaleString()} icons`}
        </p>
        {hasActiveFilters && filtered.length > 0 && (
          <button
            type="button"
            onClick={clearFilters}
            className={`rounded px-1.5 py-0.5 text-slate-400 hover:text-white ${FOCUS_RING}`}
          >
            Clear filters
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        /* Empty State */
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-white/10 bg-[#121620]/60 px-6 py-14 text-center">
          <SearchX className="h-8 w-8 text-slate-500" aria-hidden="true" />
          <h3 className="mt-3 text-sm font-semibold text-white">
            No icons match
            {query.trim() ? <> “{query.trim()}”</> : null}
            {' '}in {vendorLabel}
            {category !== ALL ? ` · ${category}` : ''}
          </h3>
          <p className="mt-1 max-w-md text-xs text-slate-400">
            {broaderCount > 0
              ? `${broaderCount} icon${broaderCount === 1 ? '' : 's'} match across all vendors and categories. `
              : 'Try a shorter term, an alias like “s3” or “aks”, or a broader category. '}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={broaderCount > 0 ? broadenSearch : clearFilters}
                className={`rounded-lg bg-sky-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-300 ${FOCUS_RING}`}
              >
                {broaderCount > 0 ? 'Search all vendors & categories' : 'Clear filters'}
              </button>
            )}
            {broaderCount > 0 && (
              <button
                type="button"
                onClick={clearFilters}
                className={`rounded-lg border border-white/10 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 ${FOCUS_RING}`}
              >
                Clear all filters
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Results Grid */}
          <div
            ref={gridRef}
            className={`grid gap-3 ${
              compact
                ? 'grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8'
                : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6'
            }`}
          >
            {results.map((icon, index) => {
              const isSelected = selected?.id === icon.id;
              return (
                <div
                  key={icon.id}
                  className={`group relative flex flex-col items-center rounded-xl border p-3.5 text-center transition ${
                    isSelected
                      ? 'border-sky-400/60 bg-sky-500/[0.08]'
                      : 'border-white/8 bg-[#121620] hover:border-white/20 hover:bg-[#161B28]'
                  }`}
                >
                  <button
                    type="button"
                    data-card-index={index}
                    aria-pressed={isSelected}
                    aria-label={`${icon.name} (${VENDOR_META[icon.vendor].short}, ${icon.category}) — show copy actions`}
                    onClick={(e) => selectIcon(icon, e.currentTarget)}
                    className={`flex w-full cursor-pointer flex-col items-center rounded-lg ${FOCUS_RING}`}
                  >
                    <span className="mb-2.5 flex h-12 w-12 items-center justify-center rounded-lg bg-[#090B10]/80 p-2">
                      <img src={icon.svgUrl} alt="" loading="lazy" className="h-9 w-9 object-contain" />
                    </span>
                    <span className="line-clamp-1 w-full text-xs font-medium text-slate-200">{icon.name}</span>
                    <span className="mt-0.5 font-mono text-[10px] uppercase text-slate-500">{icon.vendor}</span>
                  </button>

                  {/* Quick Actions */}
                  <div className="mt-2.5 flex w-full items-center justify-center gap-1 opacity-85 transition group-hover:opacity-100 group-focus-within:opacity-100">
                    <button
                      type="button"
                      onClick={() => handleCopySvg(icon)}
                      title="Copy raw SVG"
                      aria-label={`Copy ${icon.name} SVG`}
                      className={chipBtn}
                    >
                      SVG
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyPng(icon)}
                      title={`Copy ${PNG_SIZE}px PNG`}
                      aria-label={`Copy ${icon.name} ${PNG_SIZE}px PNG`}
                      className={chipBtn}
                    >
                      PNG
                    </button>
                    <a
                      href={`/studio?add=${encodeURIComponent(icon.id)}`}
                      title="Open in XYZ Studio"
                      aria-label={`Open ${icon.name} in XYZ Studio`}
                      className={`rounded border border-sky-400/30 bg-sky-500/15 px-1.5 py-1 font-mono text-[10px] text-sky-300 hover:bg-sky-500/25 ${FOCUS_RING}`}
                    >
                      3D
                    </a>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Load More */}
          {remaining > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={loadMore}
                className={`rounded-xl border border-white/10 bg-[#121620] px-5 py-2.5 text-xs font-semibold text-slate-200 hover:border-sky-400/50 hover:text-white ${FOCUS_RING}`}
              >
                Load {Math.min(pageSize, remaining).toLocaleString()} more
              </button>
              {remaining > pageSize && (
                <button
                  type="button"
                  onClick={() => {
                    pendingFocusIndex.current = results.length;
                    setVisibleCount(filtered.length);
                  }}
                  className={`rounded-xl px-3 py-2.5 text-xs text-slate-400 hover:text-white ${FOCUS_RING}`}
                >
                  Show all {filtered.length.toLocaleString()}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* Selected Icon Action Drawer */}
      {selected && (
        <div
          role="region"
          aria-label={`Copy actions for ${selected.name}`}
          className="fixed bottom-4 left-1/2 z-40 flex w-[94%] max-w-3xl -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#121620]/95 py-3 pl-4 pr-12 shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-center gap-3">
            <img src={selected.svgUrl} alt="" className="h-9 w-9 rounded bg-[#090B10] p-1" />
            <div>
              <div className="text-sm font-semibold text-white">{selected.name}</div>
              <div className="font-mono text-[11px] text-slate-400">{selected.id}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button ref={drawerFirstActionRef} type="button" onClick={() => handleCopySvg(selected)} className={drawerBtn}>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" /> SVG
            </button>
            <button type="button" onClick={() => handleCopyPng(selected)} className={drawerBtn}>
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" /> PNG
            </button>
            <button type="button" onClick={() => handleCopyReact(selected)} className={drawerBtn}>
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" /> JSX
            </button>
            <button type="button" onClick={() => handleCopyExcalidraw(selected)} className={drawerBtn}>
              <Layers className="h-3.5 w-3.5" aria-hidden="true" /> Excalidraw
            </button>
            <a href={`/icons/${selected.vendor}/${selected.slug}`} className={drawerBtn}>
              Page <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <a
              href={`/studio?add=${encodeURIComponent(selected.id)}`}
              className={`inline-flex items-center gap-1 rounded-lg bg-sky-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-300 ${FOCUS_RING}`}
            >
              Open in Studio
            </a>
          </div>
          <button
            type="button"
            onClick={closeDrawer}
            aria-label="Close (Esc)"
            title="Close (Esc)"
            className={`absolute right-2.5 top-2.5 rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white ${FOCUS_RING}`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Toast Notification */}
      <div aria-live={toast?.kind === 'error' ? 'assertive' : 'polite'} role="status" className="contents">
        {toast && (
          <div
            className={`fixed right-5 top-5 z-50 flex max-w-sm items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl ${
              toast.kind === 'error'
                ? 'border-rose-400/40 bg-[#2A1215] text-rose-200'
                : 'border-emerald-400/30 bg-[#0D1F1C] text-emerald-200'
            }`}
          >
            {toast.kind === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            ) : (
              <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            )}
            {toast.msg}
          </div>
        )}
      </div>
    </div>
  );
};
