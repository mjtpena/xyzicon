import LZString from 'lz-string';
import type { DiagramGraph } from '../studio/types';

export function encodeDiagramToHash(graph: DiagramGraph): string {
  // Strip computed layout coords only if huge, or keep them so manual drags persist!
  const json = JSON.stringify(graph);
  const compressed = LZString.compressToEncodedURIComponent(json);
  return `#d=${compressed}`;
}

export function decodeDiagramFromHash(hash: string): DiagramGraph | null {
  try {
    const clean = hash.replace(/^#/, '');
    const match = clean.match(/(?:^|&)d=([^&]+)/);
    const payload = match ? match[1] : clean.startsWith('d=') ? clean.slice(2) : null;
    if (!payload) return null;
    const json = LZString.decompressFromEncodedURIComponent(payload);
    if (!json) return null;
    const parsed = JSON.parse(json) as Partial<DiagramGraph>;
    if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) return null;
    return {
      title: parsed.title || 'Untitled Architecture',
      theme: parsed.theme === 'executive-light' ? 'executive-light' : 'executive-dark',
      view: parsed.view === '2d' ? '2d' : 'isometric',
      direction: parsed.direction === 'TB' ? 'TB' : 'LR',
      animate: parsed.animate !== false,
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      nodes: parsed.nodes,
      edges: parsed.edges,
    };
  } catch {
    return null;
  }
}

export function buildShareUrl(graph: DiagramGraph, baseUrl = 'https://xyzicon.com/studio'): string {
  return `${baseUrl}${encodeDiagramToHash(graph)}`;
}
