"use dom";
import type { DOMProps } from "expo/dom";
import { useEffect, useRef } from "react";
import { renderPdfPages } from "../platform/browserMedia.web";
export interface PdfPageImage {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}
export default function PdfPagesDom({
  dataUri,
  maxPages,
  targetWidth,
  onPages,
  onFailed,
}: {
  readonly dataUri: string;
  readonly maxPages: number | null;
  readonly targetWidth: number;
  readonly onPages: (pages: PdfPageImage[]) => Promise<void>;
  readonly onFailed: () => Promise<void>;
  readonly dom?: DOMProps;
}) {
  const cb = useRef({ onPages, onFailed });
  useEffect(() => {
    cb.current = { onPages, onFailed };
  });
  useEffect(() => {
    let cancelled = false;
    const worker = {
      module: () => import("pdfjs-dist/build/pdf.worker.min.mjs"),
    };
    void fetch(dataUri)
      .then((r) => r.blob())
      .then((b) =>
        renderPdfPages(b, {
          targetWidth,
          asDataUri: true,
          worker,
          ...(maxPages === null ? {} : { maxPages }),
        }),
      )
      .then(
        (ps) =>
          !cancelled &&
          void cb.current.onPages(
            ps.map(({ url, width, height }) => ({ uri: url, width, height })),
          ),
        () => !cancelled && void cb.current.onFailed(),
      );
    return () => {
      cancelled = true;
    };
  }, [dataUri, maxPages, targetWidth]);
  return null;
}
