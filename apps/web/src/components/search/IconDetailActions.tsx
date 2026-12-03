import React, { useState } from 'react';
import { Box, Check, Code2, Copy, Image as ImageIcon, Layers } from 'lucide-react';
import type { IconEntry } from '../../lib/catalog/types';
import { svgToReactJsx } from '../../lib/catalog/jsx';
import { buildIsoPlinth } from '../../lib/isometric/math';

interface IconDetailActionsProps {
  icon: IconEntry;
  svgInline: string;
}

const SIZES = [32, 64, 128, 256] as const;

export const IconDetailActions: React.FC<IconDetailActionsProps> = ({ icon, svgInline }) => {
  const [size, setSize] = useState<number>(128);
  const [mode, setMode] = useState<'flat' | 'isometric'>('isometric');
  const [bg, setBg] = useState<'dark' | 'light' | 'checker'>('dark');
  const [toast, setToast] = useState<string | null>(null);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2200);
  };

  const copySvg = async () => {
    await navigator.clipboard.writeText(svgInline);
    flash('Copied optimized SVG markup');
  };

  const copyPng = async () => {
    const img = new Image();
    const blob = new Blob([svgInline], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = rej;
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    canvas.getContext('2d')!.drawImage(img, 0, 0, 512, 512);
    URL.revokeObjectURL(url);
    const pngBlob = await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG error'))), 'image/png')
    );
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      flash('Copied 512×512 transparent PNG to clipboard');
    } else {
      const a = document.createElement('a');
      const dlUrl = URL.createObjectURL(pngBlob);
      a.href = dlUrl;
      a.download = `${icon.slug}-512.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 1000);
      flash('Downloaded 512×512 PNG');
    }
  };

  const copyReact = async () => {
    const name =
      icon.slug
        .split('-')
        .map((s) => s[0].toUpperCase() + s.slice(1))
        .join('') + 'Icon';
    const jsx = svgToReactJsx(name, svgInline);
    await navigator.clipboard.writeText(jsx);
    flash(`Copied React component <${name} />`);
  };

  const copyTailwind = async () => {
    await navigator.clipboard.writeText(
      `<img src="https://xyzicon.com${icon.svgUrl}" alt="${icon.name}" class="h-12 w-12 object-contain" />`
    );
    flash('Copied Tailwind <img> snippet');
  };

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
              onClick={() => setMode('flat')}
              className={`rounded-md px-2.5 py-1 ${
                mode === 'flat' ? 'bg-sky-400/20 text-sky-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              2D Flat
            </button>
            <button
              onClick={() => setMode('isometric')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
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
                onClick={() => setSize(s)}
                className={`rounded px-2 py-0.5 ${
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
                onClick={() => setBg(b)}
                className={`rounded px-2 py-0.5 capitalize ${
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
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#121620] px-4 py-3 text-xs font-semibold text-white transition hover:border-sky-400/50 hover:bg-[#171D2B]"
        >
          <Copy className="h-4 w-4 text-sky-400" /> Copy Raw SVG
        </button>
        <button
          onClick={copyPng}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#121620] px-4 py-3 text-xs font-semibold text-white transition hover:border-sky-400/50 hover:bg-[#171D2B]"
        >
          <ImageIcon className="h-4 w-4 text-emerald-400" /> Copy 512px PNG
        </button>
        <button
          onClick={copyReact}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#121620] px-4 py-3 text-xs font-semibold text-white transition hover:border-sky-400/50 hover:bg-[#171D2B]"
        >
          <Code2 className="h-4 w-4 text-amber-400" /> Copy React JSX
        </button>
        <button
          onClick={copyTailwind}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#121620] px-4 py-3 text-xs font-semibold text-white transition hover:border-sky-400/50 hover:bg-[#171D2B]"
        >
          <Layers className="h-4 w-4 text-rose-400" /> Tailwind Snippet
        </button>
      </div>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-[#0D1F1C] px-4 py-2.5 text-xs font-medium text-emerald-200 shadow-2xl">
          <Check className="h-4 w-4 text-emerald-400" />
          {toast}
        </div>
      )}
    </div>
  );
};
