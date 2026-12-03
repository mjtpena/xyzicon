import type { APIRoute, GetStaticPaths } from 'astro';
import { BLUEPRINTS, type BlueprintEntry } from '../../../data/blueprints';
import { resolveIconSlug } from '../../../lib/catalog';
import { blueprintCardSvg, svgToPng } from '../../../lib/og/render';

export const prerender = true;

export const getStaticPaths: GetStaticPaths = () =>
  BLUEPRINTS.map((blueprint) => ({ params: { slug: blueprint.slug }, props: { blueprint } }));

export const GET: APIRoute = async ({ props }) => {
  const blueprint = (props as { blueprint: BlueprintEntry }).blueprint;
  const iconIds = Array.from(new Set(blueprint.graph.nodes.map((n) => resolveIconSlug(n.icon).id)));
  const svg = blueprintCardSvg({
    title: blueprint.title,
    subtitle: blueprint.subtitle,
    category: blueprint.category,
    tier: blueprint.tier,
    iconIds,
  });
  const png = await svgToPng(svg);
  return new Response(png, { headers: { 'Content-Type': 'image/png' } });
};
