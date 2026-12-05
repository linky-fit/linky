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

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const relativeTo = (point: Point, origin: Point): Point => ({
  x: point.x - origin.x,
  y: point.y - origin.y,
});

export const summarizePointers = (
  pointers: readonly Point[],
): { center: Point; distance: number } => {
  const [first, second] = pointers;
  if (!first) return { center: { x: 0, y: 0 }, distance: 0 };
  if (!second) return { center: first, distance: 0 };
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(second.x - first.x, second.y - first.y),
  };
};

// Scales from `start` so the image point under `center` stays under it, then
// keeps the image from being pushed fully out of the stage.
export const transformAround = (
  start: GestureStart,
  center: Point,
  scale: number,
  half: Point,
): ImageZoomTransform => {
  const ratio = scale / start.transform.scale;
  const limitX = (scale - 1) * half.x;
  const limitY = (scale - 1) * half.y;
  return {
    scale,
    x: clamp(
      center.x - (start.center.x - start.transform.x) * ratio,
      -limitX,
      limitX,
    ),
    y: clamp(
      center.y - (start.center.y - start.transform.y) * ratio,
      -limitY,
      limitY,
    ),
  };
};
