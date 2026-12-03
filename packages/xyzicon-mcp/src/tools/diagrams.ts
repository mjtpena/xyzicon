import { captureIconDiagnostics, iconWarnings, resolveIcon } from '../catalog.js';
import { analyzeDsl, buildGraphFromInput, buildStudioLink, graphStats, type DiagramInput } from '../diagram.js';
import {
  computeElkLayout,
  decodeDiagramFromHash,
  getBlueprintBySlug,
  hasComputedPositions,
  importIacToDiagram,
  parseXyzDsl,
  renderDiagramToSvg,
  serializeXyzDsl,
  type DiagramGraph,
  type IacFormat,
} from '../web.js';
import { ToolError } from './errors.js';

export const STUDIO_INSTRUCTIONS =
  'Open the Studio URL to inspect the live 3D isometric diagram with animated data pulses. From XYZ Studio you can toggle 2D/3D, switch Dark/Light themes, run ELK auto-layout, and export to .pptx, 1080p .webm video, .gif, .svg, .png, .drawio, or .excalidraw.';

// ---------------------------------------------------------------------------------------------
// generate_architecture_diagram
// ---------------------------------------------------------------------------------------------

export async function generateArchitectureDiagram(input: DiagramInput) {
  const { result, resolutions } = await captureIconDiagnostics(() =>
    buildGraphFromInput(input, (raw) => resolveIcon(raw).entry.id)
  );
  const { graph } = result;
  const link = buildStudioLink(graph);
  const unknownIcons = resolutions.filter((r) => r.match === 'unknown').map((r) => r.input);
  return {
    studioUrl: link.studioUrl,
    hashPayload: link.hashPayload,
    dsl: serializeXyzDsl(graph).trim(),
    stats: graphStats(graph),
    resolvedNodes: graph.nodes.map((n) => ({ id: n.id, icon: n.icon, label: n.label })),
    unknownIcons,
    warnings: [...result.warnings, ...iconWarnings(resolutions), ...link.warnings],
    instructions: STUDIO_INSTRUCTIONS,
  };
}

// ---------------------------------------------------------------------------------------------
// validate_dsl
// ---------------------------------------------------------------------------------------------

export async function validateDsl(dsl: string) {
  const { result: parsed, resolutions } = await captureIconDiagnostics(() => parseXyzDsl(dsl));
  const { graph, errors, warnings } = analyzeDsl(dsl, resolutions, parsed);
  const valid = errors.length === 0;
  const link = valid && graph.nodes.length > 0 ? buildStudioLink(graph) : undefined;
  return {
    valid,
    errors,
    warnings: [...warnings, ...(link?.warnings ?? [])],
    stats: graphStats(graph),
    settings: { title: graph.title, theme: graph.theme, view: graph.view, direction: graph.direction, animate: graph.animate },
    nodes: graph.nodes.map((n) => ({ id: n.id, icon: n.icon, label: n.label, groupId: n.groupId })),
    normalizedDsl: serializeXyzDsl(graph).trim(),
    studioUrl: link?.studioUrl,
  };
}

// ---------------------------------------------------------------------------------------------
// import_iac
// ---------------------------------------------------------------------------------------------

export interface ImportIacInput {
  source: string;
  format?: IacFormat;
  title?: string;
  view?: DiagramGraph['view'];
  theme?: DiagramGraph['theme'];
  direction?: DiagramGraph['direction'];
}

const FORMAT_HINT: Record<IacFormat, string> = {
  terraform: 'resource "<type>" "<name>" { ... } blocks',
  bicep: "resource <symbol> '<Provider/type@version>' = { ... } declarations",
  'docker-compose': 'a top-level `services:` map',
  mermaid: 'a `graph LR` / `flowchart TD` header followed by `A --> B` edges',
};

