import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Box, Check, Code2, Copy, Image as ImageIcon, Layers } from 'lucide-react';
import type { IconEntry } from '../../lib/catalog/types';
import { svgToReactJsx } from '../../lib/catalog/jsx';
import { buildIsoPlinth } from '../../lib/isometric/math';
import { copyPng, copyText, describeError, toPascalCase } from './clipboard';

interface IconDetailActionsProps {
  icon: IconEntry;
  svgInline: string;
}

const SIZES = [32, 64, 128, 256] as const;

type Toast = { msg: string; kind: 'success' | 'error' };

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#090B10]';

/** Public origin for copied snippets: the configured Astro `site`, else the current origin. */
function siteOrigin(): string {
  // Astro exposes the configured `site` as import.meta.env.SITE (typed loosely: no astro/client types here).
  const site = (import.meta as ImportMeta & { env?: { SITE?: string } }).env?.SITE;
  if (site) {
    try {
      return new URL(site).origin;
    } catch {
      // fall through
    }
  }
  return window.location.origin;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export const IconDetailActions: React.FC<IconDetailActionsProps> = ({ icon, svgInline }) => {
  const [size, setSize] = useState<number>(128);
  const [mode, setMode] = useState<'flat' | 'isometric'>('isometric');
  const [bg, setBg] = useState<'dark' | 'light' | 'checker'>('dark');
  const [toast, setToast] = useState<Toast | null>(null);

  const toastTimer = useRef<number | undefined>(undefined);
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

  const copySvg = () =>
    run('SVG', async () => {
      await copyText(svgInline);
      return 'Copied optimized SVG markup';
    });

  const copyPngAtSize = () =>
    run('PNG', async () => {
      const filename = `${icon.slug}-${size}.png`;
      const outcome = await copyPng(svgInline, size, filename);
      return outcome === 'copied'
        ? `Copied ${size}×${size} transparent PNG to clipboard`
        : `Image clipboard unsupported — downloaded ${filename}`;
    });

  const copyReact = () =>
    run('React JSX', async () => {
      const name = `${toPascalCase(icon.slug)}Icon`;
      await copyText(svgToReactJsx(name, svgInline));
      return `Copied React component <${name} />`;
    });

  const copyTailwind = () =>
    run('Tailwind snippet', async () => {
      const src = new URL(icon.svgUrl, siteOrigin()).href;
      await copyText(`<img src="${escapeAttr(src)}" alt="${escapeAttr(icon.name)}" class="h-12 w-12 object-contain" />`);
      return 'Copied Tailwind <img> snippet';
    });

  const plinth = buildIsoPlinth(0, 0, 56, 56, 20);
  const bgClass =
    bg === 'light'
      ? 'bg-slate-50 text-slate-900'
      : bg === 'checker'
        ? 'bg-[radial-gradient(#334155_1px,transparent_1px)] [background-size:16px_16px] bg-[#0F172A]'
        : 'bg-[#090B10]';

  return (
    <div className="space-y-5">
      {/* Live Interactive Stage */}
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#121620]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 px-4 py-2.5">
          <div className="flex items-center gap-1 font-mono text-xs">
            <button
              type="button"
              aria-pressed={mode === 'flat'}
              onClick={() => setMode('flat')}
              className={`rounded-md px-2.5 py-1 ${FOCUS_RING} ${
                mode === 'flat' ? 'bg-sky-400/20 text-sky-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              2D Flat
            </button>
            <button
              type="button"
              aria-pressed={mode === 'isometric'}
              onClick={() => setMode('isometric')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${FOCUS_RING} ${
                mode === 'isometric' ? 'bg-sky-400 font-semibold text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Box className="h-3.5 w-3.5" /> 3D Iso Plinth
            </button>
          </div>

          <div className="flex items-center gap-1 font-mono text-[11px]">
            {SIZES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={size === s}
                onClick={() => setSize(s)}
                className={`rounded px-2 py-0.5 ${FOCUS_RING} ${
                  size === s ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {s}px
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 font-mono text-[11px]">
            {(['dark', 'light', 'checker'] as const).map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={bg === b}
                onClick={() => setBg(b)}
                className={`rounded px-2 py-0.5 capitalize ${FOCUS_RING} ${
                  bg === b ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {b}
              </button>
            ))}
          </div>
        </div>

        <div className={`flex min-h-[280px] items-center justify-center p-8 transition ${bgClass}`}>
          {mode === 'flat' ? (
            <img
              src={icon.svgUrl}
              alt={icon.name}
              style={{ width: Math.min(size, 220), height: Math.min(size, 220) }}
              className="object-contain transition-all"
            />
          ) : (
            <svg viewBox="-120 -95 240 190" className="h-56 w-72">
              <polygon points={plinth.shadow} fill="#000" fillOpacity={bg === 'light' ? 0.14 : 0.5} />
              <polygon points={plinth.left} fill={bg === 'light' ? '#E2E8F0' : '#0E131E'} />
              <polygon points={plinth.right} fill={bg === 'light' ? '#CBD5E1' : '#0A0E17'} />
              <polygon
                points={plinth.top}
                fill={bg === 'light' ? '#FFFFFF' : '#161C2A'}
                stroke={icon.dominantColor}
                strokeWidth="1.8"
              />
              <image
                href={icon.svgUrl}
                x={plinth.centerTop.x - 32}
                y={plinth.centerTop.y - 44}
                width="64"
                height="64"
              />
            </svg>
          )}
        </div>
      </div>

      {/* 1-Click Developer Copy Actions */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <button
          onClick={copySvg}
          className={`inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#121620] px-4 py-3 text-xs font-semibold text-white transition hover:border-sky-400/50 hover:bg-[#171D2B] ${FOCUS_RING}`}
        >
          <Copy className="h-4 w-4 text-sky-400" /> Copy Raw SVG
        </button>
        <button
          onClick={copyPngAtSize}
          className={`inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#121620] px-4 py-3 text-xs font-semibold text-white transition hover:border-sky-400/50 hover:bg-[#171D2B] ${FOCUS_RING}`}
        >
          <ImageIcon className="h-4 w-4 text-emerald-400" aria-hidden="true" /> Copy {size}px PNG
        </button>
        <button
          onClick={copyReact}
          className={`inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#121620] px-4 py-3 text-xs font-semibold text-white transition hover:border-sky-400/50 hover:bg-[#171D2B] ${FOCUS_RING}`}
        >
          <Code2 className="h-4 w-4 text-amber-400" /> Copy React JSX
        </button>
        <button
          onClick={copyTailwind}
          className={`inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#121620] px-4 py-3 text-xs font-semibold text-white transition hover:border-sky-400/50 hover:bg-[#171D2B] ${FOCUS_RING}`}
        >
          <Layers className="h-4 w-4 text-rose-400" /> Tailwind Snippet
        </button>
      </div>

      <div role="status" aria-live={toast?.kind === 'error' ? 'assertive' : 'polite'} className="contents">
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-2xl ${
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
