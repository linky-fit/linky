import "./platform/browserPolyfills";
import "./devtools/inspector/installInspectorSink";
import "./platform/installFormattingLanguage";
import { Buffer } from "buffer";
import { Capacitor } from "@capacitor/core";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  fontFamily,
  fontWeight,
  radius,
  size,
  space,
  themes,
  typography,
  zIndex,
} from "@linky-fit/ui/tokens";
import type { TextVariant } from "@linky-fit/ui/tokens";
import { BootCommitSignal } from "./components/BootCommitSignal";
import "./index.css";
import {
  enableInMemoryEvoluStorageForSession,
  hasEvolu7Database,
  type OpfsProbeIssue,
  prepareEvoluWebStorage,
  shouldUseInMemoryEvoluStorage,
} from "./platform/evoluWebStorage";
import { installIosViewportHeal } from "./platform/iosViewportHeal";
import {
  finishPendingLogout,
  isLogoutPending,
  onLogoutInAnotherTab,
} from "@linky-fit/linky/platform/logoutWipe.web";
import {
  decodeBase64Url,
  encodeBase64Url,
} from "@linky-fit/linky-core/utils/base64";
import { getColorMode } from "./utils/colorMode";
import {
  downloadBootDiagnostics,
  formatBootError,
  getBootDiagnosticSnapshot,
  recordBootError,
  recordBootStage,
} from "./utils/bootDiagnostics";
import { appendPushDebugLog } from "@linky-fit/linky/platform/pushDebugLog.web";
import {
  EVOLU_WIPE_PENDING_STORAGE_KEY,
  readPendingEvoluWipe,
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeSessionStorageGet,
  safeSessionStorageRemove,
  safeSessionStorageSet,
  tryLocalStorageSet,
} from "./utils/storage";
import {
  handlePwaUpdateAvailable,
  isApplyingPwaUpdate,
  recordPwaControllerChange,
  recordPwaRegistered,
  reloadAfterWalletWork,
  WALLET_WORK_LOCK_NAME,
} from "@linky-fit/linky/platform/pwaUpdate.web";
import {
  getUnknownErrorMessage,
  isRecord,
} from "@linky-fit/linky-core/utils/unknown";
import type { EvoluError } from "@linky-fit/linky-core/state/session/evoluSettings";
import { isDevBuild, isE2eBuild } from "./platform/buildEnv";
import { registerServiceWorker } from "@linky-fit/linky/platform/serviceWorker.web";

type BufferFromArgs =
  | [arrayLike: ArrayLike<number> | ArrayBufferView]
  | [
      arrayBuffer: ArrayBuffer | SharedArrayBuffer,
      byteOffset?: number,
      length?: number,
    ]
  | [value: string, encoding?: string];

interface ProcessLike {
  emitWarning?: (message: string, type?: string, code?: string) => void;
  env?: Record<string, string | undefined>;
}

const isBufferConstructor = (value: unknown): value is typeof Buffer => {
  return typeof value === "function" && "from" in value && "prototype" in value;
};

const getGlobalBuffer = (): typeof Buffer | null => {
  const candidate = Reflect.get(globalThis, "Buffer");
  return isBufferConstructor(candidate) ? candidate : null;
};

const getGlobalProcess = (): object | null => {
  const candidate = Reflect.get(globalThis, "process");
  if (candidate && typeof candidate === "object") {
    return candidate;
  }
  return null;
};

// Some dependencies (e.g. Cashu libs) expect Node's global Buffer.
// Provide a safe browser polyfill.
if (!getGlobalBuffer()) {
  try {
    Object.defineProperty(globalThis, "Buffer", {
      configurable: true,
      value: Buffer,
      writable: true,
    });
  } catch {
    Reflect.set(globalThis, "Buffer", Buffer);
  }
}

// Some browserified Node deps still expect a global `process`.
// Provide a tiny shim before any lazy-loaded app code runs.
if (!getGlobalProcess()) {
  const processShim: ProcessLike = {
    emitWarning: (message: string, type?: string, code?: string) => {
      if (
        typeof console !== "undefined" &&
        typeof console.warn === "function"
      ) {
        console.warn(message, type, code);
      }
    },
    env: {},
  };

  try {
    Object.defineProperty(globalThis, "process", {
      configurable: true,
      value: processShim,
      writable: true,
    });
  } catch {
    Reflect.set(globalThis, "process", processShim);
  }
}

// The `buffer` polyfill doesn't implement Node's newer "base64url" encoding.
// Some deps (e.g. Evolu) use it for compact URL-safe IDs.
// Patch in minimal support to avoid boot crashes in the browser.
(() => {
  const B = getGlobalBuffer();
  if (!B) return;

  const patchMarker = "__linkyBase64UrlPatched";
  if (Reflect.get(B.prototype, patchMarker) === true) return;

  const origToString = B.prototype.toString;
  Object.defineProperty(B.prototype, "toString", {
    configurable: true,
    value: function (
      this: Buffer,
      encoding?: string,
      start?: number,
      end?: number,
    ) {
      if (encoding === "base64url") {
        return encodeBase64Url(this.subarray(start, end));
      }
      return origToString.call(this, encoding, start, end);
    },
    writable: true,
  });

  const origFrom = B.from;
  Object.defineProperty(B, "from", {
    configurable: true,
    value: function (this: typeof Buffer, ...args: BufferFromArgs) {
      const [value, encodingOrOffset] = args;
      if (typeof value === "string" && encodingOrOffset === "base64url") {
        return Reflect.apply(origFrom, this, [
          decodeBase64Url(value) ?? new Uint8Array(0),
        ]);
      }
      return Reflect.apply(origFrom, this, args);
    },
    writable: true,
  });

  Reflect.set(B.prototype, patchMarker, true);
})();

