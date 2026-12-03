import React, { useEffect, useState } from 'react';
import { ArrowRight, Box, Moon, Sun } from 'lucide-react';
import { BLUEPRINTS } from '../../data/blueprints';
import { computeElkLayout } from '../../lib/layout/elk';
import type { DiagramGraph } from '../../lib/studio/types';
import { DiagramCanvas } from './DiagramCanvas';

const HERO_PRESETS = BLUEPRINTS.slice(0, 4);

export const HeroMiniStudio: React.FC = () => {
  const [presetIdx, setPresetIdx] = useState(0);
  const [graph, setGraph] = useState<DiagramGraph>({
    ...HERO_PRESETS[0].graph,
    view: '2d',
  });

  // Layout initial graph and smoothly switch 2D Flat -> 3D Isometric on load
  useEffect(() => {
    let active = true;
    computeElkLayout({ ...HERO_PRESETS[presetIdx].graph, view: '2d' }).then((laid) => {
      if (!active) return;
      setGraph(laid);
      const timer = setTimeout(() => {
        if (active) setGraph((g) => ({ ...g, view: 'isometric', animate: true }));
      }, 900);
      return () => clearTimeout(timer);
    });
    return () => {
      active = false;
    };
  }, [presetIdx]);

  return (
    <div className="overflow-hidden rounded-2xl border border-white/12 bg-[#0D1017] shadow-2xl">
      {/* Mini Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-[#121620] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {HERO_PRESETS.map((bp, i) => (
            <button
              key={bp.slug}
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
              onClick={() => setGraph((g) => ({ ...g, view: '2d' }))}
              className={`rounded px-2 py-0.5 ${
                graph.view === '2d' ? 'bg-sky-400/20 text-sky-300' : 'text-slate-400'
              }`}
            >
              2D
            </button>
            <button
              onClick={() => setGraph((g) => ({ ...g, view: 'isometric' }))}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                graph.view === 'isometric' ? 'bg-sky-400 font-semibold text-slate-950' : 'text-slate-400'
              }`}
            >
              <Box className="h-3 w-3" /> 3D Iso
            </button>
          </div>

          <button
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
            href={`/studio?blueprint=${HERO_PRESETS[presetIdx].slug}`}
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
