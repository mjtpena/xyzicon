/**
 * Node-safe replacement for `apps/web/src/lib/catalog/index.ts`.
 *
 * The web DSL parser, IaC importer and SVG exporter import `../catalog`; scripts/build.mjs redirects
 * that import here. The web module is not usable as-is in the MCP server because it:
 *   - builds a MiniSearch index (a web-only dependency) for fuzzy lookups,
 *   - fetches non-core icon SVGs from the relative URL `/icons/<vendor>/<slug>.svg`, which has no
 *     origin in Node, and
 *   - silently falls back to `generic/client-web` for unknown ids.
 *
 * This module reads the full catalog and core SVGs that `scripts/ingest-vendor-packs.ts` writes to
 * `src/data/` (git-ignored; run `pnpm run sync:icons` first), bundled at build time. It
 * keeps the same `resolveIconSlug` / `loadIconSvg` API, fetches non-core SVGs from the absolute
 * xyzicon.com URL, and records how every icon was resolved so tools can return warnings.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import catalogData from './data/catalog.json';
import coreSvgsData from './data/core-svgs.json';
import { VENDOR_IDS, type IconEntry, type VendorId } from '../../../apps/web/src/lib/catalog/types';
import type * as WebCatalog from '../../../apps/web/src/lib/catalog/index';
import { BASE_URL } from './config.js';

export type { IconEntry, VendorId };

export const ICON_CATALOG: IconEntry[] = catalogData as IconEntry[];
const CORE_SVGS: Record<string, string> = coreSvgsData as Record<string, string>;

export const FALLBACK_ICON_ID = 'generic/client-web';
const KNOWN_VENDORS = new Set<string>(ICON_CATALOG.map((i) => i.vendor));
const VENDOR_WORDS = new Set(['aws', 'amazon', 'azure', 'microsoft', 'gcp', 'google', 'k8s', 'kubernetes', 'entra', 'fabric', 'dynamics', 'dynamics365', 'powerplatform', 'ai', 'generic']);

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

const byId = new Map<string, IconEntry>();
const byAlias = new Map<string, IconEntry>();
/** Separator-insensitive slug/alias lookup ("dynamodb" -> "dynamo-db"), keyed by `vendor/compact` and `compact`. */
const byCompact = new Map<string, IconEntry>();
for (const entry of ICON_CATALOG) {
  byId.set(entry.id.toLowerCase(), entry);
  if (!byAlias.has(entry.slug)) byAlias.set(entry.slug, entry);
  for (const alias of entry.aliases) {
    const key = alias.toLowerCase();
    if (!byAlias.has(key)) byAlias.set(key, entry);
  }
  for (const key of [entry.slug, ...entry.aliases]) {
    const c = compact(key);
    if (!c) continue;
    if (!byCompact.has(`${entry.vendor}/${c}`)) byCompact.set(`${entry.vendor}/${c}`, entry);
    if (!byCompact.has(c)) byCompact.set(c, entry);
  }
}

export function getIconById(id: string): IconEntry | undefined {
  return byId.get(id.trim().toLowerCase());
}

// ---------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------

export function searchIcons(query: string, vendor?: string, limit = 12): IconEntry[] {
  const q = query.trim().toLowerCase();
  const tokens = q.split(/[\s/_-]+/).filter(Boolean);
  const pool = vendor ? ICON_CATALOG.filter((i) => i.vendor === vendor.toLowerCase()) : ICON_CATALOG;
  if (!q) return pool.slice(0, limit);

  const scored: Array<{ entry: IconEntry; score: number }> = [];
  for (const entry of pool) {
    let score = 0;
    const idLow = entry.id.toLowerCase();
    const nameLow = entry.name.toLowerCase();
    const aliasStr = entry.aliases.join(' ').toLowerCase();
    const tagStr = entry.tags.join(' ').toLowerCase();

    if (idLow === q || entry.slug === q) score += 100;
    if (entry.aliases.some((a) => a.toLowerCase() === q)) score += 90;
    if (nameLow.includes(q)) score += 45;
    if (entry.slug.includes(q)) score += 40;
    if (aliasStr.includes(q)) score += 35;

    for (const t of tokens) {
      if (nameLow.includes(t)) score += 15;
      if (entry.slug.includes(t)) score += 12;
      if (aliasStr.includes(t)) score += 12;
      if (tagStr.includes(t)) score += 6;
      if (entry.category.toLowerCase().includes(t)) score += 5;
    }
    if (score > 0) scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.entry);
}

/**
 * Fuzzy match used for resolution (stricter than search). Tokens must match whole words (or, for
 * tokens of 4+ characters, a word prefix) in an icon's name, slug or aliases; vendor words and
 * one-letter tokens are ignored; and at least half of the tokens must match. So
 * "aws/not-a-real-service-zzz" is reported as unknown instead of matching "Simple *Not*ification
 * *Service*", while "api gateway integration" still finds API Gateway.
 */
