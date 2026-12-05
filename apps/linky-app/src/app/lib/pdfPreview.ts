import {
  renderPdfPages as renderWithWorker,
  type RenderedPdfPage,
} from "@linky-fit/linky/platform/pdfPreview.web";

export {
  revokePdfPages,
  type RenderedPdfPage,
} from "@linky-fit/linky/platform/pdfPreview.web";

const workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

/** Rasterizes PDF pages with the worker Vite emits next to the app. */
export const renderPdfPages = (
  blob: Blob,
  options: { maxPages?: number; targetWidth: number },
): Promise<RenderedPdfPage[]> =>
  renderWithWorker(blob, { ...options, worker: { src: workerSrc } });