const updateSW = registerServiceWorker({
  dev: isDevBuild,
  onOfflineReady() {
    appendPushDebugLog("client", "pwa offline ready");
  },
  onNeedRefresh() {
    appendPushDebugLog("client", "pwa update available");
    void handlePwaUpdateAvailable({ applyAtOnce: isDevBuild });
  },
  onRegistered(swUrl, registration) {
    appendPushDebugLog("client", "pwa sw registered", {
      hasActive: Boolean(registration?.active),
      hasInstalling: Boolean(registration?.installing),
      hasWaiting: Boolean(registration?.waiting),
      scope: registration?.scope ?? null,
      swUrl,
    });

    // Workbox does not poll for SW updates. Trigger manual update checks
    // on a 30s interval plus on focus/visibility/online so an update is
    // noticed shortly after a deploy. Detected waiting workers fire the
    // onNeedRefresh callback above, which either auto-applies the update
    // (fresh untouched single-tab load) or shows the prompt banner.
    if (!registration) return;
    const checkForUpdate = () => {
      if (
        typeof navigator !== "undefined" &&
        "onLine" in navigator &&
        navigator.onLine === false
      ) {
        return;
      }
      void registration.update().catch((error) => {
        appendPushDebugLog("client", "pwa sw update check failed", { error });
      });
    };
    setInterval(checkForUpdate, 30_000);
    if (typeof window !== "undefined") {
      window.addEventListener("focus", checkForUpdate);
      window.addEventListener("online", checkForUpdate);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") checkForUpdate();
      });
    }
    if (registration.waiting) {
      appendPushDebugLog(
        "client",
        "pwa waiting worker present at registration",
      );
      void handlePwaUpdateAvailable({ applyAtOnce: isDevBuild });
    }
  },
  onRegisterError(error) {
    appendPushDebugLog("client", "pwa sw register error", { error });
  },
});
recordPwaRegistered(updateSW);

if ("serviceWorker" in navigator) {
  const hadControllerAtLoad = Boolean(navigator.serviceWorker.controller);
  appendPushDebugLog("client", "pwa controller snapshot", {
    hasController: hadControllerAtLoad,
  });

  navigator.serviceWorker.addEventListener("message", (event) => {
    appendPushDebugLog("client", "pwa sw message", {
      data: event.data,
    });
  });

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    recordPwaControllerChange();
    appendPushDebugLog("client", "pwa controller change", {
      hasController: Boolean(navigator.serviceWorker.controller),
    });
    // An update accepted in another tab activated a new SW for every tab.
    // Reload so this tab doesn't keep running old assets against the new
    // SW's purged precache. Skipped on first install (no controller at
    // load) and in the tab that initiated the update (it reloads itself).
    if (hadControllerAtLoad && !isApplyingPwaUpdate()) {
      reloadAfterWalletWork();
    }
  });

  void navigator.serviceWorker.ready
    .then(async (reg) => {
      appendPushDebugLog("client", "pwa sw ready", {
        hasActive: Boolean(reg.active),
        scope: reg.scope,
      });

      if ("caches" in globalThis) {
        const keys = await caches.keys();
        const relevant = keys.filter(
          (k) => k.includes("workbox") || k.includes("linky"),
        );
        appendPushDebugLog("client", "pwa cache keys", {
          keys: relevant,
        });
      }
    })
    .catch((error) => {
      appendPushDebugLog("client", "pwa sw ready error", { error });
    });
}

const getErrorName = (value: unknown): string | null => {
  if (value instanceof DOMException) {
    return value.name;
  }
  if (value instanceof Error) {
    return value.name;
  }
  if (!isRecord(value)) {
    return null;
  }
  const name = value.name;
  return typeof name === "string" ? name : null;
};

const isClipboardReadPermissionError = (value: unknown): boolean => {
  const name = getErrorName(value);
  const message = getUnknownErrorMessage(value, "").toLowerCase();

  if (name !== "NotAllowedError") {
    return false;
  }

  return message.includes("readtext") && message.includes("permission denied");
};

const isBenignFetchAbortError = (value: unknown): boolean => {
  const name = getErrorName(value);
  const message = getUnknownErrorMessage(value, "").toLowerCase();

  if (name === "AbortError") return true;
  // Safari surfaces aborted/cancelled fetches as plain `TypeError: Load failed`
  // or `Fetch is aborted` — both are benign during navigation / tab suspension.
  if (message.includes("fetch is aborted")) return true;
  if (name === "TypeError" && message === "load failed") return true;

  return false;
};

let appHasMounted = false;

const RELOAD_RETRY_WINDOW_MS = 30_000;

// Bounded reloads per cause, tracked in sessionStorage as "<attempts>:<first
// attempt ms>" so a reload that keeps failing ends on an error screen
// instead of looping.
const createReloadGuard = (key: string, maxAttempts: number) => {
  const readAttempts = (): number => {
    const [attempts, firstAt] = (safeSessionStorageGet(key) ?? "").split(":");
    const recent = Date.now() - Number(firstAt) < RELOAD_RETRY_WINDOW_MS;
    return recent ? Number(attempts) || 0 : 0;
  };
  return {
    attempts: readAttempts,
    canRetry: (): boolean => readAttempts() < maxAttempts,
    markRetry: (): void => {
      const attempts = readAttempts();
      const firstAt =
        attempts === 0
          ? Date.now()
          : Number(safeSessionStorageGet(key)?.split(":")[1]);
      safeSessionStorageSet(key, `${attempts + 1}:${firstAt}`);
    },
    clear: (): void => safeSessionStorageRemove(key),
  };
};

const dynamicImportFetchRetry = createReloadGuard(
  "linky.boot.dynamic_import_fetch_reload.v3",
  1,
);

const isLocalDevOrigin = (): boolean => {
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
};

const isDynamicImportFetchError = (value: unknown): boolean => {
  const message = getUnknownErrorMessage(value, "").toLowerCase();
  return (
    message.includes("failed to fetch dynamically imported module") ||
    message.includes("error loading dynamically imported module")
  );
};

const recoverFromLocalDynamicImportFetch = async (
  stage: string,
  error: unknown,
): Promise<boolean> => {
  if (
    stage !== "import-app" ||
    !isLocalDevOrigin() ||
    !isDynamicImportFetchError(error) ||
    !dynamicImportFetchRetry.canRetry()
  ) {
    return false;
  }

  dynamicImportFetchRetry.markRetry();
  console.warn(
    "[linky][boot] retrying after dev dynamic import fetch failure",
    {
      href: window.location.href,
    },
  );

  if ("serviceWorker" in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations
        .filter((registration) => {
          return new URL(registration.scope).origin === window.location.origin;
        })
        .map((registration) => registration.unregister()),
    );
  }

  if ("caches" in globalThis) {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
  }

  window.location.reload();
  return true;
};

