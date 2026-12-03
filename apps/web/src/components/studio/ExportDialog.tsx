import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Lock, X } from 'lucide-react';
import type { DiagramGraph, DiagramView } from '../../lib/studio/types';
import { pngExportSize } from '../../lib/exporters/svg';
import { useFocusTrap } from '../common/useFocusTrap';

export type MediaExportFormat = 'png' | 'svg' | 'webm' | 'gif';

export interface MediaExportSettings {
  format: MediaExportFormat;
  view: DiagramView;
  background: 'theme' | 'transparent';
  /** PNG width multiplier of 1280px: 1 = 1280px, 2 = 2560px, 3 = 3840px (4K). */
  scale: 1 | 2 | 3;
  includeTitle: boolean;
  fps: 30 | 60;
  durationSec: number;
}

const FORMAT_LABEL: Record<MediaExportFormat, string> = {
  png: 'PNG image',
  svg: 'Vector SVG',
  webm: 'Animated video (.webm)',
  gif: 'Looping GIF',
};

/** Free tier: 1280px 2D PNG with the theme background (watermarked). Everything else is Pro. */
export function exportNeedsPro(s: MediaExportSettings): boolean {
  return s.format !== 'png' || s.scale !== 1 || s.view !== '2d' || s.background !== 'theme';
}

export function defaultExportSettings(
  format: MediaExportFormat,
  graph: DiagramGraph,
  isPro: boolean
): MediaExportSettings {
  return {
    format,
    view: isPro ? graph.view : '2d',
    background: 'theme',
    scale: format === 'png' && isPro ? 3 : 1,
    includeTitle: true,
    fps: 30,
    durationSec: format === 'gif' ? 3 : 4,
  };
}

interface ExportDialogProps {
  open: boolean;
  initial: MediaExportSettings;
  graph: DiagramGraph;
  isPro: boolean;
  onClose: () => void;
  onExport: (settings: MediaExportSettings) => void;
}

const segBtn = (active: boolean) =>
  `rounded-lg px-2.5 py-1.5 text-xs transition ${
    active ? 'bg-sky-400/20 text-sky-200 ring-1 ring-sky-400/40' : 'text-slate-300 hover:bg-white/8'
  }`;

const ProTag: React.FC<{ show: boolean }> = ({ show }) =>
  show ? <span className="ml-1 font-mono text-[9px] font-bold text-amber-300">PRO</span> : null;

export const ExportDialog: React.FC<ExportDialogProps> = ({ open, initial, graph, isPro, onClose, onExport }) => {
  const [s, setS] = useState<MediaExportSettings>(initial);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setS(initial);
  }, [open, initial]);

  useFocusTrap(dialogRef, open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const size = useMemo(() => {
    if (s.format === 'png') return pngExportSize({ ...graph, view: s.view }, s.scale, 'fit');
    if (s.format === 'webm') return { width: 1920, height: 1080 };
    if (s.format === 'gif') return { width: 960, height: 540 };
    return null;
  }, [s.format, s.scale, s.view, graph]);

  if (!open) return null;

  const set = <K extends keyof MediaExportSettings>(key: K, value: MediaExportSettings[K]) =>
    setS((prev) => ({ ...prev, [key]: value }));
  const needsPro = exportNeedsPro(s);
  const locked = needsPro && !isPro;
  const animated = s.format === 'webm' || s.format === 'gif';
  const supportsTransparent = s.format === 'png' || s.format === 'svg';
  const maxDuration = s.format === 'gif' ? 6 : 10;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-dialog-title"
        className="w-full max-w-md rounded-2xl border border-white/12 bg-[#121620] p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="export-dialog-title" className="text-sm font-bold text-white">
            Export {FORMAT_LABEL[s.format]}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export settings"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/8 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 text-xs text-slate-300">
          <fieldset>
            <legend className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">View</legend>
            <div className="flex gap-1.5">
              <button type="button" aria-pressed={s.view === '2d'} onClick={() => set('view', '2d')} className={segBtn(s.view === '2d')}>
                2D executive
              </button>
              <button
                type="button"
                aria-pressed={s.view === 'isometric'}
                onClick={() => set('view', 'isometric')}
                className={segBtn(s.view === 'isometric')}
              >
                3D isometric
                <ProTag show={!isPro} />
              </button>
            </div>
          </fieldset>

          {s.format === 'png' && (
            <fieldset>
              <legend className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">Resolution</legend>
              <div className="flex gap-1.5">
                {([1, 2, 3] as const).map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    aria-pressed={s.scale === scale}
                    onClick={() => set('scale', scale)}
                    className={segBtn(s.scale === scale)}
                  >
                    {scale === 1 ? '1280px' : scale === 2 ? '2560px' : '4K · 3840px'}
                    <ProTag show={!isPro && scale !== 1} />
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {supportsTransparent && (
            <fieldset>
              <legend className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">Background</legend>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  aria-pressed={s.background === 'theme'}
                  onClick={() => set('background', 'theme')}
                  className={segBtn(s.background === 'theme')}
                >
                  {graph.theme === 'executive-dark' ? 'Dark' : 'Light'} theme
                </button>
                <button
                  type="button"
                  aria-pressed={s.background === 'transparent'}
                  onClick={() => set('background', 'transparent')}
                  className={segBtn(s.background === 'transparent')}
                >
                  Transparent
                  <ProTag show={!isPro} />
                </button>
              </div>
            </fieldset>
          )}

          {animated && (
            <div className="grid grid-cols-2 gap-3">
              {s.format === 'webm' && (
                <fieldset>
                  <legend className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">Frame rate</legend>
                  <div className="flex gap-1.5">
                    {([30, 60] as const).map((fps) => (
                      <button key={fps} type="button" aria-pressed={s.fps === fps} onClick={() => set('fps', fps)} className={segBtn(s.fps === fps)}>
                        {fps} fps
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}
              <div>
                <label htmlFor="export-duration" className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  Loop length: {s.durationSec}s
                </label>
                <input
                  id="export-duration"
                  type="range"
                  min={2}
                  max={maxDuration}
                  step={1}
                  value={Math.min(s.durationSec, maxDuration)}
                  onChange={(e) => set('durationSec', Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </div>
            </div>
          )}

          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={s.includeTitle}
              onChange={(e) => set('includeTitle', e.target.checked)}
              className="accent-sky-400"
            />
            Include diagram title
          </label>

          <p className="font-mono text-[11px] text-slate-400">
            {size ? `${size.width} × ${size.height}px` : 'Resolution-independent vector'}
            {s.format === 'webm' && ` · ${s.fps} fps · records in real time (${s.durationSec}s)`}
            {s.format === 'gif' && ' · 15 fps'}
            {!isPro && !needsPro && ' · includes "Made with xyzicon.com" watermark'}
          </p>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg px-3.5 py-2 text-xs text-slate-300 hover:bg-white/8">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onExport({ ...s, durationSec: Math.min(s.durationSec, maxDuration) })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-300"
          >
            {locked ? <Lock className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
            {locked ? 'Unlock Pro to export' : 'Export'}
          </button>
        </div>
      </div>
    </div>
  );
};
