export const MIN_SCALE = 1;
export const MAX_SCALE = 6;
export const DOUBLE_TAP_SCALE = 2.5;
export const DOUBLE_TAP_MS = 300;
export const TAP_MOVE_THRESHOLD_PX = 6;
export const WHEEL_ZOOM_SENSITIVITY = 0.01;

export interface Point {
  x: number;
  y: number;
}
export interface ImageZoomTransform {
  scale: number;
  x: number;
  y: number;
}
export interface GestureStart {
  center: Point;
  distance: number;
  transform: ImageZoomTransform;
}
export interface StageGeometry {
  center: Point;
  half: Point;
}

export const IDENTITY: ImageZoomTransform = { scale: 1, x: 0, y: 0 };
export const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));
export const relativeTo = (p: Point, o: Point): Point => ({
  x: p.x - o.x,
  y: p.y - o.y,
});

export const summarizePointers = (pointers: readonly Point[]) => {
  const [a, b] = pointers;
  if (!a) return { center: { x: 0, y: 0 }, distance: 0 };
  if (!b) return { center: a, distance: 0 };
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(b.x - a.x, b.y - a.y),
  };
};

export const transformAround = (
  start: GestureStart,
  center: Point,
  scale: number,
  half: Point,
): ImageZoomTransform => {
  const r = scale / start.transform.scale;
  const lx = (scale - 1) * half.x;
  const ly = (scale - 1) * half.y;
  return {
    scale,
    x: clamp(center.x - (start.center.x - start.transform.x) * r, -lx, lx),
    y: clamp(center.y - (start.center.y - start.transform.y) * r, -ly, ly),
  };
};
