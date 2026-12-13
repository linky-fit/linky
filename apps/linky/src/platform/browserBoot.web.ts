import { createConsole, createQueryBuilder, kyselySql } from "@evolu/common";
import { createEvoluDeps, createRun } from "@evolu/web";
import {
  type EvoluRun,
  type LinkyEvolu,
  LinkyEvoluSchema,
} from "@linky-fit/linksync/evolu";
import { evoluDiagnosticsConsole } from "@linky-fit/linky-core/diagnostics";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { reportAppLog } from "@linky-fit/linky-core/inspector";
import { EVOLU_WIPE_PENDING_STORAGE_KEY } from "@linky-fit/linky-core/lib/migrations";
import { IDENTITY_SECRET_KEYS } from "@linky-fit/linky-core/platform";
import * as U from "@linky-fit/linky-core/utils";
import type { IconName } from "@linky-fit/ui";
import React from "react";
import { Workbox } from "workbox-window";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "../settings/identity/storedIdentitySwitch";
import * as Brows from "./browserStorage.web";
export const getErrorName = (v: unknown): string | null =>
  v instanceof DOMException || v instanceof Error
    ? v.name
    : U.isRecord(v) && typeof v.name === "string"
      ? v.name
      : null;
export const isClipboardReadPermissionError = (v: unknown): boolean => {
  const msg = U.getUnknownErrorMessage(v, "").toLowerCase();
  return (
    getErrorName(v) === "NotAllowedError" &&
    msg.includes("readtext") &&
    msg.includes("permission denied")
  );
};
export const isBenignFetchAbortError = (v: unknown): boolean => {
  const name = getErrorName(v);
  const msg = U.getUnknownErrorMessage(v, "").toLowerCase();
  return (
    name === "AbortError" ||
    msg.includes("fetch is aborted") ||
    (name === "TypeError" && msg === "load failed")
  );
};
export const WALLET_WORK_LOCK_NAME = "linky.walletWork";
export class EvoluWipePendingError extends Error {
  override readonly name = "EvoluWipePendingError";
  constructor() {
    super("Local database wipe is pending");
  }
}
const listeners = new Set<(needRefresh: boolean) => void>();
const walletWork = new Set<Promise<void>>();
let sharedCount = 0;
let releaseShared: (() => void) | null = null;
let needRefresh = false;
let applying = false;
let reloadingWork = false;
let reloadingAlive = false;
let reloadRequested = false;
let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
let holdForEveryTab = false;
const startedAt = Date.now();
let interacted = false;
if (typeof window !== "undefined")
  for (const ev of ["pointerdown", "keydown"])
    window.addEventListener(ev, () => (interacted = true), {
      capture: true,
      once: true,
    });
const reloadPage = () => {
  if (reloadRequested) return;
  reloadRequested = true;
  if (typeof location === "undefined") return;
  void (async () => {
    if (location.pathname !== "/") {
      const res = await fetch(`${location.origin}${location.pathname}`, {
        method: "HEAD",
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(3_000),
      }).catch(() => null);
      if (res?.status === 404) return location.replace("/");
    }
    location.reload();
  })();
};
export const recordPwaRegistered = (
  fn: ((reloadPage?: boolean) => Promise<void>) | null,
) => {
  updateSW = fn;
};
export const markPwaNeedRefresh = (v: boolean) => {
  if ((v && applying) || needRefresh === v) return;
  needRefresh = v;
  for (const l of listeners) l(v);
};
export const recordPwaControllerChange = () => markPwaNeedRefresh(false);
export const subscribePwaNeedRefresh = (fn: (needRefresh: boolean) => void) => {
  listeners.add(fn);
  fn(needRefresh);
  return () => void listeners.delete(fn);
};
export const isApplyingPwaUpdate = () => applying;
export const holdUpdatesForWalletWorkInEveryTab = () => {
  holdForEveryTab = true;
};
const lockExclusive = (ifAvailable: boolean) =>
  new Promise<(() => void) | null>((resolve) =>
    navigator.locks
      .request(
        WALLET_WORK_LOCK_NAME,
        { mode: "exclusive", ifAvailable },
        (l) =>
          l === null
            ? (resolve(null), undefined)
            : new Promise<void>((rel) => resolve(() => rel())),
      )
      .catch(() => resolve(() => {})),
  );
