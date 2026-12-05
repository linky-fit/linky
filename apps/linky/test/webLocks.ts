/**
 * The Web Locks API of one origin, as tabs share it: exclusive and shared
 * modes, `ifAvailable`, `signal`, and requests granted in order. Install it as
 * `navigator.locks` to run several "tabs" in one test.
 */
export const makeWebLocks = () => {
  interface Request {
    readonly name: string;
    readonly mode: LockMode;
    readonly grant: () => void;
  }
  const held = new Map<string, LockMode[]>();
  const queue: Request[] = [];

  const grantable = (name: string, mode: LockMode, ahead: Request[]) => {
    const holders = held.get(name) ?? [];
    const waiting = ahead.filter((request) => request.name === name);
    if (mode === "exclusive")
      return holders.length === 0 && waiting.length === 0;
    return (
      !holders.includes("exclusive") &&
      waiting.every((request) => request.mode === "shared")
    );
  };

  const pump = () => {
    for (let index = 0; index < queue.length; index += 1) {
      const request = queue[index];
      if (request === undefined) continue;
      if (!grantable(request.name, request.mode, queue.slice(0, index)))
        continue;
      queue.splice(index, 1);
      index -= 1;
      request.grant();
    }
  };

  const request = <T>(
    name: string,
    optionsOrCallback: LockOptions | ((lock: Lock | null) => T),
    maybeCallback?: (lock: Lock | null) => T,
  ): Promise<Awaited<T>> => {
    const options =
      typeof optionsOrCallback === "function" ? {} : optionsOrCallback;
    const callback =
      typeof optionsOrCallback === "function"
        ? optionsOrCallback
        : maybeCallback;
    if (callback === undefined) throw new TypeError("No lock callback");
    const mode = options.mode ?? "exclusive";
    return new Promise<Awaited<T>>((resolve, reject) => {
      const run = (lock: Lock | null) => {
        if (lock !== null) held.set(name, [...(held.get(name) ?? []), mode]);
        Promise.resolve()
          .then(async () => resolve(await callback(lock)))
          .catch(reject)
          .finally(() => {
            if (lock === null) return;
            const holders = held.get(name) ?? [];
            holders.splice(holders.indexOf(mode), 1);
            pump();
          });
      };
      const lock: Lock = { name, mode };
      if (options.ifAvailable) {
        run(grantable(name, mode, queue) ? lock : null);
        return;
      }
      if (options.signal?.aborted) {
        reject(new DOMException("aborted", "AbortError"));
        return;
      }
      const entry: Request = { name, mode, grant: () => run(lock) };
      options.signal?.addEventListener("abort", () => {
        const index = queue.indexOf(entry);
        if (index === -1) return;
        queue.splice(index, 1);
        reject(new DOMException("aborted", "AbortError"));
        pump();
      });
      queue.push(entry);
      pump();
    });
  };

  /** Holds `name` in `mode`, as another tab would, until the returned release runs. */
  const holdInAnotherTab = async (
    name: string,
    mode: LockMode,
  ): Promise<() => void> => {
    let release = () => {};
    await new Promise<void>((granted) => {
      void request(name, { mode }, () => {
        granted();
        return new Promise<void>((resolve) => (release = resolve));
      });
    });
    return release;
  };

  return {
    request,
    query: () => Promise.resolve({ held: [], pending: [] }),
    holdInAnotherTab,
  };
};
