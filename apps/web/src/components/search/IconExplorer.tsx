import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Code2, Copy, ExternalLink, Image as ImageIcon, Layers, Search } from 'lucide-react';
import {
  getVendorCounts,
  loadIconSvg,
  searchIcons,
  VENDOR_META,
  type IconEntry,
  type VendorId,
} from '../../lib/catalog';

interface IconExplorerProps {
  initialVendor?: VendorId | 'all';
  limit?: number;
  compact?: boolean;
}

const VENDORS: Array<VendorId | 'all'> = ['all', 'aws', 'azure', 'gcp', 'k8s', 'ai', 'entra', 'generic'];

function toPascalCase(str: string): string {
  return str
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((s) => s[0].toUpperCase() + s.slice(1))
    .join('');
}

async function copyPngFromSvg(svg: string): Promise<void> {
  const img = new Image();
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = reject;
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, 512, 512);
  URL.revokeObjectURL(url);

  const pngBlob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png')
  );

  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
  } else {
    const dlUrl = URL.createObjectURL(pngBlob);
    const a = document.createElement('a');
    a.href = dlUrl;
    a.download = 'icon-512.png';
    a.click();
    URL.revokeObjectURL(dlUrl);
  }
}

export const IconExplorer: React.FC<IconExplorerProps> = ({
  initialVendor = 'all',
  limit = 64,
  compact = false,
}) => {
  const [query, setQuery] = useState('');
  const [vendor, setVendor] = useState<VendorId | 'all'>(initialVendor);
  const [toast, setToast] = useState<string | null>(null);
  const [selected, setSelected] = useState<IconEntry | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const vendorCounts = useMemo(() => getVendorCounts(), []);
  const totalCount = useMemo(
    () => Object.values(vendorCounts).reduce((a, b) => a + b, 0),
    [vendorCounts]
  );

  const results = useMemo(
    () => searchIcons(query, { vendor, limit }),
    [query, vendor, limit]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2200);
  };

  const handleCopySvg = async (icon: IconEntry) => {
    const svg = await loadIconSvg(icon.id);
    await navigator.clipboard.writeText(svg);
    flash(`Copied raw SVG for ${icon.name}`);
  };

  const handleCopyPng = async (icon: IconEntry) => {
    const svg = await loadIconSvg(icon.id);
    await copyPngFromSvg(svg);
    flash(`Copied 512px transparent PNG for ${icon.name}`);
  };

  const handleCopyReact = async (icon: IconEntry) => {
    const svg = await loadIconSvg(icon.id);
    const compName = `${toPascalCase(icon.slug)}Icon`;
    const jsx = `export function ${compName}(props: React.SVGProps<SVGSVGElement>) {\n  return (\n    ${svg.replace('<svg ', '<svg {...props} ')}\n  );\n}\n`;
    await navigator.clipboard.writeText(jsx);
    flash(`Copied React JSX component <${compName} />`);
  };

  const handleCopyExcalidraw = async (icon: IconEntry) => {
    const svg = await loadIconSvg(icon.id);
    const b64 = btoa(unescape(encodeURIComponent(svg)));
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
          dataURL: `data:image/svg+xml;base64,${b64}`,
          created: Date.now(),
        },
      },
    };
    await navigator.clipboard.writeText(JSON.stringify(payload));
    flash(`Copied Excalidraw clipboard JSON for ${icon.name}`);
  };

  return (
    <div className="space-y-4">
      {/* Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${totalCount.toLocaleString()} cloud & AI icons (e.g. cosmosdb, s3, gke, mcp, kafka)…`}
            className="w-full rounded-xl border border-white/10 bg-[#121620] py-3 pl-10 pr-20 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
            Ctrl K
          </span>
        </div>
      </div>

      {/* Vendor Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {VENDORS.map((v) => {
          const active = vendor === v;
          const label = v === 'all' ? `All (${totalCount.toLocaleString()})` : `${VENDOR_META[v].short} (${vendorCounts[v]})`;
          return (
            <button
              key={v}
              onClick={() => setVendor(v)}
              className={`rounded-lg border px-3 py-1.5 font-mono text-xs transition ${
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

      {/* Results Grid */}
      <div
        className={`grid gap-3 ${
          compact
            ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6'
            : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6'
        }`}
      >
        {results.map((icon) => (
          <div
            key={icon.id}
            onClick={() => setSelected(icon)}
            className={`group relative flex cursor-pointer flex-col items-center rounded-xl border p-3.5 text-center transition ${
              selected?.id === icon.id
                ? 'border-sky-400/60 bg-sky-500/[0.08]'
                : 'border-white/8 bg-[#121620] hover:border-white/20 hover:bg-[#161B28]'
            }`}
          >
            <div className="mb-2.5 flex h-12 w-12 items-center justify-center rounded-lg bg-[#090B10]/80 p-2">
              <img
                src={icon.svgUrl}
                alt={icon.name}
                loading="lazy"
                className="h-9 w-9 object-contain"
              />
            </div>
            <div className="line-clamp-1 w-full text-xs font-medium text-slate-200">
              {icon.name}
            </div>
            <div className="mt-0.5 font-mono text-[10px] uppercase text-slate-500">
              {icon.vendor}
            </div>

            {/* Hover Quick Actions */}
            <div
              className="mt-2.5 flex w-full items-center justify-center gap-1 opacity-85 transition group-hover:opacity-100"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => handleCopySvg(icon)}
                title="Copy Raw SVG"
                className="rounded border border-white/10 bg-[#090B10] px-1.5 py-1 font-mono text-[10px] text-slate-300 hover:border-sky-400/50 hover:text-sky-300"
              >
                SVG
              </button>
              <button
                onClick={() => handleCopyPng(icon)}
                title="Copy 512px PNG"
                className="rounded border border-white/10 bg-[#090B10] px-1.5 py-1 font-mono text-[10px] text-slate-300 hover:border-sky-400/50 hover:text-sky-300"
              >
                PNG
              </button>
              <a
                href={`/studio?add=${encodeURIComponent(icon.id)}`}
                title="Open in XYZ Studio"
                className="rounded border border-sky-400/30 bg-sky-500/15 px-1.5 py-1 font-mono text-[10px] text-sky-300 hover:bg-sky-500/25"
              >
                3D
              </a>
            </div>
          </div>
        ))}
      </div>

      {/* Selected Icon Action Drawer */}
      {selected && (
        <div className="fixed bottom-4 left-1/2 z-40 flex w-[94%] max-w-3xl -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#121620]/95 px-4 py-3 shadow-2xl backdrop-blur-md">
          <div className="flex items-center gap-3">
            <img src={selected.svgUrl} alt={selected.name} className="h-9 w-9 rounded bg-[#090B10] p-1" />
            <div>
              <div className="text-sm font-semibold text-white">{selected.name}</div>
              <div className="font-mono text-[11px] text-slate-400">{selected.id}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => handleCopySvg(selected)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <Copy className="h-3.5 w-3.5" /> SVG
            </button>
            <button
              onClick={() => handleCopyPng(selected)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <ImageIcon className="h-3.5 w-3.5" /> PNG
            </button>
            <button
              onClick={() => handleCopyReact(selected)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <Code2 className="h-3.5 w-3.5" /> JSX
            </button>
            <button
              onClick={() => handleCopyExcalidraw(selected)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <Layers className="h-3.5 w-3.5" /> Excalidraw
            </button>
            <a
              href={`/icons/${selected.vendor}/${selected.slug}`}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              Page <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={`/studio?add=${encodeURIComponent(selected.id)}`}
              className="inline-flex items-center gap-1 rounded-lg bg-sky-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-300"
            >
              Open in Studio
            </a>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed right-5 top-5 z-50 flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-[#0D1F1C] px-4 py-2.5 text-xs font-medium text-emerald-200 shadow-xl">
          <Check className="h-4 w-4 text-emerald-400" />
          {toast}
        </div>
      )}
    </div>
  );
};