const lockAllTabs = async () => {
  if (typeof navigator === "undefined" || !navigator.locks) return () => {};
  const free = await lockExclusive(true);
  if (free) return free;
  reportAppLog({
    tag: "pwa.updateWaitsForWalletWork",
    summary: "Update waits for wallet work in another tab",
    payload: {},
  });
  return (await lockExclusive(false)) ?? (() => {});
};
const waitWork = async () => {
  while (walletWork.size > 0) await Promise.allSettled(walletWork);
};
const wipePending = () =>
  Brows.safeLocalStorageGet(EVOLU_WIPE_PENDING_STORAGE_KEY) !== null;
export const deferPwaUpdateWhile = (work: Promise<void>): void => {
  walletWork.add(work);
  const done = () => void walletWork.delete(work);
  void work.then(done, done);
};
export const acquireWalletWorkGuard = async (): Promise<() => void> => {
  let releaseWork = () => {};
  const work = new Promise<void>((r) => (releaseWork = r));
  const joinShared = () => {
    sharedCount += 1;
    deferPwaUpdateWhile(work);
    const owner = releaseShared;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      releaseWork();
      if (
        owner &&
        releaseShared === owner &&
        sharedCount > 0 &&
        --sharedCount === 0
      )
        releaseShared();
    };
  };
  if (sharedCount > 0) return joinShared();
  if (wipePending()) throw new EvoluWipePendingError();
  if (typeof navigator === "undefined" || !navigator.locks) {
    deferPwaUpdateWhile(work);
    return releaseWork;
  }
  return new Promise<() => void>((resolve, reject) => {
    const abort = new AbortController();
    let granted = false;
    let owned: (() => void) | null = null;
    const onHide = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      abort.abort();
      releaseWork();
      owned?.();
    };
    const off = () =>
      typeof window !== "undefined" &&
      window.removeEventListener("pagehide", onHide);
    const fail = (err: Error) => {
      off();
      releaseWork();
      reject(err);
    };
    if (typeof window !== "undefined")
      window.addEventListener("pagehide", onHide);
    void navigator.locks
      .request(
        WALLET_WORK_LOCK_NAME,
        { mode: "shared", signal: abort.signal },
        () => {
          granted = true;
          if (abort.signal.aborted)
            return fail(new Error("Page entered back-forward cache"));
          if (sharedCount > 0) {
            off();
            return resolve(joinShared());
          }
          if (wipePending()) return fail(new EvoluWipePendingError());
          let settle = () => {};
          const held = new Promise<void>((r) => (settle = r));
          let closed = false;
          const releaseThis = () => {
            if (closed) return;
            closed = true;
            off();
            if (releaseShared === releaseThis) {
              sharedCount = 0;
              releaseShared = null;
            }
            settle();
          };
          owned = releaseThis;
          releaseShared = releaseThis;
          resolve(joinShared());
          return held;
        },
      )
      .catch(() => {
        if (granted) {
          off();
          releaseWork();
          return owned?.();
        }
        if (abort.signal.aborted)
          return fail(new Error("Page entered back-forward cache"));
        if (wipePending()) return fail(new EvoluWipePendingError());
        off();
        deferPwaUpdateWhile(work);
        resolve(releaseWork);
      });
  });
};
export const acquireWalletWorkGuardUnlessReloading = async (): Promise<
  () => void
