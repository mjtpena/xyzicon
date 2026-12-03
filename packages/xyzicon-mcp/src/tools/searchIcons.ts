import catalogRaw from '../data/catalog.json' with { type: 'json' };

const BASE_URL = (process.env.XYZICON_BASE_URL || 'https://xyzicon.com').replace(/\/+$/, '');

export interface McpIconEntry {
  id: string;
  vendor: string;
  slug: string;
  name: string;
  category: string;
  aliases: string[];
  tags: string[];
}

export const MCP_CATALOG: McpIconEntry[] = catalogRaw as McpIconEntry[];

const byId = new Map<string, McpIconEntry>();
const byAlias = new Map<string, McpIconEntry>();

for (const item of MCP_CATALOG) {
  byId.set(item.id.toLowerCase(), item);
  if (!byAlias.has(item.slug)) byAlias.set(item.slug, item);
  for (const a of item.aliases) {
    const key = a.toLowerCase();
    if (!byAlias.has(key)) byAlias.set(key, item);
  }
}

export function searchCloudIcons(query: string, vendor?: string, limit = 12) {
  const q = query.trim().toLowerCase();
  const tokens = q.split(/[\s/_-]+/).filter(Boolean);
  const pool = vendor ? MCP_CATALOG.filter((i) => i.vendor === vendor.toLowerCase()) : MCP_CATALOG;

  if (!q) {
    return pool.slice(0, limit).map(formatIconResult);
  }

  const scored: Array<{ entry: McpIconEntry; score: number }> = [];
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
  return scored.slice(0, limit).map((s) => formatIconResult(s.entry));
}

export function resolveIconId(raw: string): string {
  const clean = raw.trim().toLowerCase();
  const exact = byId.get(clean);
  if (exact) return exact.id;

  if (clean.includes('/')) {
    const [vendor, slug] = clean.split('/', 2);
    const prefixed = byId.get(`${vendor}/${vendor}-${slug}`);
    if (prefixed) return prefixed.id;
    const aliased = byAlias.get(slug);
    if (aliased && aliased.vendor === vendor) return aliased.id;
    const vendorHits = searchCloudIcons(slug.replace(/-/g, ' '), vendor, 1);
    if (vendorHits.length > 0) return vendorHits[0].id;
  }

  const alias = byAlias.get(clean);
  if (alias) return alias.id;

  const hits = searchCloudIcons(clean.replace(/[/_-]+/g, ' '), undefined, 1);
  return hits.length > 0 ? hits[0].id : 'generic/client-web';
}

function formatIconResult(entry: McpIconEntry) {
  return {
    id: entry.id,
    vendor: entry.vendor,
    slug: entry.slug,
    name: entry.name,
    category: entry.category,
    url: `${BASE_URL}/icons/${entry.vendor}/${entry.slug}`,
  };
}
