import PdfPagesDom, { type PdfPageImage } from "./PdfPagesDom";
import type { PdfRendererProps } from "./PdfRenderer";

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
        // Expo's outer flex container can push messages out of the inverted list's scroll range.
        containerStyle: {
          position: "absolute",
          width: 1,
          height: 1,
          opacity: 0,
        },
        scrollEnabled: false,
      }}
    />
  );
}
