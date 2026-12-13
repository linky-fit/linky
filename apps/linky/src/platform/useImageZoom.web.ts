import React from "react";
import {
  clamp,
  DOUBLE_TAP_MS,
  DOUBLE_TAP_SCALE,
  IDENTITY,
  MAX_SCALE,
  MIN_SCALE,
  relativeTo,
  summarizePointers,
  TAP_MOVE_THRESHOLD_PX,
  transformAround,
  WHEEL_ZOOM_SENSITIVITY,
  type GestureStart,
  type ImageZoomTransform,
  type Point,
  type StageGeometry,
} from "./imageZoomMath";

export type { ImageZoomTransform };

const geomOf = (el: HTMLElement): StageGeometry => {
  const r = el.getBoundingClientRect();
  return {
    center: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
    half: { x: r.width / 2, y: r.height / 2 },
  };
};

export const useImageZoom = (
  stageRef: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
) => {
  const [transform, setTransformState] = React.useState(IDENTITY);
  const [isGesturing, setIsGesturing] = React.useState(false);
  const state = React.useRef<{
    t: ImageZoomTransform;
    g: StageGeometry | null;
    pts: Map<number, Point>;
    gest: GestureStart | null;
    suppressClick: boolean;
    lastTap: number;
  }>({
    t: IDENTITY,
    g: null,
    pts: new Map(),
    gest: null,
    suppressClick: false,
    lastTap: 0,
  });

  const setTransform = React.useCallback((next: ImageZoomTransform) => {
    state.current.t = next;
    setTransformState(next);
  }, []);

  const relPts = (g: StageGeometry) =>
    Array.from(state.current.pts.values(), (p) => relativeTo(p, g.center));
  const begin = (g: StageGeometry) => {
    state.current.gest = {
      ...summarizePointers(relPts(g)),
      transform: state.current.t,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = state.current;
    const g = (s.g ??= geomOf(e.currentTarget));
    if (s.pts.size === 0) {
      s.suppressClick = false;
      setIsGesturing(true);
    }
    s.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // jsdom
    }
    begin(g);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (!s.gest || !s.g || !s.pts.has(e.pointerId)) return;
    s.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = relPts(s.g);
    const { center, distance } = summarizePointers(pts);
    if (
      !s.suppressClick &&
      Math.hypot(center.x - s.gest.center.x, center.y - s.gest.center.y) >
        TAP_MOVE_THRESHOLD_PX
    )
      s.suppressClick = true;
    const scale =
      pts.length > 1 && s.gest.distance > 0
        ? clamp(
            (s.gest.transform.scale * distance) / s.gest.distance,
            MIN_SCALE,
            MAX_SCALE,
          )
        : s.gest.transform.scale;
    if (pts.length === 1 && (scale === 1 || !s.suppressClick)) return;
    setTransform(transformAround(s.gest, center, scale, s.g.half));
  };

  const onPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (!s.pts.delete(e.pointerId)) return;
    const g = s.g;
    if (s.pts.size > 0) return void (g && begin(g));
    s.gest = null;
    s.g = null;
    setIsGesturing(false);
    if (e.type === "pointercancel" || s.suppressClick)
      return void (s.lastTap = 0);
    const now = performance.now();
    if (now - s.lastTap > DOUBLE_TAP_MS) return void (s.lastTap = now);
    s.lastTap = 0;
    s.suppressClick = true;
    if (s.t.scale > 1 || !g) return setTransform(IDENTITY);
    const c = relativeTo({ x: e.clientX, y: e.clientY }, g.center);
    setTransform(
      transformAround(
        { center: c, distance: 0, transform: IDENTITY },
        c,
        DOUBLE_TAP_SCALE,
        g.half,
      ),
    );
  };

  React.useEffect(() => {
    const stage = stageRef.current;
    if (!enabled || !stage) return;
    stage.style.touchAction = "none";
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const g = geomOf(stage);
      const cur = state.current.t;
      const c = relativeTo({ x: e.clientX, y: e.clientY }, g.center);
      setTransform(
        transformAround(
          { center: c, distance: 0, transform: cur },
          c,
          clamp(
            cur.scale * Math.exp(-e.deltaY * WHEEL_ZOOM_SENSITIVITY),
            MIN_SCALE,
            MAX_SCALE,
          ),
          g.half,
        ),
      );
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [enabled, setTransform, stageRef]);

  return {
    handlers: {
      onClickCapture: (e: React.MouseEvent<HTMLDivElement>) => {
        if (!state.current.suppressClick) return;
        state.current.suppressClick = false;
        e.stopPropagation();
      },
      onPointerCancel: onPointerEnd,
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
    },
    isGesturing,
    transform,
    isZoomed: transform.scale > 1,
    reset: React.useCallback(() => {
      state.current.pts.clear();
      state.current.gest = null;
      state.current.g = null;
      setTransform(IDENTITY);
      setIsGesturing(false);
    }, [setTransform]),
  };
};
