import PdfPagesDom, { type PdfPageImage } from "./PdfPagesDom";
import type { PdfRendererProps } from "./PdfRenderer";
export type { PdfRendererProps };
const DOM = {
  style: { position: "absolute", width: 1, height: 1, opacity: 0 },
  scrollEnabled: false,
} as const;
export function PdfRenderer({
  dataUri,
  maxPages,
  targetWidth,
  onRendered,
  onFailed,
}: PdfRendererProps) {
  const onPages = async (ps: PdfPageImage[]) =>
    onRendered(
      ps.map(({ uri, width, height }) => ({ url: uri, width, height })),
    );
  return (
    <PdfPagesDom
      dataUri={dataUri}
      maxPages={maxPages ?? null}
      targetWidth={targetWidth}
      onPages={onPages}
      onFailed={async () => onFailed()}
      dom={DOM}
    />
  );
}
