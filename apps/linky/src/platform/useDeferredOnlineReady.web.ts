import React from "react";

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
