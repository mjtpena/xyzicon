/**
 * Single bridge to the web app's source. These modules are bundled into dist/ at build time
 * (scripts/build.mjs); their `../catalog` import is redirected to ./catalog.ts. Do not copy them here.
 */
export { parseXyzDsl, serializeXyzDsl } from '../../../apps/web/src/lib/dsl/parser';
export { importIacToDiagram, detectIacFormat, type IacFormat } from '../../../apps/web/src/lib/dsl/iac-importer';
export { renderDiagramToSvg } from '../../../apps/web/src/lib/exporters/svg';
export { computeElkLayout } from '../../../apps/web/src/lib/layout/elk';
export {
  encodeDiagramToHash,
  decodeDiagramFromHash,
  hasComputedPositions,
  sanitizeHexColor,
} from '../../../apps/web/src/lib/url-state/codec';
export { BLUEPRINTS, getBlueprintBySlug, type BlueprintEntry } from '../../../apps/web/src/data/blueprints/index';
export { VENDOR_META } from '../../../apps/web/src/lib/catalog/types';
export type {
  DiagramGraph,
  DiagramGroup,
  DiagramNode,
  DiagramEdge,
  DiagramTheme,
  DiagramView,
  LayoutDirection,
  PulseColor,
} from '../../../apps/web/src/lib/studio/types';