> => {
  if (reloadRequested) throw new Error("The page is reloading");
  const release = await acquireWalletWorkGuard();
  if (!reloadRequested) return release;
  release();
  throw new Error("The page is reloading");
};
export const reloadAfterWalletWork = (): void => {
  if (reloadingWork) return;
  reloadingWork = true;
  void waitWork().then(reloadPage);
};
export const reloadAfterWalletWorkWhileWorkerAlive = (
  isWorkerAlive: (timeoutMs: number) => Promise<boolean>,
): void => {
  if (reloadingAlive) return;
  reloadingAlive = true;
  void (async () => {
    try {
      while (walletWork.size > 0) {
        const alive = await Promise.race([
          waitWork().then(() => false),
          isWorkerAlive(10_000).catch(() => false),
        ]);
        if (!alive) break;
        if (
          await Promise.race([
            waitWork().then(() => true),
            U.sleep(5_000).then(() => false),
          ])
        )
          break;
      }
    } finally {
      reloadPage();
    }
  })();
};
const countSwClients = (): Promise<number | null> => {
  const ctrl =
    typeof navigator !== "undefined"
      ? navigator.serviceWorker?.controller
      : null;
  if (!ctrl) return Promise.resolve(null);
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), 1_000);
    ch.port1.onmessage = (e: MessageEvent<unknown>) => {
      clearTimeout(t);
      resolve(
        U.isRecord(e.data) && typeof e.data.count === "number"
          ? e.data.count
          : null,
      );
    };
    ctrl.postMessage({ type: "CLIENT_COUNT" }, [ch.port2]);
  });
};
export const handlePwaUpdateAvailable = async ({
  applyAtOnce,
}: {
  readonly applyAtOnce: boolean;
}) => {
  if (
    applyAtOnce ||
    (Date.now() - startedAt < 5_000 &&
      !interacted &&
      (await countSwClients()) === 1 &&
      !interacted)
  )
    return applyPwaUpdate();
  markPwaNeedRefresh(true);
};
export const applyPwaUpdate = async () => {
  if (applying) return;
  applying = true;
  markPwaNeedRefresh(false);
  await waitWork();
  const releaseAll = holdForEveryTab ? await lockAllTabs() : () => {};
  if (!updateSW) return reloadAfterWalletWork();
  try {
    await updateSW(true);
    if (typeof window !== "undefined")
      window.setTimeout(() => applying && reloadAfterWalletWork(), 1_500);
  } catch (e) {
    releaseAll();
    applying = false;
    markPwaNeedRefresh(true);
    console.warn("[linky][pwa] updateSW failed", e);
    reloadAfterWalletWork();
  }
};
const probeSql = createQueryBuilder(LinkyEvoluSchema)((db) =>
  db
    .selectFrom(
      kyselySql<{ readonly alive: number }>`(select 1 as alive)`.as("p"),
    )
    .selectAll(),
);
type Probe = (ms: number) => Promise<boolean>;
const probes = new WeakMap<
  EvoluRun,
  { set: (p: Probe) => void; dead: () => boolean }
>();
export const registerEvoluWorkerProbe = (
  run: EvoluRun,
  evolu: Pick<LinkyEvolu, "loadQuery">,
): void => {
  const slot = probes.get(run);
  if (!slot) return;
  slot.set((ms) => {
    if (slot.dead()) return Promise.resolve(false);
    try {
      return Promise.race([
        evolu.loadQuery(probeSql, { cache: false }).then(
          (r) => !slot.dead() && r.length > 0,
          () => false,
        ),
        U.sleep(ms).then(() => false),
      ]);
    } catch {
      return Promise.resolve(false);
    }
  });
};
export const createEvoluRun = (options?: {
  readonly reloadApp?: () => void;
  readonly onSharedWorkerUnsupported?: () => void;
  readonly logSql?: boolean;
}) => {
  let disposed = false;
  let bfcache = false;
  let probe: Probe | null = null;
  const onHide = (e: PageTransitionEvent) => {
    if (e.persisted) bfcache = true;
  };
  if (typeof window !== "undefined")
    window.addEventListener("pagehide", onHide);
  const console_ = options?.logSql
    ? createConsole({ level: "debug" })
    : evoluDiagnosticsConsole();
  const deps = createEvoluDeps({
    reloadApp:
      options?.reloadApp ??
      (() =>
        reloadAfterWalletWorkWhileWorkerAlive((ms) =>
          bfcache || !probe ? Promise.resolve(false) : probe(ms),
        )),
    ...(options?.onSharedWorkerUnsupported
      ? { onSharedWorkerUnsupported: options.onSharedWorkerUnsupported }
      : {}),
    ...(console_ ? { console: console_ } : {}),
  });
  const run = createRun(deps);
  probes.set(run, { set: (p) => (probe = p), dead: () => disposed });
  run.defer(() => {
    disposed = true;
    probes.delete(run);
    if (typeof window !== "undefined")
      window.removeEventListener("pagehide", onHide);
    deps[Symbol.dispose]();
  });
  return run;
};
const KEY = "linky.logoutPending";
export const isLogoutPending = () => Brows.safeLocalStorageGet(KEY) === "1";
export const markLogoutPending = () =>
  Brows.tryLocalStorageSet(KEY, "1") && isLogoutPending();
export const onLogoutInAnotherTab = (cb: () => void) =>
  window.addEventListener(
    "storage",
    (e) => e.key === KEY && e.newValue && cb(),
  );
