export const requestPersistentStorage = (): (() => void) => {
  const s = navigator.storage;
  if (!s?.persisted || !s.persist) return () => {};
  let cancelled = false;
  void (async () => {
    try {
      if (!(await s.persisted()) && !cancelled) await s.persist();
    } catch {
      // ignore
    }
  })();
  return () => {
    cancelled = true;
  };
};
