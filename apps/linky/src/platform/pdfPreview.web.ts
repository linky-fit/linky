import type { PDFWorker } from "pdfjs-dist";

export interface RenderedPdfPage {
  height: number;
  url: string;
  width: number;
}
export type PdfWorker =
  | { readonly src: string }
  | { readonly port: () => Worker }
  | { readonly module: () => Promise<object> };

let portWorker: PDFWorker | null = null;

export const renderPdfPages = async (
  blob: Blob,
  options: {
    maxPages?: number;
    targetWidth: number;
    worker: PdfWorker;
    asDataUri?: boolean;
  },
): Promise<RenderedPdfPage[]> => {
  const pdfjs = await import("pdfjs-dist");
  let worker: PDFWorker | null = null;
  if ("port" in options.worker)
    worker = portWorker ??= pdfjs.PDFWorker.create({
      port: options.worker.port(),
    });
  else if ("src" in options.worker)
    pdfjs.GlobalWorkerOptions.workerSrc = options.worker.src;
  else if (!Reflect.has(globalThis, "pdfjsWorker"))
    Reflect.set(globalThis, "pdfjsWorker", await options.worker.module());

  const data = new Uint8Array(await blob.arrayBuffer());
  const task = pdfjs.getDocument(worker ? { data, worker } : { data });
  const pages: RenderedPdfPage[] = [];
  try {
    const doc = await task.promise;
    const count = Math.min(doc.numPages, options.maxPages ?? 30);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let i = 1; i <= count; i += 1) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      if (
        !(base.width > 0) ||
        !(base.height > 0) ||
        base.height / base.width > 8
      )
        throw new Error("pdf-page-geometry-unsupported");
      const reqScale = (options.targetWidth * dpr) / base.width;
      const px = base.width * base.height * reqScale * reqScale;
      const viewport = page.getViewport({
        scale: px > 4e6 ? reqScale * Math.sqrt(4e6 / px) : reqScale,
      });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("pdf-canvas-unavailable");
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const url = options.asDataUri
        ? canvas.toDataURL("image/jpeg", 0.85)
        : await new Promise<string>((res, rej) =>
            canvas.toBlob(
              (b) =>
                b
                  ? res(URL.createObjectURL(b))
                  : rej(new Error("pdf-page-encode-failed")),
              "image/jpeg",
              0.85,
            ),
          );
      pages.push({ height: canvas.height, url, width: canvas.width });
      page.cleanup();
    }
  } catch (error) {
    revokePdfPages(pages);
    throw error;
  } finally {
    await task.destroy();
  }
  return pages;
};

export const revokePdfPages = (pages: readonly RenderedPdfPage[]): void => {
  for (const p of pages) URL.revokeObjectURL(p.url);
};
