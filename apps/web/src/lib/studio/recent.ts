import type { DiagramGraph } from './types';
import { sanitizeDiagramGraph } from '../url-state/codec';

/**
 * A short local history of diagrams the Studio replaced, so opening a share link, a blueprint or
 * an import (or a second tab saving over the autosave) never silently destroys someone's work.
 */
export const AUTOSAVE_KEY = 'xyzicon:studio:autosave:v1';
export const RECENT_KEY = 'xyzicon:studio:recent:v1';
export const MAX_RECENT = 8;

export interface StoredDiagram {
  savedAt: number;
  graph: DiagramGraph;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function fingerprint(graph: DiagramGraph): string {
  // Positions change on every drag; the content (ids, labels, icons, edges) identifies a diagram.
  return JSON.stringify([
    graph.title,
    graph.nodes.map((n) => [n.id, n.icon, n.label, n.groupId ?? '']),
    graph.groups.map((g) => [g.id, g.label]),
    graph.edges.map((e) => [e.source, e.target, e.label ?? '']),
  ]);
}

export function sameDiagram(a: DiagramGraph, b: DiagramGraph): boolean {
  return fingerprint(a) === fingerprint(b);
}

export function readAutosave(storage: StorageLike): StoredDiagram | null {
  try {
    const raw = storage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: unknown; graph?: unknown };
    const graph = sanitizeDiagramGraph(parsed.graph);
    if (!graph) return null;
    return { savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0, graph };
  } catch {
    return null;
  }
}

export function readRecent(storage: StorageLike): StoredDiagram[] {
  try {
    const raw = storage.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as Array<{ savedAt?: unknown; graph?: unknown }>) : [];
    if (!Array.isArray(list)) return [];
    const out: StoredDiagram[] = [];
    for (const item of list) {
      const graph = sanitizeDiagramGraph(item?.graph);
      if (graph) out.push({ savedAt: typeof item.savedAt === 'number' ? item.savedAt : 0, graph });
    }
    return out;
  } catch {
    return [];
  }
}

/** Adds a diagram to the front of the recent list (deduplicated by content, capped, empty ones skipped). */
export function pushRecent(storage: StorageLike, entry: StoredDiagram): void {
  if (entry.graph.nodes.length === 0) return;
  try {
    const list = readRecent(storage).filter((r) => !sameDiagram(r.graph, entry.graph));
    list.unshift(entry);
    storage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
  } catch {
    // Storage full or disabled: best-effort
  }
}

/**
 * Writes the autosave. If the stored autosave is newer than this tab's last write and holds a
 * different diagram (another tab saved it), that diagram is kept in the recent list first.
 * Returns the new `savedAt`.
 */
export function writeAutosave(storage: StorageLike, graph: DiagramGraph, lastWrittenAt: number, now = Date.now()): number {
  const existing = readAutosave(storage);
  if (existing && existing.savedAt > lastWrittenAt && !sameDiagram(existing.graph, graph)) {
    pushRecent(storage, existing);
  }
  try {
    storage.setItem(AUTOSAVE_KEY, JSON.stringify({ savedAt: now, graph }));
  } catch {
    // Storage full or disabled: best-effort
  }
  return now;
}
