import type { DiagramGraph } from './types';

/**
 * Pure undo/redo history for the Studio graph.
 *
 * Every mutation goes through one of three actions:
 *  - `commit`: a discrete edit (button click, delete, connect). One undo step.
 *  - `live`:   a continuous edit (drag, typing, slider). The graph updates immediately but the
 *              undo checkpoint is only recorded once, when the edit is flushed (pointer-up or
 *              after a typing pause). Consecutive `live` actions with the same key coalesce.
 *  - `reset`:  replace the graph without touching history (initial hydration).
 *
 * The reducer is pure so it is safe under React StrictMode double-invocation.
 */
export const HISTORY_LIMIT = 100;

export interface HistoryState {
  graph: DiagramGraph;
  past: DiagramGraph[];
  future: DiagramGraph[];
  /** Graph as it was before the current coalesced `live` edit started. */
  pendingBase: DiagramGraph | null;
  pendingKey: string | null;
}

type GraphUpdate = DiagramGraph | ((prev: DiagramGraph) => DiagramGraph);

export type HistoryAction =
  | { type: 'commit'; next: GraphUpdate }
  | { type: 'live'; key: string; next: GraphUpdate }
  | { type: 'flush' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset'; graph: DiagramGraph; clearHistory?: boolean };

export function createHistory(graph: DiagramGraph): HistoryState {
  return { graph, past: [], future: [], pendingBase: null, pendingKey: null };
}

const resolve = (next: GraphUpdate, prev: DiagramGraph) =>
  typeof next === 'function' ? next(prev) : next;

const pushPast = (past: DiagramGraph[], g: DiagramGraph) => [...past, g].slice(-HISTORY_LIMIT);

function flush(state: HistoryState): HistoryState {
  if (!state.pendingBase) return state;
  if (state.pendingBase === state.graph) {
    return { ...state, pendingBase: null, pendingKey: null };
  }
  return {
    ...state,
    past: pushPast(state.past, state.pendingBase),
    future: [],
    pendingBase: null,
    pendingKey: null,
  };
}

export function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  switch (action.type) {
    case 'commit': {
      const s = flush(state);
      const next = resolve(action.next, s.graph);
      if (next === s.graph) return s;
      return { ...s, graph: next, past: pushPast(s.past, s.graph), future: [] };
    }
    case 'live': {
      const s = state.pendingKey !== null && state.pendingKey !== action.key ? flush(state) : state;
      const next = resolve(action.next, s.graph);
      if (next === s.graph) return s;
      return {
        ...s,
        graph: next,
        pendingBase: s.pendingBase ?? s.graph,
        pendingKey: action.key,
      };
    }
    case 'flush':
      return flush(state);
    case 'undo': {
      const s = flush(state);
      if (s.past.length === 0) return s;
      const previous = s.past[s.past.length - 1];
      return {
        ...s,
        graph: previous,
        past: s.past.slice(0, -1),
        future: [s.graph, ...s.future].slice(0, HISTORY_LIMIT),
      };
    }
    case 'redo': {
      const s = flush(state);
      if (s.future.length === 0) return s;
      const [next, ...rest] = s.future;
      return { ...s, graph: next, past: pushPast(s.past, s.graph), future: rest };
    }
    case 'reset':
      return action.clearHistory === false
        ? { ...state, graph: action.graph, pendingBase: null, pendingKey: null }
        : createHistory(action.graph);
    default:
      return state;
  }
}
