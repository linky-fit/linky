import PdfPagesDom, { type PdfPageImage } from "./PdfPagesDom";
import type { PdfRendererProps } from "./PdfRenderer.web";

export type { PdfRendererProps };

/** Rasterizes the PDF's pages with pdf.js in a hidden DOM component, as the web does in the page. */
export function PdfRenderer({
  dataUri,
  maxPages,
  targetWidth,
  onRendered,
  onFailed,
}: PdfRendererProps) {
  const pagesRendered = async (pages: PdfPageImage[]) =>
    onRendered(
      pages.map(({ uri, width, height }) => ({ url: uri, width, height })),
    );
  const failed = async () => onFailed();
  return (
    <PdfPagesDom
      dataUri={dataUri}
      maxPages={maxPages ?? null}
      targetWidth={targetWidth}
      onPages={pagesRendered}
      onFailed={failed}
      dom={{
        style: { position: "absolute", width: 1, height: 1, opacity: 0 },
        scrollEnabled: false,
      }}
    />
  );
}
