import type { APIRoute } from 'astro';
import { siteCardSvg, svgToPng } from '../lib/og/render';

export const prerender = true;

export const GET: APIRoute = async () => {
  const png = await svgToPng(siteCardSvg());
  return new Response(png, { headers: { 'Content-Type': 'image/png' } });
};
