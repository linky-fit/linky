/** Asks the browser to keep the site's storage under pressure; returns the cancel. */
export const requestPersistentStorage = (): (() => void) => {
  const storage = navigator.storage;
  if (!storage?.persisted || !storage.persist) return () => {};

  let cancelled = false;
  void (async () => {
    try {
      const persisted = await storage.persisted();
      if (cancelled || persisted) return;

      await storage.persist();
      if (cancelled) return;

      await storage.persisted();
    } catch {
      // ignore
    }
  })();

  return () => {
    cancelled = true;
  };
};
