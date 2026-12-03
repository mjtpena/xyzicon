/**
 * True 2D <-> 30° Isometric Projection Math for XYZ Architecture Studio.
 *
 * Uses classic dimetric/isometric projection:
 *   isoX = (x - y) * cos(30°)
 *   isoY = (x + y) * sin(30°)
 */

export const COS30 = Math.cos(Math.PI / 6); // 0.8660254
export const SIN30 = Math.sin(Math.PI / 6); // 0.5

export interface Point2D {
  x: number;
  y: number;
}

export function projectIso(x: number, y: number, z = 0): Point2D {
  return {
    x: (x - y) * COS30,
    y: (x + y) * SIN30 - z,
  };
}

export function unprojectIso(isoX: number, isoY: number): Point2D {
  const a = isoX / COS30; // x - y
  const b = isoY / SIN30; // x + y
  return {
    x: (a + b) / 2,
    y: (b - a) / 2,
  };
}

export interface IsoPlinthGeometry {
  top: string;
  left: string;
  right: string;
  shadow: string;
  centerTop: Point2D;
}

/**
 * Generates an extruded 3D isometric tile pedestal (plinth) centered at 2D world coords (cx, cy).
 */
export function buildIsoPlinth(
  cx: number,
  cy: number,
  halfW = 46,
  halfH = 46,
  depth = 16
): IsoPlinthGeometry {
  const pTop = projectIso(cx - halfW, cy - halfH, depth);
  const pRight = projectIso(cx + halfW, cy - halfH, depth);
  const pBottom = projectIso(cx + halfW, cy + halfH, depth);
  const pLeft = projectIso(cx - halfW, cy + halfH, depth);

  const bRight = projectIso(cx + halfW, cy - halfH, 0);
  const bBottom = projectIso(cx + halfW, cy + halfH, 0);
  const bLeft = projectIso(cx - halfW, cy + halfH, 0);

  const sTop = projectIso(cx - halfW + 4, cy - halfH + 4, -8);
  const sRight = projectIso(cx + halfW + 4, cy - halfH + 4, -8);
  const sBottom = projectIso(cx + halfW + 4, cy + halfH + 4, -8);
  const sLeft = projectIso(cx - halfW + 4, cy + halfH + 4, -8);

  const pts = (arr: Point2D[]) => arr.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return {
    top: pts([pTop, pRight, pBottom, pLeft]),
    left: pts([pLeft, pBottom, bBottom, bLeft]),
    right: pts([pBottom, pRight, bRight, bBottom]),
    shadow: pts([sTop, sRight, sBottom, sLeft]),
    centerTop: projectIso(cx, cy, depth),
  };
}

/**
 * Projects a 2D axis-aligned rectangle (e.g. VPC / VNet boundary group) into an isometric floor plate.
 */
export function buildIsoFloorPlate(x: number, y: number, w: number, h: number, depth = 8) {
  const t1 = projectIso(x, y, 0);
  const t2 = projectIso(x + w, y, 0);
  const t3 = projectIso(x + w, y + h, 0);
  const t4 = projectIso(x, y + h, 0);

  const b2 = projectIso(x + w, y, -depth);
  const b3 = projectIso(x + w, y + h, -depth);
  const b4 = projectIso(x, y + h, -depth);

  const pts = (arr: Point2D[]) => arr.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return {
    top: pts([t1, t2, t3, t4]),
    left: pts([t4, t3, b3, b4]),
    right: pts([t3, t2, b2, b3]),
    labelAnchor: projectIso(x + 18, y + 18, 2),
  };
}

/**
 * Generates an orthogonal routed path between two 2D centers, optionally projected into 3D isometric space.
 */
export function buildRoutedEdgePoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  isometric: boolean,
  z = 12
): Point2D[] {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let worldPts: Point2D[];
  if (Math.abs(dx) >= Math.abs(dy)) {
    const midX = x1 + dx * 0.5;
    worldPts = [
      { x: x1, y: y1 },
      { x: midX, y: y1 },
      { x: midX, y: y2 },
      { x: x2, y: y2 },
    ];
  } else {
    const midY = y1 + dy * 0.5;
    worldPts = [
      { x: x1, y: y1 },
      { x: x1, y: midY },
      { x: x2, y: midY },
      { x: x2, y: y2 },
    ];
  }
  return isometric ? worldPts.map((p) => projectIso(p.x, p.y, z)) : worldPts;
}

export function pointsToSvgPath(pts: Point2D[]): string {
  if (pts.length === 0) return '';
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
}

/**
 * Samples a point at normalized progress t in [0, 1] along a polyline (used for 60fps Canvas & SVG packet pulses).
 */
export function samplePolyline(pts: Point2D[], t: number): Point2D {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return pts[0];
  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segLens.push(d);
    total += d;
  }
  if (total === 0) return pts[0];
  if (t === 0) return pts[0];
  if (t === 1) return pts[pts.length - 1];
  let dist = (((t % 1) + 1) % 1) * total;
  for (let i = 0; i < segLens.length; i++) {
    if (dist <= segLens[i] || i === segLens.length - 1) {
      const localT = segLens[i] === 0 ? 0 : dist / segLens[i];
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * localT,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * localT,
      };
    }
    dist -= segLens[i];
  }
  return pts[pts.length - 1];
}
