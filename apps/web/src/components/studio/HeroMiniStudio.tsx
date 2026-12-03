import React, { useEffect, useState } from 'react';
import { ArrowRight, Box, Moon, Sun } from 'lucide-react';
import type { DiagramGraph } from '../../lib/studio/types';
import { DiagramCanvas } from './DiagramCanvas';

export interface HeroPreset {
  slug: string;
  title: string;
  graph: DiagramGraph;
}

interface HeroMiniStudioProps {
  presets: HeroPreset[];
}

export const HeroMiniStudio: React.FC<HeroMiniStudioProps> = ({ presets }) => {
  const [presetIdx, setPresetIdx] = useState(0);
  const [graph, setGraph] = useState<DiagramGraph>(() => ({
    ...presets[0].graph,
    view: '2d',
  }));

  // Smoothly switch pre-laid-out 2D Flat -> 3D Isometric on load/preset change (zero client elkjs!)
  useEffect(() => {
    const target = presets[presetIdx]?.graph;
    if (!target) return;
    setGraph({ ...target, view: '2d' });
    const timer = window.setTimeout(() => {
      setGraph((g) => ({ ...g, view: 'isometric', animate: true }));
    }, 850);
    return () => window.clearTimeout(timer);
  }, [presetIdx, presets]);

  const activePreset = presets[presetIdx] ?? presets[0];

  return (
    <div className="overflow-hidden rounded-2xl border border-white/12 bg-[#0D1017] shadow-2xl">
      {/* Mini Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-[#121620] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {presets.map((bp, i) => (
            <button
              key={bp.slug}
              type="button"
              onClick={() => setPresetIdx(i)}
              className={`rounded-md px-2.5 py-1 font-mono text-[11px] transition ${
                presetIdx === i
                  ? 'bg-sky-400/20 text-sky-300 ring-1 ring-sky-400/40'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              {bp.title.split(' ').slice(0, 2).join(' ')}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex rounded-lg border border-white/10 bg-[#090B10] p-0.5 font-mono text-[11px]">
            <button
              type="button"
              onClick={() => setGraph((g) => ({ ...g, view: '2d' }))}
              className={`rounded px-2 py-0.5 ${
                graph.view === '2d' ? 'bg-sky-400/20 text-sky-300' : 'text-slate-400'
              }`}
            >
              2D
            </button>
            <button
              type="button"
              onClick={() => setGraph((g) => ({ ...g, view: 'isometric' }))}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                graph.view === 'isometric' ? 'bg-sky-400 font-semibold text-slate-950' : 'text-slate-400'
              }`}
            >
              <Box className="h-3 w-3" /> 3D Iso
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              setGraph((g) => ({
                ...g,
                theme: g.theme === 'executive-dark' ? 'executive-light' : 'executive-dark',
              }))
            }
            className="rounded-lg border border-white/10 bg-[#090B10] p-1.5 text-slate-300 hover:text-white"
            aria-label="Toggle canvas theme"
          >
            {graph.theme === 'executive-dark' ? (
              <Moon className="h-3.5 w-3.5 text-sky-400" />
            ) : (
              <Sun className="h-3.5 w-3.5 text-amber-400" />
            )}
          </button>

          <a
            href={`/studio?blueprint=${activePreset.slug}`}
            className="inline-flex items-center gap-1 rounded-lg bg-sky-400 px-3 py-1 font-mono text-[11px] font-semibold text-slate-950 hover:bg-sky-300"
          >
            Open Full Studio <ArrowRight className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Interactive Live Canvas */}
      <div className="h-[380px] w-full sm:h-[440px]">
        <DiagramCanvas graph={graph} interactive={false} />
      </div>
    </div>
  );
};
