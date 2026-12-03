import { BASE_URL } from '../config.js';
import {
  ICON_CATALOG,
  fetchIconSvg,
  getVendorCounts,
  iconSvgUrl,
  iconWarnings,
  resolveIcon,
  searchIcons,
  type IconEntry,
  type VendorId,
} from '../catalog.js';
import { VENDOR_META } from '../web.js';
import { ToolError } from './errors.js';

import { VENDOR_IDS } from '../../../../apps/web/src/lib/catalog/types';

export { VENDOR_IDS };

function formatIcon(entry: IconEntry) {
  return {
    id: entry.id,
    vendor: entry.vendor,
    slug: entry.slug,
    name: entry.name,
    category: entry.category,
    url: `${BASE_URL}/icons/${entry.vendor}/${entry.slug}`,
  };
}

export function searchCloudIcons(query: string, vendor?: VendorId, limit = 12) {
  const icons = searchIcons(query, vendor, limit).map(formatIcon);
  return { count: icons.length, icons };
}

export async function getIconSvg(id: string) {
  const resolution = resolveIcon(id);
  if (resolution.match === 'unknown') {
    throw new ToolError(`Unknown icon id "${id}".`, {
      suggestions: searchIcons(id.replace(/[/_-]+/g, ' '), undefined, 5).map((e) => e.id),
    });
  }
  const { entry } = resolution;
  let loaded: Awaited<ReturnType<typeof fetchIconSvg>>;
  try {
    loaded = await fetchIconSvg(entry);
  } catch (err) {
    throw new ToolError(`Could not load the SVG for "${entry.id}": ${(err as Error).message}`, {
      svgUrl: iconSvgUrl(entry),
    });
  }
  return {
    id: entry.id,
    name: entry.name,
    vendor: entry.vendor,
    category: entry.category,
    dominantColor: entry.dominantColor,
    match: resolution.match,
    source: loaded.source,
    svgUrl: iconSvgUrl(entry),
    warnings: iconWarnings([resolution]),
    svg: loaded.svg,
  };
}

export function listVendors() {
  const counts = getVendorCounts();
  const vendors = VENDOR_IDS.map((id) => {
    const categories = new Map<string, number>();
    for (const icon of ICON_CATALOG) {
      if (icon.vendor === id) categories.set(icon.category, (categories.get(icon.category) ?? 0) + 1);
    }
    return {
      id,
      ...VENDOR_META[id],
      iconCount: counts[id],
      categories: [...categories.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([name, count]) => ({ name, count })),
      browseUrl: `${BASE_URL}/icons/${id}`,
    };
  });
  return { totalIcons: ICON_CATALOG.length, vendors };
}