export const finishPendingLogout = async (): Promise<void> => {
  const deadline = Date.now() + 10_000;
  await navigator.locks.request("linky.logout", async () => {
    if (!isLogoutPending()) return;
    for (const k of [
      ...IDENTITY_SECRET_KEYS,
      IDENTITY_SWITCH_PENDING_STORAGE_KEY,
    ])
      Brows.safeLocalStorageRemove(k);
    if ("serviceWorker" in navigator)
      await Promise.all(
        (await navigator.serviceWorker.getRegistrations()).map((r) =>
          r.unregister(),
        ),
      );
    if ("caches" in globalThis)
      await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
    for (;;) {
      try {
        const root = await navigator.storage?.getDirectory?.();
        if (root)
          for await (const name of root.keys())
            await root.removeEntry(name, { recursive: true });
        break;
      } catch {
        if (Date.now() >= deadline)
          throw new Error("Close other Linky tabs to finish logging out.");
        await U.sleep(250);
      }
    }
    const dbs = (await indexedDB.databases?.()) ?? [];
    await Promise.all(
      dbs.flatMap(({ name }) =>
        name
          ? [
              Promise.race([
                new Promise<void>((res, rej) => {
                  const req = indexedDB.deleteDatabase(name);
                  req.onsuccess = () => res();
                  req.onerror = () => rej(req.error);
                }),
                U.sleep(1_000),
              ]),
            ]
          : [],
      ),
    );
    Brows.safeSessionStorageClear();
    Brows.safeLocalStorageClear();
  });
};
export const startServiceWorker = ({ dev }: { readonly dev: boolean }) => {
  if (!("serviceWorker" in navigator))
    return recordPwaRegistered(() => Promise.resolve());
  const wb = new Workbox("/sw.js", { scope: "/", type: "classic" });
  let prompted = false;
  const promptUpdate = () => {
    if (!prompted) {
      prompted = true;
      wb.addEventListener(
        "controlling",
        (e) => e.isUpdate && reloadAfterWalletWork(),
      );
    }
    void handlePwaUpdateAvailable({ applyAtOnce: dev });
  };
  wb.addEventListener("waiting", promptUpdate);
  wb.addEventListener("installed", (e) => {
    if (e.isUpdate === undefined && e.isExternal) promptUpdate();
  });
  const registered = wb.register({ immediate: true }).then(
    (reg) => {
      if (!reg) return;
      const check = () =>
        navigator.onLine !== false && void reg.update().catch(() => {});
      setInterval(check, 30_000);
      window.addEventListener("focus", check);
      window.addEventListener("online", check);
      document.addEventListener(
        "visibilitychange",
        () => document.visibilityState === "visible" && check(),
      );
      if (reg.waiting) void handlePwaUpdateAvailable({ applyAtOnce: dev });
    },
    () => {},
  );
  recordPwaRegistered(async () => (await registered, wb.messageSkipWaiting()));
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    recordPwaControllerChange();
    if (hadController && !isApplyingPwaUpdate()) reloadAfterWalletWork();
  });
};
export const useDeferredOnlineReady = ({
  delayMs = 150,
  idleTimeoutMs = 1500,
} = {}): boolean => {
  const [deferred, setDeferred] = React.useState(false);
  const [online, setOnline] = React.useState(
    () => typeof navigator === "undefined" || navigator.onLine !== false,
  );
  React.useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  React.useEffect(() => {
    let cancelled = false;
    let idleId: number | null = null;
    const ready = () => !cancelled && setDeferred(true);
    const reqIdle = Reflect.get(window, "requestIdleCallback");
    const cancelIdle = Reflect.get(window, "cancelIdleCallback");
    const t = window.setTimeout(() => {
      if (typeof reqIdle === "function") {
        const res: unknown = Reflect.apply(reqIdle, window, [
          ready,
          { timeout: idleTimeoutMs },
        ]);
        idleId = typeof res === "number" ? res : 0;
      } else ready();
    }, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
      if (idleId !== null && typeof cancelIdle === "function")
        Reflect.apply(cancelIdle, window, [idleId]);
    };
  }, [delayMs, idleTimeoutMs]);
  return deferred && online;
};
interface PromptEvent extends Event {
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
  prompt(): Promise<void>;
}
export interface InstallPwaDevice {
  readonly native: boolean;
  readonly devicePlatform: () => Brows.DevicePlatform;
}
let cachedPrompt: PromptEvent | null = null;
const isPrompt = (e: Event): e is PromptEvent =>
  typeof Reflect.get(e, "prompt") === "function" &&
  Reflect.get(e, "userChoice") != null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    if (isPrompt(e)) cachedPrompt = e;
  });
  window.addEventListener("appinstalled", () => (cachedPrompt = null));
}
const isStandalone = () =>
  typeof window !== "undefined" &&
  (Boolean(window.matchMedia?.("(display-mode: standalone)").matches) ||
    Reflect.get(window.navigator, "standalone") === true);
