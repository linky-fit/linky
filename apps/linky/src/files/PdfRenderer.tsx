import { useEffect } from "react";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import {
  renderPdfPages,
  revokePdfPages,
  type RenderedPdfPage,
} from "../platform/pdfPreview.web";

export interface PdfRendererProps {
  /** The decrypted PDF. */
  readonly dataUri: string;
  readonly maxPages?: number | undefined;
  /** The width in CSS pixels the pages are shown at. */
  readonly targetWidth: number;
  readonly onRendered: (pages: ReadonlyArray<RenderedPdfPage>) => void;
  readonly onFailed: () => void;
}

// Metro bundles the worker it finds in this pattern, as it bundles Evolu's.
const startWorker = () =>
  new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module" });

/** Rasterizes the PDF's pages with pdf.js, as the Vite app does; the pages live until it unmounts. */
export function PdfRenderer({
  dataUri,
  maxPages,
  targetWidth,
  onRendered,
  onFailed,
}: PdfRendererProps) {
  const callbacks = useLatest({ onRendered, onFailed });
  useEffect(() => {
    let cancelled = false;
    let rendered: RenderedPdfPage[] = [];
    void fetch(dataUri)
      .then((response) => response.blob())
      .then((blob) =>
        renderPdfPages(blob, {
          targetWidth,
          worker: { port: startWorker },
          ...(maxPages === undefined ? {} : { maxPages }),
        }),
      )
      .then(
        (pages) => {
          rendered = pages;
          if (cancelled) revokePdfPages(pages);
          else callbacks.current.onRendered(pages);
        },
        () => {
          if (!cancelled) callbacks.current.onFailed();
        },
      );
    return () => {
      cancelled = true;
      revokePdfPages(rendered);
    };
  }, [callbacks, dataUri, maxPages, targetWidth]);
  return null;
}
