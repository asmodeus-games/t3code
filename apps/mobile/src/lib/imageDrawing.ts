import {
  addStrokePoint,
  type AnnotationPoint,
  type AnnotationRect,
  dragBounds,
  type DraggedKind,
  draggedPath,
  openStrokePath,
  startStroke,
  strokeBounds,
  type StrokeGeometry,
} from "@t3tools/shared/imageAnnotation";

export type DrawingTool = "draw" | DraggedKind | "erase";

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Where the image sits on screen: image pixel `p` shows at `x + p * scale`. */
export interface ImageView extends AnnotationPoint {
  readonly scale: number;
}

/** One finished mark, in image pixels. */
export interface ImageMark {
  readonly id: number;
  readonly kind: Exclude<DrawingTool, "erase">;
  readonly color: string;
  readonly width: number;
  readonly path: string;
  readonly bounds: AnnotationRect;
  /** The ends of an arrow or line, which its bounds say too little about. */
  readonly ends?: readonly [AnnotationPoint, AnnotationPoint];
}

/** The mark under the finger. */
export interface LiveMark {
  readonly kind: ImageMark["kind"];
  readonly color: string;
  readonly width: number;
  readonly geometry: StrokeGeometry;
  readonly closedPaths: string[];
  readonly to: AnnotationPoint;
}

const MAX_ZOOM = 8;
const STROKE_SCREEN_WIDTH = 4;
/** How far beside a thin mark a fingertip still hits it. */
const ERASE_SCREEN_REACH = 16;

const distance = (a: AnnotationPoint, b: AnnotationPoint) => Math.hypot(a.x - b.x, a.y - b.y);

/** The whole image, centred. Small images keep their size. */
export function fitImage(image: Size, screen: Size): ImageView {
  const scale = Math.min(1, screen.width / image.width, screen.height / image.height);
  return {
    scale,
    x: (screen.width - image.width * scale) / 2,
    y: (screen.height - image.height * scale) / 2,
  };
}

function settleAxis(offset: number, shown: number, screen: number): number {
  if (shown <= screen) return (screen - shown) / 2;
  return Math.max(screen - shown, Math.min(0, offset));
}

/** Moves and zooms with two fingers, from where they were to where they are now. */
export function pinchImage(
  view: ImageView,
  from: readonly [AnnotationPoint, AnnotationPoint],
  to: readonly [AnnotationPoint, AnnotationPoint],
  image: Size,
  screen: Size,
): ImageView {
  const fit = fitImage(image, screen).scale;
  const spread = distance(...from);
  const factor = spread > 0 ? distance(...to) / spread : 1;
  const scale = Math.max(fit, Math.min(fit * MAX_ZOOM, view.scale * factor));
  const before = { x: (from[0].x + from[1].x) / 2, y: (from[0].y + from[1].y) / 2 };
  const after = { x: (to[0].x + to[1].x) / 2, y: (to[0].y + to[1].y) / 2 };
  return {
    scale,
    x: settleAxis(
      after.x - ((before.x - view.x) / view.scale) * scale,
      image.width * scale,
      screen.width,
    ),
    y: settleAxis(
      after.y - ((before.y - view.y) / view.scale) * scale,
      image.height * scale,
      screen.height,
    ),
  };
}

export function toImagePoint(point: AnnotationPoint, view: ImageView): AnnotationPoint {
  return {
    x: Math.round(((point.x - view.x) / view.scale) * 10) / 10,
    y: Math.round(((point.y - view.y) / view.scale) * 10) / 10,
  };
}

export function startMark(
  kind: ImageMark["kind"],
  at: AnnotationPoint,
  color: string,
  view: ImageView,
): LiveMark {
  return {
    kind,
    color,
    width: STROKE_SCREEN_WIDTH / view.scale,
    geometry: startStroke(at),
    closedPaths: [],
    to: at,
  };
}

export function moveMark(mark: LiveMark, to: AnnotationPoint): LiveMark {
  if (mark.kind === "draw") {
    const closed = addStrokePoint(mark.geometry, to);
    if (closed) mark.closedPaths.push(closed);
  }
  return { ...mark, to };
}

/** What the mark looks like now, or `null` while it is too small to see. */
export function markPath(mark: LiveMark, image: Size): string | null {
  if (mark.kind !== "draw")
    return draggedPath(mark.kind, mark.geometry.points[0]!, mark.to, mark.width, image, false);
  if (mark.geometry.points.length < 2) return null;
  return [...mark.closedPaths, openStrokePath(mark.geometry)].join(" ");
}

export function finishMark(mark: LiveMark, image: Size, id: number): ImageMark | null {
  const path = markPath(mark, image);
  if (path === null) return null;
  const from = mark.geometry.points[0]!;
  const { kind, color, width } = mark;
  return {
    id,
    kind,
    color,
    width,
    path,
    bounds:
      kind === "draw"
        ? strokeBounds(mark.geometry, width)
        : dragBounds(from, mark.to, image, false),
    ...(kind === "arrow" || kind === "line" ? { ends: [from, mark.to] as const } : {}),
  };
}

function distanceToLine(
  point: AnnotationPoint,
  [from, to]: readonly [AnnotationPoint, AnnotationPoint],
): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = dx * dx + dy * dy;
  const along =
    length === 0
      ? 0
      : Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / length));
  return distance(point, { x: from.x + dx * along, y: from.y + dy * along });
}

/** Removes the newest mark under the finger; the same list when there is none. */
export function eraseMark(
  marks: readonly ImageMark[],
  at: AnnotationPoint,
  view: ImageView,
): readonly ImageMark[] {
  const reach = ERASE_SCREEN_REACH / view.scale;
  const hits = (mark: ImageMark) =>
    mark.ends
      ? distanceToLine(at, mark.ends) <= reach
      : at.x >= mark.bounds.x - reach &&
        at.x <= mark.bounds.x + mark.bounds.width + reach &&
        at.y >= mark.bounds.y - reach &&
        at.y <= mark.bounds.y + mark.bounds.height + reach;
  // Something drawn inside a box or circle goes before the shape around it.
  const around = (mark: ImageMark) => mark.kind === "box" || mark.kind === "circle";
  const hit =
    marks.findLast((mark) => !around(mark) && hits(mark)) ??
    marks.findLast((mark) => around(mark) && hits(mark));
  return hit ? marks.filter((mark) => mark !== hit) : marks;
}

/** JPEG stays JPEG; everything else becomes PNG, so sharp screenshots stay sharp. */
export function drawnImageFile(name: string, mimeType: string) {
  if (mimeType === "image/jpeg") return { name, mimeType };
  const dot = name.lastIndexOf(".");
  return { name: `${dot > 0 ? name.slice(0, dot) : name}.png`, mimeType: "image/png" };
}
