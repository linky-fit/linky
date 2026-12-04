import type { PDFWorker } from "pdfjs-dist";

export interface RenderedPdfPage {
  height: number;
  url: string;
  width: number;
}

const PREVIEW_MAX_PAGES = 30;
// Page geometry is peer-controlled; a page never rasterizes to more than
// this many device pixels (≈ 4 MP, 16 MB of RGBA).
const MAX_PAGE_PIXELS = 4_000_000;
const MAX_PAGE_ASPECT = 8;

const fitScaleToPixelBudget = (
  requestedScale: number,
  baseWidth: number,
  baseHeight: number,
): number => {
  const pixels = baseWidth * baseHeight * requestedScale * requestedScale;
  return pixels > MAX_PAGE_PIXELS
    ? requestedScale * Math.sqrt(MAX_PAGE_PIXELS / pixels)
    : requestedScale;
};

/** pdf.js's worker as the bundler provides it: a script URL, a worker it started, or its module to run on this thread. */
export type PdfWorker =
  | { readonly src: string }
  | { readonly port: () => Worker }
  | { readonly module: () => Promise<object> };

// getDocument tears down only a worker it made itself, so documents opened on this one never close it under each other.
let portWorker: PDFWorker | null = null;

const loadPdfjs = async (worker: PdfWorker) => {
  const pdfjs = await import("pdfjs-dist");
  if ("port" in worker) {
    portWorker ??= pdfjs.PDFWorker.create({ port: worker.port() });
    return { pdfjs, documentWorker: portWorker };
  }
  if ("src" in worker) pdfjs.GlobalWorkerOptions.workerSrc = worker.src;
  // pdf.js runs a worker module found on `globalThis.pdfjsWorker` on the page's own thread.
  else if (!Reflect.has(globalThis, "pdfjsWorker"))
    Reflect.set(globalThis, "pdfjsWorker", await worker.module());
  return { pdfjs, documentWorker: null };
};

const canvasToObjectUrl = async (canvas: HTMLCanvasElement): Promise<string> =>
  await new Promise<string>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(URL.createObjectURL(blob));
        else reject(new Error("pdf-page-encode-failed"));
      },
      "image/jpeg",
      0.85,
    );
  });

/**
 * Rasterizes PDF pages to JPEG object URLs. `targetWidth` is the CSS pixel
 * width the page will be shown at; `worker` is how the bundler provides
 * pdf.js's worker. The caller owns revoking the URLs.
 */
export const renderPdfPages = async (
  blob: Blob,
  options: { maxPages?: number; targetWidth: number; worker: PdfWorker },
): Promise<RenderedPdfPage[]> => {
  const { pdfjs, documentWorker } = await loadPdfjs(options.worker);
  const data = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjs.getDocument(
    documentWorker ? { data, worker: documentWorker } : { data },
  );
  const pages: RenderedPdfPage[] = [];

  try {
    const document = await loadingTask.promise;
    const pageCount = Math.min(
      document.numPages,
      options.maxPages ?? PREVIEW_MAX_PAGES,
    );
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      if (
        !(baseViewport.width > 0) ||
        !(baseViewport.height > 0) ||
        baseViewport.height / baseViewport.width > MAX_PAGE_ASPECT
      ) {
        throw new Error("pdf-page-geometry-unsupported");
      }
      const scale = fitScaleToPixelBudget(
        (options.targetWidth * pixelRatio) / baseViewport.width,
        baseViewport.width,
        baseViewport.height,
      );
      const viewport = page.getViewport({ scale });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const canvasContext = canvas.getContext("2d");
      if (!canvasContext) throw new Error("pdf-canvas-unavailable");
      await page.render({ canvas, canvasContext, viewport }).promise;
      pages.push({
        height: canvas.height,
        url: await canvasToObjectUrl(canvas),
        width: canvas.width,
      });
      page.cleanup();
    }
  } finally {
    await loadingTask.destroy();
  }

  return pages;
};

export const revokePdfPages = (pages: readonly RenderedPdfPage[]): void => {
  for (const page of pages) URL.revokeObjectURL(page.url);
};
