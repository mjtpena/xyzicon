import MiniSearch from 'minisearch';
import catalogData from '../../data/icons/catalog.json';
import coreSvgsData from '../../data/icons/core-svgs.json';
import type { IconEntry, VendorId } from './types';

export * from './types';

export const ICON_CATALOG: IconEntry[] = catalogData as IconEntry[];
const CORE_SVGS: Record<string, string> = coreSvgsData as Record<string, string>;

const byId = new Map<string, IconEntry>();
const byAlias = new Map<string, IconEntry>();

for (const entry of ICON_CATALOG) {
  byId.set(entry.id, entry);
  byId.set(entry.id.toLowerCase(), entry);
  if (!byAlias.has(entry.slug)) {
    byAlias.set(entry.slug, entry);
  }
  for (const alias of entry.aliases) {
    const key = alias.toLowerCase();
    if (!byAlias.has(key)) {
      byAlias.set(key, entry);
    }
  }
}

let searchIndex: MiniSearch<IconEntry> | null = null;

function getSearchIndex(): MiniSearch<IconEntry> {
  if (!searchIndex) {
    searchIndex = new MiniSearch<IconEntry>({
      fields: ['name', 'slug', 'aliases', 'tags', 'category', 'vendor'],
      storeFields: ['id', 'vendor', 'slug', 'name', 'category', 'dominantColor', 'svgUrl'],
      extractField: (doc, fieldName) => {
        const val = doc[fieldName as keyof IconEntry];
        if (Array.isArray(val)) return val.join(' ');
        return typeof val === 'string' ? val : '';
      },
      searchOptions: {
        boost: { name: 3, aliases: 4, slug: 2.5, tags: 1.5, category: 1 },
        fuzzy: 0.2,
        prefix: true,
      },
    });
    searchIndex.addAll(ICON_CATALOG);
  }
  return searchIndex;
}

export function searchIcons(
  query: string,
  options?: { vendor?: VendorId | 'all'; limit?: number }
): IconEntry[] {
  const limit = options?.limit ?? 60;
  const vendor = options?.vendor && options.vendor !== 'all' ? options.vendor : undefined;
  const trimmed = query.trim();

  if (!trimmed) {
    const base = vendor ? ICON_CATALOG.filter((i) => i.vendor === vendor) : ICON_CATALOG;
    return base.slice(0, limit);
  }

  const raw = getSearchIndex().search(trimmed, {
    filter: vendor ? (res) => res.vendor === vendor : undefined,
  });

  const results: IconEntry[] = [];
  for (const hit of raw) {
    const entry = byId.get(hit.id);
    if (entry) results.push(entry);
    if (results.length >= limit) break;
  }
  return results;
}

export function getIconById(id: string): IconEntry | undefined {
  return byId.get(id) ?? byId.get(id.toLowerCase());
}

/**
 * Resolves any exact id (`azure/cosmos-db`), short alias (`cosmosdb`, `s3`, `gke`),
 * or fuzzy term to a valid catalog IconEntry.
 */
export function resolveIconSlug(raw: string): IconEntry {
  const clean = raw.trim().toLowerCase();
  const exact = byId.get(clean);
  if (exact) return exact;

  // Handle common shorthand like azure/cosmos-db -> azure/azure-cosmos-db
  if (clean.includes('/')) {
    const [vendor, slug] = clean.split('/', 2);
    const prefixed = byId.get(`${vendor}/${vendor}-${slug}`);
    if (prefixed) return prefixed;
    const aliasHit = byAlias.get(slug);
    if (aliasHit && aliasHit.vendor === vendor) return aliasHit;
    const fuzzyVendor = searchIcons(slug.replace(/-/g, ' '), {
      vendor: vendor as VendorId,
      limit: 1,
    });
    if (fuzzyVendor.length > 0) return fuzzyVendor[0];
  }

  const alias = byAlias.get(clean);
  if (alias) return alias;

  const hits = searchIcons(clean.replace(/[/_-]+/g, ' '), { limit: 1 });
  if (hits.length > 0) return hits[0];

  return byId.get('generic/client-web') ?? ICON_CATALOG[0];
}

const runtimeSvgCache = new Map<string, string>(Object.entries(CORE_SVGS));

export function getCachedIconSvg(id: string): string | null {
  const resolved = resolveIconSlug(id);
  return runtimeSvgCache.get(resolved.id) ?? null;
}

export async function loadIconSvg(id: string): Promise<string> {
  const resolved = resolveIconSlug(id);
  const cached = runtimeSvgCache.get(resolved.id);
  if (cached) return cached;

  if (typeof fetch !== 'undefined') {
    try {
      const res = await fetch(resolved.svgUrl);
      if (res.ok) {
        const text = await res.text();
        runtimeSvgCache.set(resolved.id, text);
        return text;
      }
    } catch {
      // ignore network failure in offline/test mode
    }
  }
  return runtimeSvgCache.get('generic/client-web') ?? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="8" y="8" width="48" height="48" rx="10" fill="#1E293B" stroke="#38BDF8" stroke-width="2"/></svg>';
}

export function getVendorCounts(): Record<VendorId, number> {
  const counts: Record<VendorId, number> = {
    aws: 0,
    azure: 0,
    gcp: 0,
    k8s: 0,
    entra: 0,
    ai: 0,
    generic: 0,
  };
  for (const icon of ICON_CATALOG) {
    counts[icon.vendor] = (counts[icon.vendor] ?? 0) + 1;
  }
  return counts;
}