export async function importIac(input: ImportIacInput) {
  const { result, resolutions } = await captureIconDiagnostics(() => importIacToDiagram(input.source, input.format));
  const { format } = result;
  if (result.graph.nodes.length === 0) {
    throw new ToolError(
      `No ${format} resources were recognised${input.format ? '' : ' (auto-detected format)'}. Expected ${FORMAT_HINT[format]}.`
    );
  }
  const graph: DiagramGraph = {
    ...result.graph,
    title: input.title?.trim() || result.graph.title,
    view: input.view ?? result.graph.view,
    theme: input.theme ?? result.graph.theme,
    direction: input.direction ?? result.graph.direction,
  };

  const warnings = iconWarnings(resolutions);
  if (format === 'terraform' && graph.edges.length > 0 && graph.edges.every((e) => e.label !== 'ref')) {
    warnings.push(
      'No references between Terraform resources were found, so edges were inferred in declaration order and may not reflect real dependencies.'
    );
  }
  if (graph.nodes.length > 1 && graph.edges.length === 0) {
    warnings.push('No dependencies between resources were found; the diagram has no edges.');
  }
  const link = buildStudioLink(graph);
  warnings.push(...link.warnings);

  return {
    format,
    detected: !input.format,
    stats: graphStats(graph),
    nodes: graph.nodes.map((n) => ({ id: n.id, icon: n.icon, label: n.label, subtitle: n.subtitle })),
    edges: graph.edges.map((e) => ({ source: e.source, target: e.target, label: e.label })),
    warnings,
    studioUrl: link.studioUrl,
    dsl: serializeXyzDsl(graph).trim(),
    instructions: STUDIO_INSTRUCTIONS,
  };
}

// ---------------------------------------------------------------------------------------------
// render_svg
// ---------------------------------------------------------------------------------------------

export interface RenderSvgInput {
  dsl?: string;
  blueprint?: string;
  studioUrl?: string;
  view?: DiagramGraph['view'];
  theme?: DiagramGraph['theme'];
  background?: 'theme' | 'transparent';
  includeTitle?: boolean;
  watermark?: boolean;
}

export async function renderSvg(input: RenderSvgInput) {
  const sources = (['dsl', 'blueprint', 'studioUrl'] as const).filter((k) => typeof input[k] === 'string' && input[k]!.trim());
  if (sources.length !== 1) {
    throw new ToolError('Provide exactly one of `dsl`, `blueprint` or `studioUrl`.');
  }

  const { result, resolutions, fetchFailures } = await captureIconDiagnostics(async () => {
    const warnings: string[] = [];
    let graph: DiagramGraph;
    if (input.dsl) {
      const parsed = parseXyzDsl(input.dsl);
      if (parsed.errors.length > 0) {
        throw new ToolError('The DSL has errors; fix them (see validate_dsl) before rendering.', { errors: parsed.errors });
      }
      graph = parsed.graph;
    } else if (input.blueprint) {
      const bp = getBlueprintBySlug(input.blueprint.trim());
      if (!bp) throw new ToolError(`Unknown blueprint "${input.blueprint}". Call list_reference_blueprints for valid slugs.`);
      graph = bp.graph;
    } else {
      const raw = input.studioUrl!.trim();
      const hashIdx = raw.indexOf('#');
      const decoded = hashIdx >= 0 ? decodeDiagramFromHash(raw.slice(hashIdx)) : null;
      if (!decoded) throw new ToolError('`studioUrl` must be an xyzicon Studio link containing a `#d=` payload.');
      graph = decoded;
    }

    graph = { ...graph, view: input.view ?? graph.view, theme: input.theme ?? graph.theme };
    const laidOut = hasComputedPositions(graph) ? graph : await computeElkLayout(graph);
    const svg = await renderDiagramToSvg(laidOut, {
      background: input.background ?? 'theme',
      includeTitle: input.includeTitle ?? true,
      watermark: input.watermark ?? false,
    });
    return { svg, graph: laidOut, warnings };
  });

  const warnings = [...result.warnings];
  if (input.dsl) {
    warnings.push(...analyzeDsl(input.dsl, resolutions).warnings);
  } else {
    warnings.push(...iconWarnings(resolutions));
  }
  const failed = new Map<string, string>();
  for (const f of fetchFailures) if (!failed.has(f.id)) failed.set(f.id, f.reason);
  for (const [id, reason] of failed) {
    warnings.push(`Could not load the SVG for "${id}" (${reason}); rendered a placeholder icon.`);
  }

  return {
    title: result.graph.title,
    view: result.graph.view,
    theme: result.graph.theme,
    stats: graphStats(result.graph),
    bytes: Buffer.byteLength(result.svg, 'utf8'),
    warnings,
    svg: result.svg,
  };
}
