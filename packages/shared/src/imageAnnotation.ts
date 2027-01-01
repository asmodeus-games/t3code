// Geometry of the marks drawn on an image, in the image's own pixels. The web and phone apps share it.
// Same stroke geometry as apps/desktop/src/preview/AnnotationStroke.ts: the preview preload bundle
// must stay self-contained, so the browser Draw tool keeps its own copy.

export interface AnnotationPoint {
  readonly x: number;
  readonly y: number;
}

export interface AnnotationRect extends AnnotationPoint {
  readonly width: number;
  readonly height: number;
}

/** Shapes a drag stretches between its start and end. */
export type DraggedKind = "arrow" | "line" | "box" | "circle";

// Setting a path's `d` makes Chromium parse the whole string again, so a long
// stroke is drawn as a run of paths and only the last one is rewritten per move.
const STROKE_SEGMENTS_PER_PATH = 100;

export interface StrokeGeometry {
  readonly points: AnnotationPoint[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  // The curve through the newest point is still open: where it ends depends on
  // the point after it. This holds only the settled segments of the last path.
  openPath: string;
  openSegments: number;
}

export function startStroke(point: AnnotationPoint): StrokeGeometry {
  return {
    points: [point],
    minX: point.x,
    minY: point.y,
    maxX: point.x,
    maxY: point.y,
    openPath: `M ${point.x} ${point.y}`,
    openSegments: 0,
  };
}

// Returns the final `d` of the path this point filled, if it filled one.
export function addStrokePoint(geometry: StrokeGeometry, point: AnnotationPoint): string | null {
  const previous = geometry.points[geometry.points.length - 1]!;
  let closedPath: string | null = null;
  if (geometry.points.length > 1) {
    const midX = (previous.x + point.x) / 2;
    const midY = (previous.y + point.y) / 2;
    geometry.openPath += ` Q ${previous.x} ${previous.y} ${midX} ${midY}`;
    geometry.openSegments += 1;
    if (geometry.openSegments === STROKE_SEGMENTS_PER_PATH) {
      closedPath = geometry.openPath;
      geometry.openPath = `M ${midX} ${midY}`;
      geometry.openSegments = 0;
    }
  }
  geometry.points.push(point);
  geometry.minX = Math.min(geometry.minX, point.x);
  geometry.minY = Math.min(geometry.minY, point.y);
  geometry.maxX = Math.max(geometry.maxX, point.x);
  geometry.maxY = Math.max(geometry.maxY, point.y);
  return closedPath;
}

export function openStrokePath(geometry: StrokeGeometry): string {
  const last = geometry.points[geometry.points.length - 1]!;
  return `${geometry.openPath} L ${last.x} ${last.y}`;
}

export function strokeBounds(geometry: StrokeGeometry, width: number): AnnotationRect {
  const padding = width + 3;
  const left = geometry.minX - padding;
  const top = geometry.minY - padding;
  const right = geometry.maxX + padding;
  const bottom = geometry.maxY + padding;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function arrowPath(
  from: AnnotationPoint,
  to: AnnotationPoint,
  width: number,
  image: { width: number; height: number },
) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const fraction = Math.min(
    1,
    dx === 0 ? 1 : ((dx > 0 ? image.width : 0) - from.x) / dx,
    dy === 0 ? 1 : ((dy > 0 ? image.height : 0) - from.y) / dy,
  );
  const length = Math.hypot(dx, dy) * fraction;
  if (length < width) return null;
  const tip = { x: from.x + dx * fraction, y: from.y + dy * fraction };
  const angle = Math.atan2(dy, dx);
  const head = Math.min(width * 4.5, length * 0.65);
  const headPoint = (angle: number) => ({
    x: tip.x - head * Math.cos(angle),
    y: tip.y - head * Math.sin(angle),
  });
  const left = headPoint(angle - Math.PI / 7);
  const right = headPoint(angle + Math.PI / 7);
  return `M ${from.x} ${from.y} L ${tip.x} ${tip.y} M ${left.x} ${left.y} L ${tip.x} ${tip.y} L ${right.x} ${right.y}`;
}

export function dragBounds(
  from: AnnotationPoint,
  to: AnnotationPoint,
  image: { width: number; height: number },
  equalSides: boolean,
): AnnotationRect {
  const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));
  let width = Math.abs(clamp(to.x, image.width) - from.x);
  let height = Math.abs(clamp(to.y, image.height) - from.y);
  if (equalSides) {
    // The larger side leads, up to the image's nearest edge in the drag's direction.
    const side = Math.min(
      Math.max(width, height),
      to.x < from.x ? from.x : image.width - from.x,
      to.y < from.y ? from.y : image.height - from.y,
    );
    width = side;
    height = side;
  }
  return {
    x: to.x < from.x ? from.x - width : from.x,
    y: to.y < from.y ? from.y - height : from.y,
    width,
    height,
  };
}

/** The path a drag draws, or `null` while it is too small to see. */
export function draggedPath(
  kind: DraggedKind,
  from: AnnotationPoint,
  to: AnnotationPoint,
  strokeWidth: number,
  image: { width: number; height: number },
  equalSides: boolean,
): string | null {
  if (kind === "arrow") return arrowPath(from, to, strokeWidth, image);
  if (kind === "line") {
    return Math.hypot(to.x - from.x, to.y - from.y) < strokeWidth
      ? null
      : `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }
  const { x, y, width, height } = dragBounds(from, to, image, equalSides);
  if (Math.hypot(width, height) < strokeWidth) return null;
  if (kind === "box") return `M ${x} ${y} h ${width} v ${height} h ${-width} Z`;
  const rx = width / 2;
  const ry = height / 2;
  return `M ${x} ${y + ry} a ${rx} ${ry} 0 1 0 ${width} 0 a ${rx} ${ry} 0 1 0 ${-width} 0 Z`;
}
