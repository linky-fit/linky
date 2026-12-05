"use dom";

import type { DOMProps } from "expo/dom";
import { useEffect, useRef } from "react";
import { renderPdfPages, revokePdfPages } from "../platform/pdfPreview.web";

/** A rasterized page as a JPEG `data:` URI, which crosses to the app. */
export interface PdfPageImage {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}

const dataUriOf = async (objectUrl: string): Promise<string> => {
  const blob = await (await fetch(objectUrl)).blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("read-failed"));
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("read-failed"));
    reader.readAsDataURL(blob);
  });
};

/**
 * pdf.js on the phones, in an invisible web view of the app's own bundle:
 * it rasterizes the decrypted PDF it is handed and hands the pages back.
 * Nothing it renders leaves memory.
 */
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
  // The app's callbacks may be new on every render; the pages are rendered once per PDF.
  const callbacks = useRef({ onPages, onFailed });
  useEffect(() => {
    callbacks.current = { onPages, onFailed };
  });
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const blob = await (await fetch(dataUri)).blob();
      const pages = await renderPdfPages(blob, {
        targetWidth,
        worker: { module: () => import("pdfjs-dist/build/pdf.worker.min.mjs") },
        ...(maxPages === null ? {} : { maxPages }),
      });
      try {
        const images = await Promise.all(
          pages.map(async (page) => ({
            uri: await dataUriOf(page.url),
            width: page.width,
            height: page.height,
          })),
        );
        if (!cancelled) await callbacks.current.onPages(images);
      } finally {
        revokePdfPages(pages);
      }
    })().catch(() => {
      if (!cancelled) void callbacks.current.onFailed();
    });
    return () => {
      cancelled = true;
    };
  }, [dataUri, maxPages, targetWidth]);
  return null;
}
