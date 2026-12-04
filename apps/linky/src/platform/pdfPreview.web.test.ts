import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeWorker {
  destroyed: boolean;
  destroy: () => void;
}

interface FakePage {
  getViewport: (options: { scale: number }) => {
    width: number;
    height: number;
  };
  render: () => { promise: Promise<void> };
  cleanup: () => void;
}

// pdf.js 6.2's rules: PDFWorker.create shares one worker per port, and a
// loading task destroys its worker only when getDocument made it.
const pdf = vi.hoisted(() => {
  const workersByPort = new Map<unknown, FakeWorker>();
  const create = ({ port }: { port?: unknown }): FakeWorker => {
    const cached = workersByPort.get(port);
    if (cached && !cached.destroyed) return cached;
    const worker: FakeWorker = {
      destroyed: false,
      destroy: () => {
        worker.destroyed = true;
      },
    };
    workersByPort.set(port, worker);
    return worker;
  };
  const opened = new Array<{
    params: object;
    worker: FakeWorker;
    load: () => void;
    loadOnePage: () => void;
    refuse: () => void;
    destroyed: boolean;
    scales: number[];
  }>();
  const GlobalWorkerOptions: { workerSrc: string; workerPort?: unknown } = {
    workerSrc: "",
  };
  const getDocument = (params: { data: Uint8Array; worker?: FakeWorker }) => {
    const worker =
      params.worker ?? create({ port: GlobalWorkerOptions.workerPort });
    const scales = new Array<number>();
    // A 100 × 100 point page that records the scale each viewport is asked for.
    const page: FakePage = {
      getViewport: ({ scale }) => {
        scales.push(scale);
        return { width: 100 * scale, height: 100 * scale };
      },
      render: () => ({ promise: Promise.resolve() }),
      cleanup: () => {},
    };
    let load = () => {};
    let loadOnePage = () => {};
    let refuse = () => {};
    const promise = new Promise<{
      numPages: number;
      getPage?: () => Promise<FakePage>;
    }>((resolve, reject) => {
      load = () => resolve({ numPages: 0 });
      loadOnePage = () => resolve({ numPages: 1, getPage: async () => page });
      refuse = () => reject(new Error("PasswordException"));
    });
    const task = {
      params,
      worker,
      load,
      loadOnePage,
      refuse,
      destroyed: false,
      scales,
    };
    opened.push(task);
    return {
      promise,
      destroy: async () => {
        task.destroyed = true;
        if (!params.worker) worker.destroy();
      },
    };
  };
  return { GlobalWorkerOptions, PDFWorker: { create }, getDocument, opened };
});
vi.mock("pdfjs-dist", () => pdf);

import { renderPdfPages } from "./pdfPreview.web";

/** Starts rendering a document and waits until pdf.js is loading it. */
const startRender = async (
  worker: Parameters<typeof renderPdfPages>[1]["worker"],
) => {
  const index = pdf.opened.length;
  const rendered = renderPdfPages(new Blob(["%PDF"]), {
    targetWidth: 100,
    worker,
  });
  await vi.waitFor(() => expect(pdf.opened).toHaveLength(index + 1));
  return { document: pdf.opened[index], rendered };
};

beforeEach(() => {
  vi.stubGlobal("window", { devicePixelRatio: 1 });
  pdf.opened.length = 0;
});

describe("rendering PDF pages", () => {
  it("keeps the Expo web's worker open for a document while another one closes", async () => {
    vi.stubGlobal("Worker", class {});
    const port = vi.fn(() => new Worker("pdf.worker.mjs"));

    const thumbnail = await startRender({ port });
    const viewer = await startRender({ port });
    thumbnail.document?.load();
    await thumbnail.rendered;

    expect(viewer.document?.worker.destroyed).toBe(false);
    viewer.document?.load();
    await viewer.rendered;
    expect(port).toHaveBeenCalledOnce();
  });

  it("leaves the Vite app's script worker to pdf.js, one per document", async () => {
    const { document, rendered } = await startRender({
      src: "/pdf.worker.mjs",
    });
    document?.load();
    await rendered;

    expect(pdf.GlobalWorkerOptions.workerSrc).toBe("/pdf.worker.mjs");
    expect(Object.keys(document?.params ?? {})).toEqual(["data"]);
    expect(document?.worker.destroyed).toBe(true);
  });

  it("destroys a document pdf.js refused to open, on both workers", async () => {
    vi.stubGlobal("Worker", class {});
    for (const worker of [
      { port: () => new Worker("pdf.worker.mjs") },
      { src: "/pdf.worker.mjs" },
    ]) {
      const { document, rendered } = await startRender(worker);
      document?.refuse();

      await expect(rendered).rejects.toThrow("PasswordException");
      expect(document?.destroyed).toBe(true);
    }
  });

  it("scales a page by the device pixel ratio in force once the document has loaded", async () => {
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({}),
      toBlob: (done: (blob: Blob) => void) => done(new Blob(["jpeg"])),
    };
    const page = {
      devicePixelRatio: 1,
      document: { createElement: () => canvas },
    };
    vi.stubGlobal("window", page);
    const { document, rendered } = await startRender({
      src: "/pdf.worker.mjs",
    });

    page.devicePixelRatio = 2;
    document?.loadOnePage();
    await rendered;

    expect(document?.scales).toEqual([1, 2]);
  });
});