const getBootErrorText = () => {
  const language = navigator.language.toLowerCase();
  if (language.startsWith("cs")) {
    return {
      details: "Podrobnosti",
      download: "Stáhnout diagnostiku",
      reload: "Vyčistit cache a načíst znovu",
      stage: "Aplikace se zastavila ve fázi",
      temporary: "Pokračovat v dočasné relaci",
      temporaryDescription:
        "Lokální úložiště neodpovídá. Dočasná relace načte synchronizovaná data, ale nové změny se na tomto zařízení neuloží.",
      title: "Chyba při spuštění",
    };
  }
  if (language.startsWith("de")) {
    return {
      details: "Details",
      download: "Diagnose herunterladen",
      reload: "Cache leeren und neu laden",
      stage: "Die App wurde in dieser Phase angehalten",
      temporary: "Mit temporärer Sitzung fortfahren",
      temporaryDescription:
        "Der lokale Speicher antwortet nicht. Synchronisierte Daten werden geladen, neue Änderungen aber nicht auf diesem Gerät gespeichert.",
      title: "Startfehler",
    };
  }
  if (language.startsWith("pt")) {
    return {
      details: "Detalhes",
      download: "Baixar diagnóstico",
      reload: "Limpar cache e recarregar",
      stage: "O aplicativo parou na etapa",
      temporary: "Continuar em uma sessão temporária",
      temporaryDescription:
        "O armazenamento local não responde. Uma sessão temporária carrega os dados sincronizados, mas as novas alterações não ficam salvas neste aparelho.",
      title: "Erro ao iniciar",
    };
  }
  if (language.startsWith("sk")) {
    return {
      details: "Podrobnosti",
      download: "Stiahnuť diagnostiku",
      reload: "Vyčistiť cache a načítať znova",
      stage: "Aplikácia sa zastavila vo fáze",
      temporary: "Pokračovať v dočasnej relácii",
      temporaryDescription:
        "Lokálne úložisko neodpovedá. Dočasná relácia načíta synchronizované dáta, ale nové zmeny sa na tomto zariadení neuložia.",
      title: "Chyba pri spustení",
    };
  }
  return {
    details: "Details",
    download: "Download diagnostics",
    reload: "Clear cache and reload",
    stage: "The app stopped at stage",
    temporary: "Continue with temporary session",
    temporaryDescription:
      "Local storage is not responding. Synced data will load, but new changes will not be saved on this device.",
    title: "Boot error",
  };
};

const bootTheme = themes[getColorMode()];

const bootFont = (
  variant: TextVariant,
  weight: keyof typeof fontWeight = typography.weight[variant],
): string =>
  `font:${fontWeight[weight]} ${typography.size[variant]}px/${typography.lineHeight[variant]}px ${fontFamily.body}`;

const bootButtonStyle = (variant: "primary" | "secondary"): string =>
  [
    "border:0",
    `border-radius:${radius.control}px`,
    `padding:${space.md}px ${space.lg}px`,
    `background:${variant === "primary" ? bootTheme.accent : bootTheme.surfaceRaised}`,
    `color:${variant === "primary" ? bootTheme.onAccent : bootTheme.color}`,
    bootFont("label", "bold"),
    "cursor:pointer",
  ].join(";");

const bootCodeStyle = (color: string, background: string): string =>
  `overflow:auto;color:${color};background:${background};padding:${space.md}px;white-space:pre-wrap;border-radius:${radius.sm}px`;

const signalBootFailure = (): void => {
  window.dispatchEvent(new Event("linky-boot-failed"));
};

const renderBootError = (error: unknown, source: string) => {
  removeMovingDataNotice();
  recordBootError(error, source);
  signalBootFailure();
  const root = document.getElementById("root");
  if (!root) return;

  const text = getBootErrorText();
  const snapshot = getBootDiagnosticSnapshot();
  const panel = document.createElement("div");
  panel.style.cssText = `min-height:100vh;overflow:auto;padding:${space.xxxl}px ${space.xxl}px;background:${bootTheme.background};color:${bootTheme.colorStrong};font-family:${fontFamily.mono}`;

  const title = document.createElement("h1");
  title.style.cssText = `${bootFont("heading")};margin:0 0 ${space.lg}px`;
  title.textContent = text.title;

  const stage = document.createElement("p");
  stage.style.cssText = `${bootFont("label")};margin:0 0 ${space.md}px`;
  stage.textContent = `${text.stage}: ${snapshot.currentStage}`;

  const message = document.createElement("pre");
  message.style.cssText = bootCodeStyle(bootTheme.danger, bootTheme.surface);
  message.textContent = formatBootError(error);

  const summary = document.createElement("details");
  summary.style.cssText = `margin-top:${space.md}px`;
  const summaryTitle = document.createElement("summary");
  summaryTitle.style.cssText = `cursor:pointer;${bootFont("label")}`;
  summaryTitle.textContent = text.details;
  const summaryBody = document.createElement("pre");
  summaryBody.style.cssText = bootCodeStyle(bootTheme.color, bootTheme.surface);
  summaryBody.textContent = JSON.stringify(snapshot, null, 2);
  summary.append(summaryTitle, summaryBody);
  panel.append(title, stage, message, summary);

  const actions = document.createElement("div");
  actions.style.cssText = `display:flex;flex-wrap:wrap;gap:${space.sm}px;margin-top:${space.lg}px`;

  const isAccountKeyError =
    getErrorName(error) === "AppMnemonicUnreadable" ||
    getErrorName(error) === "InvalidAppMnemonic";

  if (
    !isAccountKeyError &&
    (snapshot.currentStage === "open-evolu" ||
      snapshot.currentStage === "await-initial-local-data")
  ) {
    const temporaryDescription = document.createElement("p");
    temporaryDescription.style.cssText = `${bootFont("label", "regular")};color:${bootTheme.colorSubtle};margin:${space.lg}px 0 0`;
    temporaryDescription.textContent = text.temporaryDescription;
    panel.append(temporaryDescription);

    const temporary = document.createElement("button");
    temporary.type = "button";
    temporary.style.cssText = bootButtonStyle("primary");
    temporary.textContent = text.temporary;
    temporary.addEventListener("click", () => {
      temporary.disabled = true;
      enableInMemoryEvoluStorageForSession();
      window.location.reload();
    });
    actions.append(temporary);
  }

  const download = document.createElement("button");
  download.type = "button";
  download.style.cssText = bootButtonStyle("primary");
  download.textContent = text.download;
  download.addEventListener("click", () => {
    void downloadBootDiagnostics();
  });

  const reload = document.createElement("button");
  reload.type = "button";
  reload.style.cssText = bootButtonStyle("secondary");
  reload.textContent = text.reload;
  reload.addEventListener("click", () => {
    reload.disabled = true;
    window.dispatchEvent(new Event("linky-clear-cache-and-reload"));
  });

  actions.append(download, reload);
  panel.append(actions);
  root.replaceChildren(panel);
};

