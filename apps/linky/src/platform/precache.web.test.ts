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
let downloading = 0;
let mostAtOnce = 0;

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
  downloading = 0;
  mostAtOnce = 0;
  fetchFile.mockReset();
  fetchFile.mockImplementation(async ({ url }) => {
    downloading += 1;
    mostAtOnce = Math.max(mostAtOnce, downloading);
    await new Promise((resolve) => setTimeout(resolve, 1));
    downloading -= 1;
    return new Response(url);
  });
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

it("downloads every file, four at a time, and revalidates what the page already loaded", async () => {
  await dispatch("install");

  expect(mostAtOnce).toBe(4);
  expect([...stored.keys()].sort()).toEqual(
    FILES.map(({ url }) => keyOf(url)).sort(),
  );
  expect(new Set(fetchFile.mock.calls.map(([{ cache }]) => cache))).toEqual(
    new Set(["no-cache"]),
  );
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

it.each([
  ["an error status", async () => new Response(null, { status: 500 })],
  [
    "no answer",
    async () => {
      throw new TypeError("Failed to fetch");
    },
  ],
])(
  "fails the install on %s and starts no further download",
  async (_, answer) => {
    let finishOthers = () => {};
    const othersFinish = new Promise<void>((resolve) => {
      finishOthers = resolve;
    });
    fetchFile.mockImplementation(async ({ url }) => {
      await othersFinish;
      return new Response(url);
    });
    fetchFile.mockImplementationOnce(answer);

    await expect(dispatch("install")).rejects.toThrow();
    finishOthers();
    await vi.waitFor(() => expect(stored.size).toBe(3));
    // A download that did not stop would start its next file now.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchFile).toHaveBeenCalledTimes(4);
  },
);
