import PdfPagesDom, { type PdfPageImage } from "./PdfPagesDom";
import type { PdfRendererProps } from "./PdfRenderer";

export type { PdfRendererProps };

export function PdfRenderer({
  dataUri,
  maxPages,
  targetWidth,
  onRendered,
  onFailed,
}: PdfRendererProps) {
  return (
    <PdfPagesDom
      dataUri={dataUri}
      maxPages={maxPages ?? null}
      targetWidth={targetWidth}
      onPages={async (pages: PdfPageImage[]) =>
        onRendered(
          pages.map(({ uri, width, height }) => ({ url: uri, width, height })),
        )
      }
      onFailed={async () => onFailed()}
      dom={{
        style: { position: "absolute", width: 1, height: 1, opacity: 0 },
        scrollEnabled: false,
      }}
    />
  );
}
