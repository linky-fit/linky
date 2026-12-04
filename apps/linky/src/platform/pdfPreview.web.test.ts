import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeWorker {
  destroyed: boolean;
  destroy: () => void;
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
    refuse: () => void;
    destroyed: boolean;
  }>();
  const GlobalWorkerOptions: { workerSrc: string; workerPort?: unknown } = {
    workerSrc: "",
  };
  const getDocument = (params: { data: Uint8Array; worker?: FakeWorker }) => {
    const worker =
      params.worker ?? create({ port: GlobalWorkerOptions.workerPort });
    let load = () => {};
    let refuse = () => {};
    const promise = new Promise<{ numPages: number }>((resolve, reject) => {
      load = () => resolve({ numPages: 0 });
      refuse = () => reject(new Error("PasswordException"));
    });
    const task = { params, worker, load, refuse, destroyed: false };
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
});
