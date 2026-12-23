import { beforeEach, expect, it, vi } from "vitest";

const ORIGIN = "https://app.linky.fit";
const FILES = Array.from({ length: 12 }, (_, index) => ({
  url: `/file-${index}.js`,
  revision: "new",
}));
const keyOf = (url: string, revision = "new") =>
  `${ORIGIN}${url}?__WB_REVISION__=${revision}`;
const urlOf = (request: RequestInfo | URL) =>
  request instanceof Request ? request.url : String(request);

const listeners = new Map<string, (event: WorkerEvent) => void>();
const stored = new Map<string, Response>();
const fetchFile = vi.fn<(request: Request) => Promise<Response>>();

class WorkerEvent extends Event {
  readonly pending: Promise<void>[] = [];
  waitUntil(promise: Promise<void>) {
    this.pending.push(promise);
  }
}

const dispatch = async (type: string) => {
  const event = new WorkerEvent(type);
  listeners.get(type)?.(event);
  await Promise.all(event.pending);
};

beforeEach(async () => {
  vi.resetModules();
  listeners.clear();
  stored.clear();
  fetchFile.mockReset();
  fetchFile.mockImplementation(async ({ url }) => new Response(url));
  const cache = {
    match: async (request: RequestInfo | URL) => stored.get(urlOf(request)),
    put: async (request: RequestInfo | URL, response: Response) => {
      stored.set(urlOf(request), response);
    },
    keys: async () => [...stored.keys()].map((url) => new Request(url)),
    delete: async (request: RequestInfo | URL) => stored.delete(urlOf(request)),
  };
  vi.stubGlobal("location", new URL(ORIGIN));
  vi.stubGlobal("registration", { scope: `${ORIGIN}/` });
  vi.stubGlobal("caches", {
    open: async () => cache,
    match: cache.match,
  });
  vi.stubGlobal("fetch", fetchFile);
  vi.stubGlobal(
    "addEventListener",
    (type: string, listener: (event: WorkerEvent) => void) =>
      listeners.set(type, listener),
  );
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("__WB_DISABLE_DEV_LOGS", true);
  vi.stubGlobal(
    "Request",
    class extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(typeof input === "string" ? new URL(input, ORIGIN) : input, init);
      }
    },
  );
  vi.stubGlobal("ExtendableEvent", WorkerEvent);
  vi.stubGlobal("FetchEvent", class {});
  const { servePrecache } = await import("./precache.web");
  servePrecache(FILES);
  return () => vi.unstubAllGlobals();
});

it("downloads only what changed and keeps the running version's files until it takes over", async () => {
  stored.set(keyOf("/file-0.js"), new Response("unchanged"));
  stored.set(keyOf("/file-1.js", "old"), new Response("old"));

  await dispatch("install");
  expect(fetchFile.mock.calls.map(([{ url }]) => url)).not.toContain(
    `${ORIGIN}/file-0.js`,
  );
  expect(stored.has(keyOf("/file-1.js", "old"))).toBe(true);

  await dispatch("activate");
  expect(stored.has(keyOf("/file-1.js", "old"))).toBe(false);
  expect(stored.size).toBe(FILES.length);
});

it("fails the install on an error status", async () => {
  fetchFile.mockImplementationOnce(
    async () => new Response(null, { status: 500 }),
  );
  await expect(dispatch("install")).rejects.toThrow();
});
