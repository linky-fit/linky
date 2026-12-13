"use dom";

import type { DOMProps } from "expo/dom";
import { useEffect, useRef } from "react";
import { renderPdfPages } from "../platform/pdfPreview.web";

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
    void fetch(dataUri)
      .then((r) => r.blob())
      .then((blob) =>
        renderPdfPages(blob, {
          targetWidth,
          asDataUri: true,
          worker: {
            module: () => import("pdfjs-dist/build/pdf.worker.min.mjs"),
          },
          ...(maxPages === null ? {} : { maxPages }),
        }),
      )
      .then(
        (pages) => {
          if (!cancelled)
            void cb.current.onPages(
              pages.map((p) => ({
                uri: p.url,
                width: p.width,
                height: p.height,
              })),
            );
        },
        () => {
          if (!cancelled) void cb.current.onFailed();
        },
      );
    return () => {
      cancelled = true;
    };
  }, [dataUri, maxPages, targetWidth]);
  return null;
}
