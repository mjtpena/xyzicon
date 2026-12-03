import { BASE_URL } from '../config.js';
import { buildStudioLink, graphStats } from '../diagram.js';
import { BLUEPRINTS, getBlueprintBySlug, serializeXyzDsl, type BlueprintEntry } from '../web.js';
import { ToolError } from './errors.js';

/** Blueprints come straight from apps/web/src/data/blueprints, bundled at build time. */
export const BLUEPRINT_COUNT = BLUEPRINTS.length;

function blueprintUrls(bp: BlueprintEntry) {
  return {
    pageUrl: `${BASE_URL}/blueprints/${bp.slug}`,
    studioUrl: `${BASE_URL}/studio?blueprint=${bp.slug}`,
  };
}

export function listReferenceBlueprints(category?: string, tier?: 'free' | 'pro') {
  const q = category?.trim().toLowerCase();
  const blueprints = BLUEPRINTS.filter((bp) => (!q || bp.category.toLowerCase().includes(q)) && (!tier || bp.tier === tier)).map(
    (bp) => ({
      slug: bp.slug,
      title: bp.title,
      subtitle: bp.subtitle,
      category: bp.category,
      tier: bp.tier,
      vendors: bp.vendors,
      summary: bp.summary,
      ...graphStats(bp.graph),
      ...blueprintUrls(bp),
    })
  );
  return {
    count: blueprints.length,
    categories: [...new Set(BLUEPRINTS.map((bp) => bp.category))],
    blueprints,
  };
}

export function getBlueprint(slug: string) {
  const bp = getBlueprintBySlug(slug.trim());
  if (!bp) {
    const q = slug.toLowerCase();
    const suggestions = BLUEPRINTS.filter((b) => q.split(/[\s_-]+/).some((t) => t.length > 2 && b.slug.includes(t))).map(
      (b) => b.slug
    );
    throw new ToolError(`Unknown blueprint "${slug}". Call list_reference_blueprints for valid slugs.`, {
      suggestions: suggestions.slice(0, 5),
    });
  }
  const urls = blueprintUrls(bp);
  // Free blueprints get a self-contained #d= link. Pro blueprints keep the ?blueprint= link so Studio's
  // license check still applies (their graph and DSL are already public on the blueprint page).
  const link = bp.tier === 'free' ? buildStudioLink(bp.graph) : undefined;
  return {
    slug: bp.slug,
    title: bp.title,
    subtitle: bp.subtitle,
    category: bp.category,
    tier: bp.tier,
    vendors: bp.vendors,
    summary: bp.summary,
    highlights: bp.highlights,
    stats: graphStats(bp.graph),
    pageUrl: urls.pageUrl,
    studioUrl: link?.studioUrl ?? urls.studioUrl,
    requiresProLicense: bp.tier === 'pro',
    warnings: link?.warnings ?? [],
    dsl: serializeXyzDsl(bp.graph),
    graph: bp.graph,
  };
}
