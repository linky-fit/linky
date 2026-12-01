import { useEffect } from "react";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import type { PdfRendererProps } from "./PdfRenderer.web";

export type { PdfRendererProps };

/** Placeholder until phones rasterize PDF pages: the file card shows instead. */
export function PdfRenderer({ onFailed }: PdfRendererProps) {
  const failed = useLatest(onFailed);
  useEffect(() => failed.current(), [failed]);
  return null;
}
