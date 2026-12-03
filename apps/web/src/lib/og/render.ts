/**
 * Build-time OpenGraph card renderer (1200×630 PNG via sharp/librsvg).
 * Used only by the prerendered `*.png.ts` endpoints, never shipped to the client.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

const SANS = 'Inter, Segoe UI, Helvetica, Arial, sans-serif';
const MONO = 'JetBrains Mono, Consolas, Menlo, monospace';

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Greedy word wrap by approximate character budget. */
function wrap(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxChars && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else {
      line = next;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  const consumed = lines.join(' ').length;
  if (consumed < text.trim().length && lines.length) {
    lines[lines.length - 1] = `${lines[lines.length - 1].replace(/[\s,.;:—-]+$/, '')}…`;
  }
  return lines;
}

function frame(inner: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" width="${OG_WIDTH}" height="${OG_HEIGHT}">
  <defs>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <circle cx="1.5" cy="1.5" r="1.2" fill="#FFFFFF" fill-opacity="0.08"/>
    </pattern>
  </defs>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="#090B10"/>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#grid)"/>
  <rect x="72" y="72" width="1056" height="486" rx="28" fill="#0D1017" stroke="#38BDF8" stroke-opacity="0.35" stroke-width="2"/>
  <rect x="120" y="120" width="68" height="68" rx="16" fill="#38BDF8" fill-opacity="0.15" stroke="#38BDF8" stroke-opacity="0.45" stroke-width="2"/>
  <text x="154" y="164" text-anchor="middle" fill="#38BDF8" font-family="${MONO}" font-size="24" font-weight="700">XYZ</text>
  <text x="208" y="164" fill="#FFFFFF" font-family="${SANS}" font-size="28" font-weight="700">xyzicon.com</text>
  ${inner}
</svg>`;
}

export function siteCardSvg(): string {
  return frame(`
  <text x="120" y="275" fill="#FFFFFF" font-family="${SANS}" font-size="56" font-weight="800">Cloud Specs to 3D Animated</text>
  <text x="120" y="345" fill="#38BDF8" font-family="${SANS}" font-size="56" font-weight="800">Architecture Slides.</text>
  <text x="120" y="410" fill="#94A3B8" font-family="${SANS}" font-size="24">1,700+ Official Cloud &amp; AI Icons • Blueprints • .pptx / .webm / .drawio / .excalidraw</text>
  <rect x="120" y="458" width="310" height="48" rx="12" fill="#34D399" fill-opacity="0.14" stroke="#34D399" stroke-opacity="0.4"/>
  <text x="275" y="489" text-anchor="middle" fill="#34D399" font-family="${MONO}" font-size="18" font-weight="600">100% Client-Side • MCP</text>`);
}

function readIconDataUri(iconId: string, iconsDir: string): string | null {
  const file = path.join(iconsDir, ...iconId.split('/')) + '.svg';
  if (!fs.existsSync(file)) return null;
  const svg = fs.readFileSync(file, 'utf8');
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

export interface BlueprintCardInput {
  title: string;
  subtitle: string;
  category: string;
  tier: 'free' | 'pro';
  /** Resolved catalog icon ids, in display order. */
  iconIds: string[];
  /** Directory holding `<vendor>/<slug>.svg`; defaults to `<cwd>/public/icons`. */
  iconsDir?: string;
}

export function blueprintCardSvg(input: BlueprintCardInput): string {
  const iconsDir = input.iconsDir ?? path.join(process.cwd(), 'public', 'icons');
  const titleLines = wrap(input.title, 34, 2);
  const subtitleLines = wrap(input.subtitle, 70, 2);
  const titleY = 286;
  const titleSvg = titleLines
    .map(
      (line, i) =>
        `<text x="120" y="${titleY + i * 62}" fill="${i === 0 ? '#FFFFFF' : '#38BDF8'}" font-family="${SANS}" font-size="52" font-weight="800">${esc(line)}</text>`
    )
    .join('\n  ');
  const subY = titleY + titleLines.length * 62 + 6;
  const subtitleSvg = subtitleLines
    .map(
      (line, i) =>
        `<text x="120" y="${subY + i * 32}" fill="#94A3B8" font-family="${SANS}" font-size="24">${esc(line)}</text>`
    )
    .join('\n  ');

  const pro = input.tier === 'pro';
  const tierColor = pro ? '#FBBF24' : '#34D399';
  const tierLabel = pro ? 'PRO BLUEPRINT' : 'FREE BLUEPRINT';
  const category = esc(input.category.toUpperCase());

  const icons: string[] = [];
  let x = 120;
  for (const id of input.iconIds) {
    if (icons.length >= 8) break;
    const uri = readIconDataUri(id, iconsDir);
    if (!uri) continue;
    icons.push(
      `<rect x="${x}" y="462" width="60" height="60" rx="12" fill="#FFFFFF" fill-opacity="0.04" stroke="#FFFFFF" stroke-opacity="0.1"/>
  <image x="${x + 10}" y="472" width="40" height="40" href="${uri}" preserveAspectRatio="xMidYMid meet"/>`
    );
    x += 72;
  }

  return frame(`
  <rect x="${1080 - 200}" y="126" width="200" height="40" rx="10" fill="${tierColor}" fill-opacity="0.14" stroke="${tierColor}" stroke-opacity="0.45"/>
  <text x="${1080 - 100}" y="152" text-anchor="middle" fill="${tierColor}" font-family="${MONO}" font-size="16" font-weight="700">${tierLabel}</text>
  <text x="120" y="222" fill="#64748B" font-family="${MONO}" font-size="18" font-weight="600" letter-spacing="2">${category}</text>
  ${titleSvg}
  ${subtitleSvg}
  ${icons.join('\n  ')}`);
}

export async function svgToPng(svg: string): Promise<ArrayBuffer> {
  const buf = await sharp(Buffer.from(svg, 'utf8'), { density: 72 })
    .resize(OG_WIDTH, OG_HEIGHT)
    .png({ compressionLevel: 9 })
    .toBuffer();
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}
