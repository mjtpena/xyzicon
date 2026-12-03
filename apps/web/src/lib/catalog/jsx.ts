const SVG_JSX_ATTR_MAP: Record<string, string> = {
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-opacity': 'strokeOpacity',
  'fill-rule': 'fillRule',
  'fill-opacity': 'fillOpacity',
  'clip-path': 'clipPath',
  'clip-rule': 'clipRule',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  'font-family': 'fontFamily',
  'font-size': 'fontSize',
  'font-weight': 'fontWeight',
  'text-anchor': 'textAnchor',
  'xmlns:xlink': 'xmlnsXlink',
  'xlink:href': 'xlinkHref',
  class: 'className',
};

/**
 * Converts a raw SVG string into a valid React/TSX component snippet with camelCased SVG attributes.
 */
export function svgToReactJsx(componentName: string, svg: string): string {
  let body = svg.trim().replace('<svg ', '<svg {...props} ');
  for (const [k, v] of Object.entries(SVG_JSX_ATTR_MAP)) {
    body = body.replace(new RegExp(`\\b${k}=`, 'g'), `${v}=`);
  }
  return `export function ${componentName}(props: React.SVGProps<SVGSVGElement>) {\n  return (\n    ${body}\n  );\n}\n`;
}