const wordIndex = new Map<IconEntry, { name: Set<string>; slug: Set<string>; alias: Set<string> }>();
const toWords = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function wordsOf(entry: IconEntry) {
  let w = wordIndex.get(entry);
  if (!w) {
    w = {
      name: new Set(toWords(entry.name)),
      slug: new Set([...toWords(entry.slug), compact(entry.slug)]),
      alias: new Set(entry.aliases.flatMap((a) => [...toWords(a), compact(a)])),
    };
    wordIndex.set(entry, w);
  }
  return w;
}

function tokenHits(words: Set<string>, token: string): boolean {
  if (words.has(token)) return true;
  if (token.length < 4) return false;
  for (const w of words) if (w.startsWith(token)) return true;
  return false;
}

function fuzzyResolve(query: string, vendor?: string): IconEntry | undefined {
  const tokens = toWords(query).filter((t) => t.length > 1 && !VENDOR_WORDS.has(t));
  if (tokens.length === 0) return undefined;
  const needed = Math.ceil(tokens.length / 2);
  const pool = vendor ? ICON_CATALOG.filter((i) => i.vendor === vendor) : ICON_CATALOG;
  let best: { entry: IconEntry; hits: number; score: number } | undefined;
  for (const entry of pool) {
    const w = wordsOf(entry);
    let hits = 0;
    let score = 0;
    for (const t of tokens) {
      const inName = tokenHits(w.name, t);
      const inSlug = tokenHits(w.slug, t);
      const inAlias = tokenHits(w.alias, t);
      if (inName || inSlug || inAlias) hits++;
      score += (inName ? 15 : 0) + (inSlug ? 12 : 0) + (inAlias ? 12 : 0);
    }
    if (hits < needed) continue;
    // Prefer more token hits, then score, then the shorter (more specific) slug.
    if (
      !best ||
      hits > best.hits ||
      (hits === best.hits && score > best.score) ||
      (hits === best.hits && score === best.score && entry.slug.length < best.entry.slug.length)
    ) {
      best = { entry, hits, score };
    }
  }
  return best?.entry;
}

// ---------------------------------------------------------------------------------------------
// Resolution with diagnostics
// ---------------------------------------------------------------------------------------------

export type IconMatch = 'exact' | 'alias' | 'fuzzy' | 'unknown';

export interface IconResolution {
  input: string;
  entry: IconEntry;
  match: IconMatch;
}

export interface IconFetchFailure {
  id: string;
  reason: string;
}

interface Diagnostics {
  resolutions: IconResolution[];
  fetchFailures: IconFetchFailure[];
}

const diagnosticsStore = new AsyncLocalStorage<Diagnostics>();

/** Runs `fn` (sync or async) and returns every icon resolution / SVG fetch failure it caused. */
export async function captureIconDiagnostics<T>(fn: () => T | Promise<T>): Promise<{ result: T } & Diagnostics> {
  const diagnostics: Diagnostics = { resolutions: [], fetchFailures: [] };
  const result = await diagnosticsStore.run(diagnostics, fn);
  return { result, ...diagnostics };
}

function fallbackEntry(): IconEntry {
  return byId.get(FALLBACK_ICON_ID) ?? ICON_CATALOG[0];
}

/** Same lookup order as the web app's `resolveIconSlug`, but reports how the match was made. */
export function resolveIcon(raw: string): IconResolution {
  const clean = raw.trim().toLowerCase();
  const resolution = ((): Omit<IconResolution, 'input'> => {
    const exact = byId.get(clean);
    if (exact) return { entry: exact, match: 'exact' };

    if (clean.includes('/')) {
      const [vendor, slug] = clean.split('/', 2);
      const prefixed = byId.get(`${vendor}/${vendor}-${slug}`);
      if (prefixed) return { entry: prefixed, match: 'alias' };
      const aliasHit = byAlias.get(slug);
      if (aliasHit && aliasHit.vendor === vendor) return { entry: aliasHit, match: 'alias' };
      const compactHit = byCompact.get(`${vendor}/${compact(slug)}`);
      if (compactHit) return { entry: compactHit, match: 'alias' };
      if (KNOWN_VENDORS.has(vendor)) {
        // A known vendor prefix never fuzzy-matches into another vendor.
        const vendorHit = fuzzyResolve(slug, vendor);
        return vendorHit ? { entry: vendorHit, match: 'fuzzy' } : { entry: fallbackEntry(), match: 'unknown' };
      }
    }

    const alias = byAlias.get(clean);
    if (alias) return { entry: alias, match: 'alias' };
    const compactHit = byCompact.get(compact(clean));
    if (compactHit) return { entry: compactHit, match: 'alias' };

    const hit = fuzzyResolve(clean);
    if (hit) return { entry: hit, match: 'fuzzy' };

    return { entry: fallbackEntry(), match: 'unknown' };
  })();

  const result: IconResolution = { input: raw, ...resolution };
  diagnosticsStore.getStore()?.resolutions.push(result);
  return result;
}

