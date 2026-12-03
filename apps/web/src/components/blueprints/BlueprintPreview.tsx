import React, { useEffect, useState } from 'react';
import { Box, Moon, Sun } from 'lucide-react';
import { computeElkLayout } from '../../lib/layout/elk';
import type { DiagramGraph } from '../../lib/studio/types';
import { DiagramCanvas } from '../studio/DiagramCanvas';

interface BlueprintPreviewProps {
  initialGraph: DiagramGraph;
}

export const BlueprintPreview: React.FC<BlueprintPreviewProps> = ({ initialGraph }) => {
  const [graph, setGraph] = useState<DiagramGraph>(initialGraph);

  useEffect(() => {
    computeElkLayout(initialGraph).then((laid) => setGraph(laid));
  }, [initialGraph]);

  return (
    <div className="overflow-hidden rounded-2xl border border-white/12 bg-[#0D1017]">
      <div className="flex items-center justify-between border-b border-white/8 bg-[#121620] px-4 py-2">
        <span className="font-mono text-[11px] text-slate-400">
          INTERACTIVE LIVE PREVIEW • {graph.nodes.length} SERVICES • {graph.edges.length} FLOWS
        </span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setGraph((g) => ({ ...g, view: g.view === 'isometric' ? '2d' : 'isometric' }))}
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#090B10] px-2.5 py-1 font-mono text-[11px] text-sky-300 hover:border-sky-400/40"
          >
            <Box className="h-3.5 w-3.5" /> {graph.view === 'isometric' ? '3D Isometric' : '2D Flat'}
          </button>
          <button
            onClick={() =>
              setGraph((g) => ({
                ...g,
                theme: g.theme === 'executive-dark' ? 'executive-light' : 'executive-dark',
              }))
            }
            className="rounded-md border border-white/10 bg-[#090B10] p-1.5 text-slate-300"
            aria-label="Toggle theme"
          >
            {graph.theme === 'executive-dark' ? <Moon className="h-3.5 w-3.5 text-sky-400" /> : <Sun className="h-3.5 w-3.5 text-amber-400" />}
          </button>
        </div>
      </div>
      <div className="h-[440px] w-full">
        <DiagramCanvas graph={graph} interactive />
      </div>
    </div>
  );
};