const TEMPORARY_SESSION_PROMPT_ID = "linky-temporary-session-prompt";

// Full-screen overlay asking the user to opt into an in-memory session when
// OPFS is unavailable or unresponsive. Resolves on the button click; never
// resolves if the user keeps waiting (a recovered probe dismisses it instead).
const showTemporarySessionPrompt = (issue: OpfsProbeIssue): Promise<void> => {
  const isCzech = navigator.language.toLowerCase().startsWith("cs");

  const panel = document.createElement("div");
  panel.id = TEMPORARY_SESSION_PROMPT_ID;
  panel.style.cssText = `position:fixed;inset:0;z-index:${zIndex.toast};display:grid;place-items:center;padding:${space.xxl}px;background:${bootTheme.background};color:${bootTheme.colorStrong};font-family:${fontFamily.body};text-align:center`;

  const content = document.createElement("div");
  content.style.cssText = `display:grid;gap:${space.md}px;max-width:${size.sheetWidth}px;justify-items:center`;

  const title = document.createElement("h1");
  title.style.cssText = `${bootFont("title")};margin:0`;
  title.textContent =
    issue === "unavailable"
      ? isCzech
        ? "Úložiště zařízení není dostupné"
        : "Device storage is unavailable"
      : isCzech
        ? "Načítání trvá déle než obvykle"
        : "Loading is taking longer than usual";

  const description = document.createElement("p");
  description.style.cssText = `${bootFont("label", "regular")};color:${bootTheme.colorSubtle};margin:0`;
  description.textContent =
    issue === "unavailable"
      ? isCzech
        ? "Tento prohlížeč nemůže na tomto zařízení ukládat data aplikace (typické pro anonymní režim). Můžete pokračovat v dočasné relaci — synchronizovaná data se načtou, ale na tomto zařízení se nic neuloží."
        : "This browser can't save app data on this device (typical for private browsing). You can continue with a temporary session — your synced data will still load, but nothing will be saved on this device."
      : isCzech
        ? "Úložiště zařízení zatím neodpovídá. Můžete počkat, nebo pokračovat v dočasné relaci — synchronizovaná data se načtou, ale na tomto zařízení se nic neuloží."
        : "This device's storage isn't responding yet. You can keep waiting, or continue with a temporary session — your synced data will still load, but nothing will be saved on this device.";

  const continueButton = document.createElement("button");
  continueButton.type = "button";
  continueButton.style.cssText = bootButtonStyle("primary");
  continueButton.textContent = isCzech
    ? "Pokračovat v dočasné relaci"
    : "Continue with temporary session";

  content.append(title, description, continueButton);
  panel.append(content);
  document.body.append(panel);

  return new Promise((resolve) => {
    continueButton.addEventListener(
      "click",
      () => {
        continueButton.disabled = true;
        resolve();
      },
      { once: true },
    );
  });
};

const removeTemporarySessionPrompt = () => {
  document.getElementById(TEMPORARY_SESSION_PROMPT_ID)?.remove();
};

const getEvoluBootText = () => {
  const language = navigator.language.toLowerCase();
  if (language.startsWith("cs"))
    return {
      movingTitle: "Přesouváme vaše data",
      movingDescription:
        "Linky přesouvá vaše data do nového úložiště. U velkého účtu to může trvat několik minut. Nechte tuto obrazovku otevřenou.",
      tabsTitle: "Linky je otevřené v jiné záložce",
      tabsDescription:
        "Zavřete ostatní záložky s Linky a načtěte stránku znovu.",
      reload: "Načíst znovu",
    };
  if (language.startsWith("de"))
    return {
      movingTitle: "Deine Daten werden umgezogen",
      movingDescription:
        "Linky zieht deine Daten in den neuen Speicher um. Bei einem großen Konto kann das einige Minuten dauern. Lass diesen Bildschirm geöffnet.",
      tabsTitle: "Linky ist in einem anderen Tab geöffnet",
      tabsDescription: "Schließe die anderen Tabs mit Linky und lade neu.",
      reload: "Neu laden",
    };
  if (language.startsWith("pt"))
    return {
      movingTitle: "Movendo seus dados",
      movingDescription:
        "O Linky está movendo seus dados para o novo armazenamento. Em uma conta grande, isso pode levar alguns minutos. Mantenha esta tela aberta.",
      tabsTitle: "O Linky está aberto em outra aba",
      tabsDescription: "Feche as outras abas do Linky e recarregue.",
      reload: "Recarregar",
    };
  if (language.startsWith("sk"))
    return {
      movingTitle: "Presúvame vaše dáta",
      movingDescription:
        "Linky presúva vaše dáta do nového úložiska. Pri veľkom účte to môže trvať niekoľko minút. Nechajte túto obrazovku otvorenú.",
      tabsTitle: "Linky je otvorené v inej karte",
      tabsDescription:
        "Zatvorte ostatné karty s Linky a načítajte stránku znova.",
      reload: "Načítať znova",
    };
  return {
    movingTitle: "Moving your data",
    movingDescription:
      "Linky is moving your data to its new storage. On a large account this can take a few minutes. Keep this screen open.",
    tabsTitle: "Linky is open in another tab",
    tabsDescription: "Close Linky's other tabs and reload.",
    reload: "Reload",
  };
};