/** Drop-in for the web catalog's `resolveIconMatch` (used by the reused DSL parser for warnings). */
export function resolveIconMatch(raw: string): { entry: IconEntry; match: IconMatch } {
  const { entry, match } = resolveIcon(raw);
  return { entry, match };
}

/** Drop-in for the web catalog's `resolveIconSlug` (used by the reused parser/importer/exporter). */
export function resolveIconSlug(raw: string): IconEntry {
  return resolveIcon(raw).entry;
}

/** Human-readable warnings for fuzzy and unknown icon resolutions (deduplicated by input). */
export function iconWarnings(resolutions: IconResolution[], skipInputs: Set<string> = new Set()): string[] {
  const seen = new Set<string>();
  const warnings: string[] = [];
  for (const r of resolutions) {
    const key = r.input.trim().toLowerCase();
    if (r.match === 'exact' || r.match === 'alias' || seen.has(key) || skipInputs.has(r.input)) continue;
    seen.add(key);
    if (r.match === 'unknown') {
      warnings.push(
        `Unknown icon "${r.input}": no catalog match, rendered as "${r.entry.id}". Use search_cloud_icons to find a valid id.`
      );
    } else {
      warnings.push(
        `Icon "${r.input}" is not a catalog id or alias; fuzzy-matched to "${r.entry.id}" (${r.entry.name}). Use the exact id to silence this.`
      );
    }
  }
  return warnings;
}

// ---------------------------------------------------------------------------------------------
// SVG loading
// ---------------------------------------------------------------------------------------------

export type IconFetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

let fetcher: IconFetcher | null = typeof fetch === 'function' ? (url, init) => fetch(url, init) : null;
const svgCache = new Map<string, string>(Object.entries(CORE_SVGS));
const MAX_SVG_BYTES = 512 * 1024;
const FETCH_TIMEOUT_MS = 8000;

export const PLACEHOLDER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="8" y="8" width="48" height="48" rx="10" fill="#1E293B" stroke="#38BDF8" stroke-width="2"/></svg>';

/** Overrides how non-bundled SVGs are fetched (tests, offline use). Pass `null` to disable fetching. */
export function setIconFetcher(fn: IconFetcher | null): void {
  fetcher = fn;
}

export function isIconBundled(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(CORE_SVGS, id);
}

export function iconSvgUrl(entry: IconEntry): string {
  return entry.svgUrl.startsWith('http') ? entry.svgUrl : `${BASE_URL}${entry.svgUrl}`;
}

/**
 * Returns the SVG for a catalog entry: bundled core SVG, cached, or fetched from xyzicon.com.
 * Throws with a reason when it cannot be loaded.
 */
export async function fetchIconSvg(entry: IconEntry): Promise<{ svg: string; source: 'bundled' | 'remote' }> {
  const cached = svgCache.get(entry.id);
  if (cached) return { svg: cached, source: isIconBundled(entry.id) ? 'bundled' : 'remote' };
  if (!fetcher) throw new Error('remote icon fetching is disabled');
  const url = iconSvgUrl(entry);
  const res = await fetcher(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`GET ${url} returned HTTP ${res.status}`);
  const text = (await res.text()).trim();
  if (text.length > MAX_SVG_BYTES) throw new Error(`GET ${url} returned more than ${MAX_SVG_BYTES} bytes`);
  if (!/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text)) {
    throw new Error(`GET ${url} did not return SVG markup`);
  }
  svgCache.set(entry.id, text);
  return { svg: text, source: 'remote' };
}

/** Drop-in for the web catalog's `loadIconSvg`: never throws, records failures as diagnostics. */
export async function loadIconSvg(id: string): Promise<string> {
  const entry = resolveIconSlug(id);
  try {
    return (await fetchIconSvg(entry)).svg;
  } catch (err) {
    diagnosticsStore.getStore()?.fetchFailures.push({ id: entry.id, reason: (err as Error).message });
    return svgCache.get(FALLBACK_ICON_ID) ?? PLACEHOLDER_SVG;
  }
}

export function getCachedIconSvg(id: string): string | null {
  return svgCache.get(resolveIconSlug(id).id) ?? null;
}

export function getVendorCounts(): Record<VendorId, number> {
  const counts = Object.fromEntries(VENDOR_IDS.map((v) => [v, 0])) as Record<VendorId, number>;
  for (const icon of ICON_CATALOG) counts[icon.vendor] = (counts[icon.vendor] ?? 0) + 1;
  return counts;
}

// Compile-time guard: the functions the reused web modules import from `../catalog` must keep the
// web catalog's signatures, otherwise the build-time redirect would silently break them.
const _webCatalogContract: Pick<
  typeof WebCatalog,
  'resolveIconSlug' | 'resolveIconMatch' | 'loadIconSvg' | 'getIconById' | 'getCachedIconSvg' | 'getVendorCounts'
> = {
  resolveIconSlug,
  resolveIconMatch,
  loadIconSvg,
  getIconById,
  getCachedIconSvg,
  getVendorCounts,
};
void _webCatalogContract;