const inCooldown = () => {
  const n = Number.parseInt(
    Brows.safeLocalStorageGet(U.INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY) ?? "",
    10,
  );
  return n > 0 && Date.now() - n < U.INSTALL_PWA_DISMISS_COOLDOWN_MS;
};
export const useInstallPwaBanner = ({
  native,
  devicePlatform,
}: InstallPwaDevice) => {
  const [visible, setVisible] = React.useState(false);
  const [prompting, setPrompting] = React.useState(false);
  const [promptAvailable, setPromptAvailable] = React.useState(
    cachedPrompt !== null,
  );
  const platform = React.useMemo(() => devicePlatform(), [devicePlatform]);
  const isIos = platform === "iphone" || platform === "ipad";
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const isSafari =
    isIos &&
    /safari/i.test(ua) &&
    !/crios|fxios|edgios|opios|duckduckgo/i.test(ua);
  React.useEffect(() => {
    if (
      typeof window === "undefined" ||
      native ||
      isStandalone() ||
      !(platform === "android" || isIos) ||
      inCooldown()
    )
      return;
    let timer: number | null = null;
    let cancelled = false;
    const schedule = () => {
      if (cancelled || timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (!cancelled && !isStandalone() && !inCooldown()) setVisible(true);
      }, U.INSTALL_PWA_FIRST_SHOW_DELAY_MS);
    };
    const onPrompt = (e: Event) => {
      if (!isPrompt(e)) return;
      setPromptAvailable(true);
      schedule();
    };
    const onInstalled = () => {
      setPromptAvailable(false);
      setVisible(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if (cachedPrompt) schedule();
    const fn = Reflect.get(navigator, "getInstalledRelatedApps");
    void (
      typeof fn === "function"
        ? Promise.resolve(fn.call(navigator)).catch(() => [])
        : Promise.resolve([])
    ).then((apps: unknown) => {
      if (
        Array.isArray(apps) &&
        apps.some((a) => Reflect.get(a, "platform") === "webapp")
      ) {
        cachedPrompt = null;
        onInstalled();
      } else schedule();
    });
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [native, platform, isIos]);
  const dismiss = React.useCallback(() => {
    Brows.safeLocalStorageSet(
      U.INSTALL_PWA_DISMISSED_AT_MS_STORAGE_KEY,
      String(Date.now()),
    );
    setVisible(false);
  }, []);
  const install = React.useCallback(async () => {
    const p = cachedPrompt;
    if (!p) return;
    setPrompting(true);
    try {
      await p.prompt();
      const { outcome } = await p.userChoice;
      cachedPrompt = null;
      setPromptAvailable(false);
      if (outcome === "accepted") setVisible(false);
      else dismiss();
    } catch {
      // ignore
    } finally {
      setPrompting(false);
    }
  }, [dismiss]);
  const canPromptNative = !isIos && promptAvailable;
  const intro: I18nKey = isIos
    ? isSafari
      ? "installPwaIntroIos"
      : "installPwaIntroIosOtherBrowser"
    : canPromptNative
      ? "installPwaIntroAndroidPrompt"
      : "installPwaIntroAndroidManual";
  const steps: Array<{ icon: IconName; text: I18nKey }> = isIos
    ? [
        ...(isSafari
          ? []
          : [
              {
                icon: "Compass" as const,
                text: "installPwaStepIosOpenSafari" as const,
              },
            ]),
        { icon: "Share2", text: "installPwaStepIosShare" },
        { icon: "SquarePlus", text: "installPwaStepIosAdd" },
      ]
    : [
        { icon: "EllipsisVertical", text: "installPwaStepAndroidMenu" },
        { icon: "SquarePlus", text: "installPwaStepAndroidAdd" },
      ];
  return {
    visible,
    prompting,
    canPromptNative,
    intro,
    steps,
    appDomain:
      (typeof window !== "undefined" && window.location.hostname) ||
      "app.linky.fit",
    install,
    dismiss,
  };
};
