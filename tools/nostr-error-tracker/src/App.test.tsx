// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import App from "./App";
import {
  loginWithSecret,
  restoreSavedSession,
  rememberSessionSeed,
  clearSavedSession,
} from "./auth";
import { createSlip39Share } from "@linky-fit/identity";
import { Effect } from "effect";
import { createTrackerStore } from "./issueStore";
import type { IssueResolution } from "./issueState";
import { reloadPage } from "./navigation";
import type { TrackerSession } from "./auth";
import { fetchReports } from "./inbox";
import { parseReport } from "./reports";

vi.mock("./auth", () => ({
  loginWithSecret: vi.fn(),
  restoreSavedSession: vi.fn(),
  rememberSessionSeed: vi.fn(),
  clearSavedSession: vi.fn(),
}));
vi.mock("./inbox", () => ({
  DEFAULT_RELAYS: ["ws://localhost:7777"],
  fetchReports: vi.fn(),
}));

const resolutionStore = vi.hoisted(() => {
  let rows: readonly IssueResolution[] = [];
  const listeners = new Set<() => void>();
  const solve = vi.fn<(resolution: IssueResolution) => Promise<void>>();
  return {
    solve,
    reset: () => {
      rows = [];
      listeners.clear();
    },
    add: (resolution: IssueResolution) => {
      rows = [...rows, resolution];
      listeners.forEach((notify) => notify());
    },
    snapshot: () => rows,
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
  };
});
vi.mock("./issueStore", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    EVOLU_SERVERS: ["ws://localhost:4001"],
    createTrackerStore: vi.fn(() => ({})),
    useIssueResolutions: function useMockIssueResolutions() {
      const resolutions = useSyncExternalStore(
        resolutionStore.subscribe,
        resolutionStore.snapshot,
      );
      return {
        resolutions,
        ready: true,
        error: null,
        solve: resolutionStore.solve,
      };
    },
  };
});
vi.mock("./navigation", () => ({ reloadPage: vi.fn() }));

let recoverySeed: string;
let ownerMnemonic: TrackerSession["ownerMnemonic"];
beforeAll(async () => {
  recoverySeed = await Effect.runPromise(createSlip39Share());
  const actualAuth = await vi.importActual<typeof import("./auth")>("./auth");
  const derived = await actualAuth.loginWithSecret(recoverySeed);
  ownerMnemonic = derived.ownerMnemonic;
  derived.dispose();
});

const markup = '<img src="invalid" onerror="alert(1)"> mint rejected swap';
const fixture = (overrides: Record<string, string | number | null>) => {
  const value = {
    v: 1,
    id: "new-report",
    createdAtSec: 1_770_000_200,
    direction: "out",
    status: "error",
    method: "cashu_chat",
    phase: "swap",
    errorCode: "mint_failed",
    errorDetail: markup,
    appVersion: "26.9.7",
    devicePlatform: "android",
    appRuntime: "native",
    appHost: "app.linky.fit",
    mint: "https://mint.example",
    ...overrides,
  };
  return parseReport(JSON.stringify(value), {
    wrapId: `wrap-${value.id}`,
    rumorId: `rumor-${value.id}`,
    senderPubkey: "ephemeral-sender",
    relay: "ws://localhost:7777",
  });
};

let container: HTMLDivElement;
let root: Root;
let session: TrackerSession;

const button = (text: string) => {
  const found = [...container.querySelectorAll("button")].find((item) =>
    item.textContent?.includes(text),
  );
  if (!found) throw new Error(`Button not found: ${text}`);
  return found;
};
const signIn = async () => {
  const input = container.querySelector("#secret");
  if (!(input instanceof HTMLInputElement)) throw new Error("No secret input");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    if (!setter) throw new Error("No input value setter");
    setter.call(input, recoverySeed);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Open error inbox").click());
};

const remount = async () => {
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<App />));
};
const showSolved = async () => {
  const label = [...container.querySelectorAll("label")].find((element) =>
    element.textContent?.includes("Show solved issues"),
  );
  const checkbox = label?.querySelector("input");
  if (!(checkbox instanceof HTMLInputElement))
    throw new Error("Show solved control not found");
  await act(async () => checkbox.click());
};

