import { useEffect } from "react";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import {
  renderPdfPages,
  revokePdfPages,
  type RenderedPdfPage,
} from "../platform/pdfPreview.web";

export interface PdfRendererProps {
  readonly dataUri: string;
  readonly maxPages?: number | undefined;
  readonly targetWidth: number;
  readonly onRendered: (pages: ReadonlyArray<RenderedPdfPage>) => void;
  readonly onFailed: () => void;
}

const startWorker = () =>
  new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module" });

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
      .then((r) => r.blob())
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
