/**
 * Clipboard helpers shared by the icon explorer and icon detail page.
 * Every function throws a readable Error on failure so callers can surface it.
 */

export function toPascalCase(str: string): string {
  return str
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => s[0].toUpperCase() + s.slice(1))
    .join('');
}

export function describeError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return 'unknown error';
}

function legacyCopyText(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  const prevFocus = document.activeElement as HTMLElement | null;
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  prevFocus?.focus?.();
  return ok;
}

/** Copies text, falling back to `execCommand('copy')` when the async Clipboard API is missing or blocked. */
export async function copyText(text: string): Promise<void> {
  let apiError: unknown = null;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (err) {
      apiError = err;
    }
  }
  if (legacyCopyText(text)) return;
  throw new Error(
    apiError ? `clipboard access was blocked (${describeError(apiError)})` : 'clipboard is not available in this browser'
  );
}

/** Ensures the root <svg> has explicit width/height so every browser can rasterize it. */
function withExplicitSize(svg: string, size: number): string {
  return svg.replace(/<svg\b([^>]*)>/i, (match, attrs: string) => {
    if (/\swidth\s*=/.test(attrs) && /\sheight\s*=/.test(attrs)) return match;
    const cleaned = attrs.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/g, '');
    return `<svg${cleaned} width="${size}" height="${size}">`;
  });
}

export async function svgToPngBlob(svg: string, size: number): Promise<Blob> {
  const img = new Image();
  const blob = new Blob([withExplicitSize(svg, size)], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('could not render the SVG'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas is not available');
    ctx.drawImage(img, 0, 0, size, size);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png')
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function downloadBlob(blob: Blob, filename: string): void {
  const dlUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = dlUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(dlUrl), 1000);
}

export function canCopyImages(): boolean {
  return (
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function'
  );
}

/**
 * Copies a transparent PNG of `svg` at `size`×`size` to the clipboard.
 * In browsers without `ClipboardItem` support the PNG is downloaded instead.
 *
 * `svg` may be a promise so the clipboard write starts inside the user gesture
 * (required by Safari) while the SVG is still loading.
 */
export async function copyPng(
  svg: string | Promise<string>,
  size: number,
  filename: string
): Promise<'copied' | 'downloaded'> {
  const pngPromise = Promise.resolve(svg).then((s) => svgToPngBlob(s, size));

  if (!canCopyImages()) {
    downloadBlob(await pngPromise, filename);
    return 'downloaded';
  }

  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngPromise })]);
    return 'copied';
  } catch (err) {
    // Older Chromium rejects promise-valued ClipboardItems; retry with the resolved blob.
    const blob = await pngPromise;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    } catch {
      throw new Error(`clipboard access was blocked (${describeError(err)})`);
    }
  }
}
