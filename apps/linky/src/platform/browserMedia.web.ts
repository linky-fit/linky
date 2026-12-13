import { asNonEmptyString, readField } from "@linky-fit/linky-core/utils";
import type { PDFWorker } from "pdfjs-dist";
import React from "react";
import * as P from "./platformShared";
export {
  downloadBlobInBrowser as downloadFileInBrowser,
  type ImageZoomTransform,
} from "./platformShared";
export const pickFiles = ({
  accept,
  multiple = false,
}: {
  accept: string;
  multiple?: boolean;
}): Promise<File[]> =>
  new Promise((resolve) => {
    const input = Object.assign(document.createElement("input"), {
      type: "file",
      accept,
      multiple,
    });
    Object.assign(input.style, {
      position: "fixed",
      width: "1px",
      height: "1px",
      opacity: "0",
      pointerEvents: "none",
    });
    const finish = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () =>
      finish(Array.from(input.files ?? [])),
    );
    input.addEventListener("cancel", () => finish([]));
    document.body.append(input);
    input.click();
  });
export interface RenderedPdfPage {
  height: number;
  url: string;
  width: number;
}
type PdfWorker =
  | { readonly src: string }
  | { readonly port: () => Worker }
  | { readonly module: () => Promise<object> };
let portWorker: PDFWorker | null = null;
export const renderPdfPages = async (
  blob: Blob,
  options: {
    maxPages?: number;
    targetWidth: number;
    worker: PdfWorker;
    asDataUri?: boolean;
  },
): Promise<RenderedPdfPage[]> => {
  const pdfjs = await import("pdfjs-dist");
  let worker: PDFWorker | null = null;
  if ("port" in options.worker)
    worker = portWorker ??= pdfjs.PDFWorker.create({
      port: options.worker.port(),
    });
  else if ("src" in options.worker)
    pdfjs.GlobalWorkerOptions.workerSrc = options.worker.src;
  else if (!Reflect.has(globalThis, "pdfjsWorker"))
    Reflect.set(globalThis, "pdfjsWorker", await options.worker.module());
  const data = new Uint8Array(await blob.arrayBuffer());
  const task = pdfjs.getDocument(worker ? { data, worker } : { data });
  const pages: RenderedPdfPage[] = [];
  try {
    const doc = await task.promise;
    const count = Math.min(doc.numPages, options.maxPages ?? 30);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let i = 1; i <= count; i += 1) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      if (
        !(base.width > 0) ||
        !(base.height > 0) ||
        base.height / base.width > 8
      )
        throw new Error("pdf-page-geometry-unsupported");
      const reqScale = (options.targetWidth * dpr) / base.width;
      const px = base.width * base.height * reqScale * reqScale;
      const viewport = page.getViewport({
        scale: px > 4e6 ? reqScale * Math.sqrt(4e6 / px) : reqScale,
      });
      const canvas = Object.assign(window.document.createElement("canvas"), {
        width: Math.ceil(viewport.width),
        height: Math.ceil(viewport.height),
      });
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("pdf-canvas-unavailable");
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const url = options.asDataUri
        ? canvas.toDataURL("image/jpeg", 0.85)
        : await new Promise<string>((res, rej) =>
            canvas.toBlob(
              (b) =>
                b
                  ? res(URL.createObjectURL(b))
                  : rej(new Error("pdf-page-encode-failed")),
              "image/jpeg",
              0.85,
            ),
          );
      pages.push({ height: canvas.height, url, width: canvas.width });
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return pages;
};
export const revokePdfPages = (pages: readonly RenderedPdfPage[]): void => {
  for (const p of pages) URL.revokeObjectURL(p.url);
};
const RES = { height: { ideal: 720 }, width: { ideal: 1280 } };
export const buildQrCameraConstraintCandidates = (deviceId: string | null) => [
  ...(deviceId
    ? [
        {
          constraints: {
            audio: false,
            video: { ...RES, deviceId: { exact: deviceId } },
          },
          strategy: "device-exact" as const,
        },
      ]
    : []),
  {
    constraints: {
      audio: false,
      video: { ...RES, facingMode: { exact: "environment" } },
    },
    strategy: "rear-exact" as const,
  },
  {
    constraints: {
      audio: false,
      video: { ...RES, facingMode: { ideal: "environment" } },
    },
    strategy: "rear-ideal" as const,
  },
  {
    constraints: { audio: false, video: RES },
    strategy: "any-camera" as const,
  },
];
const num = (src: unknown, k: string) => {
  const v = readField(src, k);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
export const configureQrCameraTrack = async (track: {
  applyConstraints(c?: MediaTrackConstraints): Promise<void>;
  getCapabilities(): unknown;
  getSettings(): unknown;
  readonly label: string;
}): Promise<Record<string, unknown>> => {
  const caps = P.tryOr(() => track.getCapabilities(), null);
  const raw =
    typeof caps === "object" && caps ? Reflect.get(caps, "focusMode") : null;
  const supportedFocusModes = Array.isArray(raw)
    ? raw.filter((m: unknown): m is string => typeof m === "string")
    : [];
  let continuousFocusRequested = false;
  if (supportedFocusModes.includes("continuous")) {
    const c: MediaTrackConstraintSet & { focusMode?: string } = {
      focusMode: "continuous",
    };
    continuousFocusRequested = await track
      .applyConstraints({ advanced: [c] })
      .then(
        () => true,
        () => false,
      );
  }
  const settings = P.tryOr(() => track.getSettings(), null);
  return {
    continuousFocusRequested,
    deviceId: asNonEmptyString(readField(settings, "deviceId")),
    facingMode: asNonEmptyString(readField(settings, "facingMode")),
    focusMode: asNonEmptyString(readField(settings, "focusMode")),
    frameRate: num(settings, "frameRate"),
    height: num(settings, "height"),
    label: track.label || null,
    supportedFocusModes,
    width: num(settings, "width"),
  };
};
const geomOf = (el: HTMLElement): P.StageGeometry => {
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
  const [transform, setTransformState] = React.useState(P.IDENTITY);
  const [isGesturing, setIsGesturing] = React.useState(false);
  const state = React.useRef<{
    t: P.ImageZoomTransform;
    g: P.StageGeometry | null;
    pts: Map<number, P.Point>;
    gest: P.GestureStart | null;
    suppressClick: boolean;
    lastTap: number;
  }>({
    t: P.IDENTITY,
    g: null,
    pts: new Map(),
    gest: null,
    suppressClick: false,
    lastTap: 0,
  });
  const setTransform = React.useCallback((next: P.ImageZoomTransform) => {
    state.current.t = next;
    setTransformState(next);
  }, []);
  const relPts = (g: P.StageGeometry) =>
    Array.from(state.current.pts.values(), (p) => P.relativeTo(p, g.center));
  const begin = (g: P.StageGeometry) => {
    state.current.gest = {
      ...P.summarizePointers(relPts(g)),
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
    P.tryOr(() => e.currentTarget.setPointerCapture(e.pointerId), undefined);
    begin(g);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (!s.gest || !s.g || !s.pts.has(e.pointerId)) return;
    s.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = relPts(s.g);
    const { center, distance } = P.summarizePointers(pts);
    if (
      !s.suppressClick &&
      Math.hypot(center.x - s.gest.center.x, center.y - s.gest.center.y) >
        P.TAP_MOVE_THRESHOLD_PX
    )
      s.suppressClick = true;
    const scale =
      pts.length > 1 && s.gest.distance > 0
        ? P.clamp(
            (s.gest.transform.scale * distance) / s.gest.distance,
            P.MIN_SCALE,
            P.MAX_SCALE,
          )
        : s.gest.transform.scale;
    if (pts.length === 1 && (scale === 1 || !s.suppressClick)) return;
    setTransform(P.transformAround(s.gest, center, scale, s.g.half));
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
    if (now - s.lastTap > P.DOUBLE_TAP_MS) return void (s.lastTap = now);
    s.lastTap = 0;
    s.suppressClick = true;
    if (s.t.scale > 1 || !g) return setTransform(P.IDENTITY);
    const c = P.relativeTo({ x: e.clientX, y: e.clientY }, g.center);
    setTransform(
      P.transformAround(
        { center: c, distance: 0, transform: P.IDENTITY },
        c,
        P.DOUBLE_TAP_SCALE,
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
      const c = P.relativeTo({ x: e.clientX, y: e.clientY }, g.center);
      setTransform(
        P.transformAround(
          { center: c, distance: 0, transform: cur },
          c,
          P.clamp(
            cur.scale * Math.exp(-e.deltaY * P.WHEEL_ZOOM_SENSITIVITY),
            P.MIN_SCALE,
            P.MAX_SCALE,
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
      setTransform(P.IDENTITY);
      setIsGesturing(false);
    }, [setTransform]),
  };
};