/** A full-screen boot message: a title, a description and an optional button. */
const bootMessagePanel = (
  title: string,
  description: string,
  action?: { readonly label: string; readonly onPress: () => void },
): HTMLElement => {
  const panel = document.createElement("div");
  panel.style.cssText = `position:fixed;inset:0;z-index:${zIndex.toast};display:grid;place-items:center;padding:${space.xxl}px;background:${bootTheme.background};color:${bootTheme.colorStrong};font-family:${fontFamily.body};text-align:center`;
  const content = document.createElement("div");
  content.style.cssText = `display:grid;gap:${space.md}px;max-width:${size.sheetWidth}px;justify-items:center`;
  const heading = document.createElement("h1");
  heading.style.cssText = `${bootFont("title")};margin:0`;
  heading.textContent = title;
  const text = document.createElement("p");
  text.style.cssText = `${bootFont("label", "regular")};color:${bootTheme.colorSubtle};margin:0`;
  text.textContent = description;
  content.append(heading, text);
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.style.cssText = bootButtonStyle("primary");
    button.textContent = action.label;
    button.addEventListener("click", action.onPress, { once: true });
    content.append(button);
  }
  panel.append(content);
  return panel;
};

const MOVING_DATA_NOTICE_ID = "linky-moving-data-notice";

const showMovingDataNotice = () => {
  const text = getEvoluBootText();
  const panel = bootMessagePanel(text.movingTitle, text.movingDescription);
  panel.id = MOVING_DATA_NOTICE_ID;
  panel.setAttribute("role", "status");
  document.body.append(panel);
};

const removeMovingDataNotice = () => {
  document.getElementById(MOVING_DATA_NOTICE_ID)?.remove();
};

// Another tab, such as one still on the Evolu 7 build, holds the database or the shared worker.
const OTHER_TAB_ERRORS = new Set([
  "DatabaseHeldError",
  "OtherBuildRunningError",
]);

/** The Evolu error a failed boot carries, also as the cause of the error Evolu threw. */
const evoluBootError = (error: unknown): EvoluError | null => {
  for (
    let current: unknown = error;
    isRecord(current);
    current = current.cause ?? current.error
  )
    if (isEvoluError(current)) return current;
  return null;
};

const isEvoluError = (value: unknown): value is EvoluError =>
  isRecord(value) &&
  typeof value.type === "string" &&
  [
    "DatabaseHeldError",
    "OtherBuildRunningError",
    "UnsupportedDbVersionError",
  ].includes(value.type);

const renderEvoluBootError = (error: EvoluError) => {
  if (!OTHER_TAB_ERRORS.has(error.type)) {
    renderBootError(error, "evolu");
    return;
  }
  recordBootError(error, "evolu");
  signalBootFailure();
  removeMovingDataNotice();
  const text = getEvoluBootText();
  document.getElementById("root")?.replaceChildren(
    bootMessagePanel(text.tabsTitle, text.tabsDescription, {
      label: text.reload,
      onPress: () => window.location.reload(),
    }),
  );
};

const WIPE_WALLET_LOCK_TIMEOUT_MS = 30_000;
const WIPE_OPEN_TIMEOUT_MS = 15_000;
// Last-resort bound for an unresponsive tab leader during deleteDatabase():
// covers worst-case DbWorker startup waits (3 × 10 s databaseHeldTimeout) +
// Evolu's 30 s deleteDatabaseWithDbWorkerTimeout + 30 s delivery margin.
const WIPE_DELETE_TIMEOUT_MS = 90_000;

const raceWithEvoluError = <T,>(
  work: Promise<T>,
  evoluError: {
    readonly get: () => EvoluError | null;
    readonly subscribe: (listener: () => void) => () => void;
  },
  matches: (error: EvoluError) => boolean = () => true,
): Promise<T> =>
  new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      fn();
    };
    const checkError = () => {
      const error = evoluError.get();
      if (error !== null && matches(error))
        finish(() =>
          reject(new Error("Could not wipe local database", { cause: error })),
        );
    };
    const unsubscribe = evoluError.subscribe(checkError);
    checkError();
    if (settled) return;
    void work.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });

