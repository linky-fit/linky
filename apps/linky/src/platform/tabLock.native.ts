/** Runs `fn`; one JS context has no other tabs to wait for. */
export const withTabLock = <T>(
  _key: string,
  fn: () => Promise<T>,
): Promise<T> => fn();