beforeEach(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  vi.mocked(rememberSessionSeed).mockReset();
  vi.mocked(clearSavedSession).mockReset();
  resolutionStore.reset();
  resolutionStore.solve.mockImplementation(async (resolution) => {
    resolutionStore.add(resolution);
  });
  vi.mocked(restoreSavedSession).mockResolvedValue(null);
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  window.sessionStorage.clear();
  session = {
    pubkey: "collector-pubkey",
    npub: "npub1-local-collector",
    ownerMnemonic,
    decrypt: vi.fn<TrackerSession["decrypt"]>().mockResolvedValue(""),
    dispose: vi.fn(),
  };
  vi.mocked(loginWithSecret).mockResolvedValue(session);
  const parsed = [
    fixture({}),
    fixture({
      id: "old-report",
      createdAtSec: 1_770_000_100 - 86400,
      appVersion: "26.9.6",
      devicePlatform: "iphone",
      appRuntime: "pwa",
      appHost: "preview.example",
    }),
    fixture({
      id: "legacy-report",
      createdAtSec: 1_770_000_000,
      errorCode: "timeout",
      errorDetail: "Legacy timeout",
      appVersion: null,
      devicePlatform: null,
      appRuntime: null,
      appHost: null,
      mint: null,
    }),
    fixture({ id: "successful-report", status: "ok" }),
  ];
  vi.mocked(fetchReports).mockResolvedValue({
    reports: parsed.filter((report) => report !== null),
    scanned: 4,
    ignored: 1,
    relays: [
      { url: "ws://localhost:7777", scanned: 4, complete: true, error: null },
    ],
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<App />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("error inbox workflow", () => {
  it("removes the saved seed, disposes the session and clears the view on sign out", async () => {
    await signIn();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    await act(async () => button("Sign out").click());

    expect(clearSavedSession).toHaveBeenCalledOnce();
    expect(reloadPage).toHaveBeenCalledOnce();
    expect(session.dispose).toHaveBeenCalledOnce();
    const input = container.querySelector("#secret");
    if (!(input instanceof HTMLInputElement))
      throw new Error("No secret input");
    expect(input.value).toBe("");
    expect(container.querySelector(".issue-row")).toBeNull();
    expect(container.textContent).not.toContain(markup);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("restores a saved seed session and its solved issue state on reload", async () => {
    await signIn();
    await act(async () => button("Mark as solved").click());
    expect(container.querySelectorAll(".issue-row")).toHaveLength(1);
    const restored = { ...session, dispose: vi.fn() };
    vi.mocked(restoreSavedSession).mockResolvedValueOnce(restored);
    await remount();
    expect(container.querySelector("#secret")).toBeNull();
    expect(container.querySelectorAll(".issue-row")).toHaveLength(1);
    expect(container.querySelector(".issue-row")?.textContent).toContain(
      "timeout",
    );
    expect(createTrackerStore).toHaveBeenLastCalledWith(ownerMnemonic);
    expect(loginWithSecret).toHaveBeenCalledOnce();
    await showSolved();
    expect(container.querySelectorAll(".issue-row")).toHaveLength(2);
    expect(container.querySelector(".issue-row .solved")).not.toBeNull();
  });

  it("keeps the login form visible if the seed cannot be saved", async () => {
    vi.mocked(rememberSessionSeed).mockImplementationOnce(() => {
      throw new Error("Could not save your login.");
    });
    await signIn();
    expect(container.querySelector("#secret")).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Could not save your login",
    );
    expect(session.dispose).toHaveBeenCalledOnce();
    expect(createTrackerStore).not.toHaveBeenCalled();
  });

  it("retains the workspace if removing the saved seed fails", async () => {
    vi.mocked(clearSavedSession).mockImplementationOnce(() => {
      throw new Error("Storage blocked.");
    });
    await signIn();
    await act(async () => button("Sign out").click());
    expect(container.querySelectorAll(".issue-row")).toHaveLength(2);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Could not remove the saved seed",
    );
    expect(reloadPage).not.toHaveBeenCalled();
    expect(session.dispose).not.toHaveBeenCalled();
  });
});