const bootstrap = async () => {
  let stage = "init";
  const setStage = (nextStage: string): void => {
    stage = nextStage;
    recordBootStage(nextStage);
  };
  setStage(stage);
  let appCommitRecorded = false;
  // Surface a stuck-loading state with the last completed boot stage so we
  // can tell whether bootstrap froze in dynamic imports, polyfills, or the
  // first render. Mostly catches iOS Safari private-mode quirks where a
  // dependency hangs without throwing.
  let stuckTimer = 0;
  const armStuckTimer = () => {
    stuckTimer = window.setTimeout(() => {
      renderBootError(
        new Error(`Boot stuck after 15s at stage: ${stage}`),
        "boot-watchdog",
      );
    }, 15_000);
  };
  armStuckTimer();
  // Boot waits on the user or on moving data; neither watchdog may replace the screen meanwhile.
  const pauseWatchdogs = () => {
    window.clearTimeout(stuckTimer);
    window.dispatchEvent(new Event("linky-boot-paused"));
  };
  const resumeWatchdogs = () => {
    armStuckTimer();
    window.dispatchEvent(new Event("linky-boot-resumed"));
  };
  try {
    console.log("[linky][boot] start");
    setStage("polyfills");
    installIosViewportHeal();
    console.log("[linky][boot] polyfills done");

    if (isLogoutPending()) {
      setStage("logout-wipe");
      await finishPendingLogout();
      window.location.reload();
      return;
    }
    onLogoutInAnotherTab(() => window.location.reload());
    window.addEventListener("storage", (event) => {
      if (event.key === EVOLU_WIPE_PENDING_STORAGE_KEY && event.newValue)
        reloadAfterWalletWork();
    });

    if (Capacitor.isNativePlatform()) {
      setStage("secret-backfill");
      await import("./platform/nativeSecretBackfill")
        .then(({ backfillNativeSecrets }) => backfillNativeSecrets())
        .catch((error: unknown) => {
          console.warn("[linky][boot] native secret backfill skipped", error);
        });
    }

    setStage("storage-compat");
    let storagePromptShown = false;
    await prepareEvoluWebStorage({
      requestInMemoryConsent: (issue) => {
        // The prompt waits for a user decision; pause both boot watchdogs so
        // neither the stuck-boot error nor the index.html shell recovery
        // reload replaces the screen in the meantime.
        storagePromptShown = true;
        pauseWatchdogs();
        return showTemporarySessionPrompt(issue);
      },
    });
    if (storagePromptShown) {
      removeTemporarySessionPrompt();
      resumeWatchdogs();
    }
    console.log("[linky][boot] storage compatibility checked", {
      inMemory: shouldUseInMemoryEvoluStorage(),
    });

    setStage("import-app");
    const [
      { default: App },
      { ErrorBoundary },
      { makeAppRegistry, RegistryContext },
      { evoluRelaySettingsAtom, openSessionEvolu },
      { primeInitialLocalData },
      { makeWebPlatformPorts },
      { loadSession },
      { mirrorPushNsec },
    ] = await Promise.all([
      import("./App"),
      import("./ErrorBoundary"),
      import("@linky-fit/linky-core/registry"),
      import("@linky-fit/linky-core/state/session/evolu"),
      import("@linky-fit/linky-core/state/session/initialLocalData"),
      import("./platform/ports.web"),
      import("@linky-fit/linky-core/platform/session"),
      import("@linky-fit/linky/platform/pushNsecMirror.web"),
    ]);
    console.log("[linky][boot] app modules loaded");

    setStage("load-session");
    const ports = makeWebPlatformPorts();
    const session = await loadSession(ports);
    mirrorPushNsec(session);
    console.log("[linky][boot] session loaded", { session: session._tag });

    // Only a signed-in session opens the database. Preserve a pending wipe across
    // transient `SecretsUnavailable` boots so it still runs once secure storage recovers.
    const signedIn = session._tag === "SignedIn";
    if (
      session._tag === "SignedOut" &&
      safeLocalStorageGet(EVOLU_WIPE_PENDING_STORAGE_KEY)
    )
      safeLocalStorageRemove(EVOLU_WIPE_PENDING_STORAGE_KEY);
    // The native beacon outlives the page, so a signed-out boot stops whatever an earlier page left running.
    if (session._tag === "SignedOut" && Capacitor.isNativePlatform())
      await import("./platform/nativeBridge").then(({ stopNativeBeacon }) =>
        stopNativeBeacon(),
      );
    const registry = makeAppRegistry({ ports, session });
    // Built on every boot: building it migrates the stored relay list once.
    registry.get(evoluRelaySettingsAtom);
    if (signedIn) {
      setStage("import-evolu");
      const [
        { createEvoluRun, registerEvoluWorkerProbe },
        { appOwnerFromMnemonic },
        {
          generateDbNameFromMnemonic,
          markAwaitingFirstHydration,
          openLinkyEvolu,
          toEvoluTransports,
        },
        { probeLocalDatabase },
      ] = await Promise.all([
        import("./platform/evolu.web"),
        import("@linky-fit/linksync"),
        import("@linky-fit/linksync/evolu"),
        import("./evolu"),
      ]);
      const memoryOnly = shouldUseInMemoryEvoluStorage();
      if (!memoryOnly && safeLocalStorageGet(EVOLU_WIPE_PENDING_STORAGE_KEY)) {
        const pending = readPendingEvoluWipe();
        const currentMnemonicOwner =
          session.secrets.appMnemonic !== null
            ? appOwnerFromMnemonic(session.secrets.appMnemonic)
            : null;
        if (
          pending === null ||
          (currentMnemonicOwner !== null &&
            currentMnemonicOwner.id !== pending.ownerId)
        ) {
          safeLocalStorageRemove(EVOLU_WIPE_PENDING_STORAGE_KEY);
        } else {
          setStage("evolu-wipe");
          pauseWatchdogs();
          // Abort queued wipe locks and dispose any active wipe run (which owns
          // the opened Evolu/EvoluApp instance and deps via `run.defer`) on
          // persisted `pagehide` so a bfcache-frozen tab never strands
          // `linky.evoluWipe` or `linky.walletWork`; `EVOLU_WIPE_PENDING_STORAGE_KEY`
          // stays set so a sibling tab or the next boot retries cleanly.
          const pageHideAbort = new AbortController();
          let activeWipeRun: AsyncDisposable | null = null;
          const raceWithPageHide = <T,>(work: Promise<T>): Promise<T> => {
            if (pageHideAbort.signal.aborted) {
              return Promise.reject(
                new Error("Page entered back-forward cache"),
              );
            }
            return new Promise<T>((resolve, reject) => {
              const onAbort = () =>
                reject(new Error("Page entered back-forward cache"));
              pageHideAbort.signal.addEventListener("abort", onAbort, {
                once: true,
              });
              void work.then(
                (value) => {
                  pageHideAbort.signal.removeEventListener("abort", onAbort);
                  resolve(value);
                },
                (error: unknown) => {
                  pageHideAbort.signal.removeEventListener("abort", onAbort);
                  reject(error);
                },
              );
            });
          };
          const onWipePageHide = (event: PageTransitionEvent) => {
            if (!event.persisted) return;
            pageHideAbort.abort();
            void Promise.resolve(activeWipeRun?.[Symbol.asyncDispose]()).catch(
              () => {},
            );
            window.addEventListener(
              "pageshow",
              (showEvent) => {
                if (showEvent.persisted) window.location.reload();
              },
              { once: true },
            );
          };
          window.addEventListener("pagehide", onWipePageHide);
          let wiped = false;
          try {
            wiped = await navigator.locks.request(
              "linky.evoluWipe",
              { signal: pageHideAbort.signal },
              async () => {
                if (pageHideAbort.signal.aborted) return false;
                // Wait for any sibling tab's in-flight wallet operations to finish
                // (shared lock) and reload before deleting the local database.
                let lockGranted = false;
                try {
                  return await navigator.locks.request(
                    WALLET_WORK_LOCK_NAME,
                    {
                      mode: "exclusive",
                      signal: AbortSignal.any([
                        AbortSignal.timeout(WIPE_WALLET_LOCK_TIMEOUT_MS),
                        pageHideAbort.signal,
                      ]),
                    },
                    async () => {
                      lockGranted = true;
                      if (pageHideAbort.signal.aborted) return false;
                      const currentPending = readPendingEvoluWipe();
                      if (
                        currentPending === null ||
                        currentPending.token !== pending.token
                      )
                        return false;
                      if (
                        session.degraded &&
                        session.unreadable.has("appMnemonic")
                      ) {
                        const { AppMnemonicUnreadable } =
                          await import("@linky-fit/linky-core/state/session/evolu");
                        throw new AppMnemonicUnreadable();
                      }
                      const hasEvoluRelay =
                        toEvoluTransports(
                          registry.get(evoluRelaySettingsAtom).activeUrls(),
                        ).length > 0;
                      let pendingWipeFailure: Error | null = null;
                      let rejectWipeSignal: ((error: Error) => void) | null =
                        null;
                      const wipeSignal = new Promise<never>(
                        (_resolve, reject) => {
                          rejectWipeSignal = reject;
                        },
                      );
                      // Swallow rejection if the race already settled on the main path.
                      wipeSignal.catch(() => {});
                      const failWipeNow = (error: Error) => {
                        if (pendingWipeFailure !== null) return;
                        pendingWipeFailure = error;
                        rejectWipeSignal?.(error);
                      };
                      let lastRefusalReloads = safeSessionStorageGet(
                        "evolu:refusal-reloads",
                      );
                      const wipeRun = createEvoluRun({
                        reloadApp: () => {
                          if (pageHideAbort.signal.aborted) return;
                          // `UnsupportedDbVersionError` first refusal and `BuildWaiting`
                          // write their sessionStorage markers right before calling
                          // `reloadApp` while the SharedWorker can still finish deleting.
                          const refusalReloads = safeSessionStorageGet(
                            "evolu:refusal-reloads",
                          );
                          if (refusalReloads !== lastRefusalReloads) {
                            lastRefusalReloads = refusalReloads;
                            return;
                          }
                          if (
                            safeSessionStorageGet("evolu:automatic-reload") ===
                            "1"
                          ) {
                            safeSessionStorageRemove("evolu:automatic-reload");
                            return;
                          }
                          // WebKit SharedWorker restart (bug 318873) calls `reloadApp`
                          // without either marker and drops the new connection.
                          failWipeNow(
                            new Error(
                              "Local database worker restarted while wiping",
                            ),
                          );
                        },
                        // One-tab fallback when another tab holds the worker lock:
                        // fail cleanly instead of blocking on alert() with locks held.
                        onSharedWorkerUnsupported: () => {
                          failWipeNow(
                            new Error(
                              "Close other Linky tabs to finish wiping local storage",
                              {
                                cause: {
                                  type: "DatabaseHeldError",
                                  name: generateDbNameFromMnemonic(
                                    session.secrets.appMnemonic,
                                  ),
                                },
                              },
                            ),
                          );
                        },
                      });
                      activeWipeRun = wipeRun;
                      let stopDeleteErrorWatch: (() => void) | null = null;
                      let openTimeoutId: number | null = null;
                      let deleteTimeoutId: number | null = null;
                      try {
                        openTimeoutId = window.setTimeout(() => {
                          openTimeoutId = null;
                          failWipeNow(
                            new Error(
                              "Timed out opening local database for wipe",
                            ),
                          );
                        }, WIPE_OPEN_TIMEOUT_MS);
                        const openPromise = openLinkyEvolu(wipeRun, {
                          mnemonic: session.secrets.appMnemonic,
                          relayUrls: [],
                          memoryOnly: false,
                          onDatabaseDeleted: () => {},
                        });
                        // Swallow late rejection if pagehide already aborted the wait.
                        openPromise.catch(() => {});
                        const evolu = await raceWithPageHide(
                          Promise.race([
                            raceWithEvoluError(
                              openPromise,
                              wipeRun.deps.evoluError,
                            ),
                            wipeSignal,
                          ]),
                        );
                        if (openTimeoutId !== null) {
                          window.clearTimeout(openTimeoutId);
                          openTimeoutId = null;
                        }
                        if (pageHideAbort.signal.aborted) return false;
                        if (evolu.appOwner.id !== currentPending.ownerId) {
                          if (
                            readPendingEvoluWipe()?.token ===
                            currentPending.token
                          )
                            safeLocalStorageRemove(
                              EVOLU_WIPE_PENDING_STORAGE_KEY,
                            );
                          return false;
                        }
                        if (hasEvoluRelay) {
                          let wroteMarker = false;
                          markAwaitingFirstHydration(
                            {
                              getItem: safeLocalStorageGet,
                              setItem: (key, value) => {
                                if (!tryLocalStorageSet(key, value)) {
                                  throw new Error(
                                    "Could not persist hydration guard before wiping local database",
                                  );
                                }
                                wroteMarker = true;
                              },
                              removeItem: safeLocalStorageRemove,
                            },
                            evolu.appOwner.mnemonic,
                          );
                          if (!wroteMarker) {
                            throw new Error(
                              "Could not persist hydration guard before wiping local database",
                            );
                          }
                        }
                        if (pageHideAbort.signal.aborted) return false;
                        // Fail immediately only on pre-connection / worker-script load
                        // errors; database startup refusals still let Evolu finish
                        // `deleteDatabase()` within its own bounded window.
                        const watchDeleteError = () => {
                          const error = wipeRun.deps.evoluError.get();
                          if (error === null) return;
                          const isWorkerScriptLoadFailure =
                            error.type === "UnknownError" &&
                            isRecord(error.error) &&
                            (error.error.message ===
                              "The SharedWorker failed to load." ||
                              (typeof error.error.filename === "string" &&
                                typeof error.error.lineno === "number"));
                          if (
                            error.type === "OtherBuildRunningError" ||
                            isWorkerScriptLoadFailure
                          ) {
                            failWipeNow(
                              new Error("Could not wipe local database", {
                                cause: error,
                              }),
                            );
                          }
                        };
                        stopDeleteErrorWatch =
                          wipeRun.deps.evoluError.subscribe(watchDeleteError);
                        watchDeleteError();
                        if (pendingWipeFailure !== null)
                          throw pendingWipeFailure;
                        deleteTimeoutId = window.setTimeout(() => {
                          deleteTimeoutId = null;
                          failWipeNow(
                            new Error("Timed out wiping local database"),
                          );
                        }, WIPE_DELETE_TIMEOUT_MS);
                        const deleted = await Promise.race([
                          evolu.deleteDatabase(),
                          wipeSignal,
                        ]);
                        if (!deleted.ok) {
                          if (pageHideAbort.signal.aborted) return false;
                          throw new Error("Could not wipe local database", {
                            cause: deleted.error,
                          });
                        }
                        if (
                          readPendingEvoluWipe()?.token === currentPending.token
                        )
                          safeLocalStorageRemove(
                            EVOLU_WIPE_PENDING_STORAGE_KEY,
                          );
                        return true;
                      } finally {
                        stopDeleteErrorWatch?.();
                        if (openTimeoutId !== null)
                          window.clearTimeout(openTimeoutId);
                        if (deleteTimeoutId !== null)
                          window.clearTimeout(deleteTimeoutId);
                        activeWipeRun = null;
                        await wipeRun[Symbol.asyncDispose]();
                      }
                    },
                  );
                } catch (error) {
                  if (pageHideAbort.signal.aborted) return false;
                  if (
                    !lockGranted &&
                    isRecord(error) &&
                    error.name === "TimeoutError"
                  ) {
                    throw new Error(
                      "Close other Linky tabs to finish wiping local storage",
                      {
                        cause: {
                          type: "DatabaseHeldError",
                          name: generateDbNameFromMnemonic(
                            session.secrets.appMnemonic,
                          ),
                        },
                      },
                    );
                  }
                  throw error;
                }
              },
            );
          } catch (error) {
            if (!pageHideAbort.signal.aborted) throw error;
          } finally {
            window.removeEventListener("pagehide", onWipePageHide);
          }
          if (pageHideAbort.signal.aborted) return;
          if (wiped) {
            window.location.reload();
            return;
          }
          resumeWatchdogs();
        }
      }
      const run = createEvoluRun();
      let otherTabBootErrorShown = false;
      const reportEvoluError = () => {
        const error = run.deps.evoluError.get();
        if (appCommitRecorded) return;
        if (error !== null) {
          pauseWatchdogs();
          if (OTHER_TAB_ERRORS.has(error.type)) otherTabBootErrorShown = true;
          renderEvoluBootError(error);
        } else if (otherTabBootErrorShown) {
          window.location.reload();
        }
      };
      run.deps.evoluError.subscribe(reportEvoluError);
      reportEvoluError();
      setStage("open-evolu");
      // Evolu 8 moves the Evolu 7 database in before it answers a query, which takes long on a big account.
      const moving =
        !memoryOnly &&
        (await hasEvolu7Database(
          generateDbNameFromMnemonic(session.secrets.appMnemonic),
        ));
      if (moving) {
        pauseWatchdogs();
        showMovingDataNotice();
      }
      const { evolu } = await openSessionEvolu(registry, run, { memoryOnly });
      registerEvoluWorkerProbe(run, evolu);
      await probeLocalDatabase(evolu, run);
      if (moving) {
        removeMovingDataNotice();
        resumeWatchdogs();
      }
      console.log("[linky][boot] evolu opened", { moved: moving });
    }
    if (isDevBuild || isE2eBuild) {
      const { installLinkyE2eHooks } =
        await import("./devtools/e2e/installLinkyE2eHooks");
      installLinkyE2eHooks(registry);
    }

    setStage("await-initial-local-data");
    if (signedIn) await primeInitialLocalData(registry);
    const root = createRoot(document.getElementById("root")!);
    const recordAppCommit = () => {
      if (appCommitRecorded) return;
      appCommitRecorded = true;
      setStage("mounted");
      window.clearTimeout(stuckTimer);
      appHasMounted = true;
      window.dispatchEvent(new Event("linky-app-mounted"));
      dynamicImportFetchRetry.clear();
      if (Capacitor.getPlatform() === "android" && !isDevBuild) {
        void import("./platform/nativeLiveUpdate").then(
          ({ startNativeLiveUpdates }) => startNativeLiveUpdates(),
        );
      }
    };
    flushSync(() => {
      root.render(
        <StrictMode>
          <RegistryContext.Provider value={registry}>
            <ErrorBoundary
              onError={() => {
                window.clearTimeout(stuckTimer);
                signalBootFailure();
              }}
            >
              <BootCommitSignal onCommit={recordAppCommit} />
              <App />
            </ErrorBoundary>
          </RegistryContext.Provider>
        </StrictMode>,
      );
    });
    console.log("[linky][boot] render scheduled");
  } catch (error) {
    window.clearTimeout(stuckTimer);
    console.error(`Boot failed at stage ${stage}:`, error);
    if (await recoverFromLocalDynamicImportFetch(stage, error)) return;
    const evoluError = evoluBootError(error);
    if (evoluError !== null) {
      renderEvoluBootError(evoluError);
      return;
    }
    const message = `[stage: ${stage}] ${getUnknownErrorMessage(error, "unknown")}`;
    const wrapped =
      error instanceof Error
        ? Object.assign(error, { message })
        : new Error(message);
    renderBootError(wrapped, "bootstrap-catch");
  }
};

window.addEventListener("unhandledrejection", (event) => {
  if (isClipboardReadPermissionError(event.reason)) {
    event.preventDefault();
    return;
  }
  if (isBenignFetchAbortError(event.reason)) {
    event.preventDefault();
    return;
  }
  if (appHasMounted) {
    console.error("[linky] post-mount unhandled rejection", event.reason);
    return;
  }
  renderBootError(event.reason, "unhandled-rejection");
});

window.addEventListener("error", (event) => {
  const error = event.error ?? event.message;
  if (isClipboardReadPermissionError(error)) {
    event.preventDefault();
    return;
  }
  if (isBenignFetchAbortError(error)) {
    event.preventDefault();
    return;
  }
  if (appHasMounted) {
    console.error("[linky] post-mount window error", error);
    return;
  }
  renderBootError(error, "window-error");
});

void bootstrap();
