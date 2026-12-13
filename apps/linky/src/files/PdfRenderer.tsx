import { useLatest } from "@linky-fit/linky-core/react/misc";
import { useEffect } from "react";
import * as Brows from "../platform/browserMedia.web";
export interface PdfRendererProps {
  readonly dataUri: string;
  readonly maxPages?: number | undefined;
  readonly targetWidth: number;
  readonly onRendered: (pages: ReadonlyArray<Brows.RenderedPdfPage>) => void;
  readonly onFailed: () => void;
}
const port = () =>
  new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module" });
export function PdfRenderer({
  dataUri,
  maxPages,
  targetWidth,
  onRendered,
  onFailed,
}: PdfRendererProps) {
  const cb = useLatest({ onRendered, onFailed });
  useEffect(() => {
    let cancelled = false;
    let rendered: Brows.RenderedPdfPage[] = [];
    void fetch(dataUri)
      .then((r) => r.blob())
      .then((b) =>
        Brows.renderPdfPages(b, {
          targetWidth,
          worker: { port },
          ...(maxPages === undefined ? {} : { maxPages }),
        }),
      )
      .then(
        (pages) => {
          rendered = pages;
          if (cancelled) Brows.revokePdfPages(pages);
          else cb.current.onRendered(pages);
        },
        () => !cancelled && cb.current.onFailed(),
      );
    return () => {
      cancelled = true;
      Brows.revokePdfPages(rendered);
    };
  }, [cb, dataUri, maxPages, targetWidth]);
  return null;
}
