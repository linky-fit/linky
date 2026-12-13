const stripUrl = (v: string) => {
  try {
    const u = new URL(v);
    return `${u.origin}${u.pathname}`;
  } catch {
    return "[redacted URL]";
  }
};

export const redactDiagnosticText = (value: string): string =>
  value
    .replace(/https?:\/\/[^\s)]+/gi, stripUrl)
    .replace(/(?:%[0-9a-f]{2})+/gi, (e) => {
      try {
        return decodeURIComponent(e);
      } catch {
        return "[redacted encoded value]";
      }
    })
    .replace(
      /\b(?:[a-z]+(?:[\s,;+"']|\\[nrt"])+){11,}[a-z]+\b/gi,
      "[redacted recovery phrase]",
    )
    .replace(
      /\b(?:nsec|ncryptsec)1[023456789acdefghjklmnpqrstuvwxyz]+\b/gi,
      "[redacted secret key]",
    )
    .replace(/\bcashu[ab][a-z0-9_-]{20,}\b/gi, "[redacted cashu token]")
    .replace(/\b[0-9a-f]{64}\b/gi, "[redacted 32-byte value]");

export const stringifyDiagnosticValue = (value: unknown): string =>
  JSON.stringify(
    value,
    (_k, item: unknown) => {
      if (typeof item === "string") return redactDiagnosticText(item);
      if (
        Array.isArray(item) &&
        item.length >= 12 &&
        item.every(
          (w: unknown) => typeof w === "string" && /^[a-z]+$/i.test(w.trim()),
        )
      )
        return "[redacted recovery phrase]";
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const es = Object.entries(item);
        if (es.some(([k]) => redactDiagnosticText(k) !== k))
          return Object.fromEntries(
            es.map(([k, v]) => [redactDiagnosticText(k), v]),
          );
      }
      return item;
    },
    2,
  ) ?? "null";

export const readDiagnosticAttempt = (key: string): unknown => {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    const clean = stringifyDiagnosticValue(JSON.parse(raw));
    sessionStorage.setItem(key, clean);
    return JSON.parse(clean);
  } catch {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // ignore
    }
    return null;
  }
};

export const collectBootEnvironment = () => ({
  displayModeStandalone:
    typeof matchMedia === "function" &&
    matchMedia("(display-mode: standalone)").matches,
  documentVisibility: document.visibilityState,
  features: {
    broadcastChannel: typeof BroadcastChannel !== "undefined",
    cacheStorage: typeof caches !== "undefined",
    indexedDb: typeof indexedDB !== "undefined",
    locks: Boolean(navigator.locks),
    opfs: typeof navigator.storage?.getDirectory === "function",
    serviceWorker: "serviceWorker" in navigator,
    worker: typeof Worker !== "undefined",
  },
  language: redactDiagnosticText(navigator.language),
  online: typeof navigator.onLine === "boolean" ? navigator.onLine : null,
  page: {
    origin: location.origin,
    pathname: redactDiagnosticText(location.pathname),
  },
  screen: {
    devicePixelRatio,
    height: screen.height,
    viewportHeight: innerHeight,
    viewportWidth: innerWidth,
    width: screen.width,
  },
  secureContext: typeof isSecureContext === "boolean" ? isSecureContext : null,
  userAgent: redactDiagnosticText(navigator.userAgent),
});

export const downloadDiagnosticJson = (report: unknown): void => {
  const url = URL.createObjectURL(
    new Blob([stringifyDiagnosticValue(report)], {
      type: "application/json;charset=utf-8",
    }),
  );
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download: `linky-boot-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 1_000);
};
