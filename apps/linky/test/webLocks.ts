export const makeWebLocks = () => {
  type Req = { name: string; mode: LockMode; grant: () => void };
  const held = new Map<string, LockMode[]>();
  const q: Req[] = [];
  const canGrant = (name: string, mode: LockMode, ahead: Req[]) => {
    const h = held.get(name) ?? [];
    const w = ahead.filter((r) => r.name === name);
    return mode === "exclusive"
      ? !h.length && !w.length
      : !h.includes("exclusive") && w.every((r) => r.mode === "shared");
  };
  const pump = () => {
    for (let i = 0; i < q.length; i += 1) {
      const r = q[i];
      if (!r || !canGrant(r.name, r.mode, q.slice(0, i))) continue;
      q.splice(i--, 1);
      r.grant();
    }
  };
  const request = <T>(
    name: string,
    a: LockOptions | ((lock: Lock | null) => T),
    b?: (lock: Lock | null) => T,
  ): Promise<Awaited<T>> => {
    const opts = typeof a === "function" ? {} : a;
    const cb = typeof a === "function" ? a : b;
    if (!cb) throw new TypeError("No lock callback");
    const mode = opts.mode ?? "exclusive";
    return new Promise<Awaited<T>>((resolve, reject) => {
      const run = (lock: Lock | null) => {
        if (lock) held.set(name, [...(held.get(name) ?? []), mode]);
        Promise.resolve()
          .then(async () => resolve(await cb(lock)))
          .catch(reject)
          .finally(() => {
            if (!lock) return;
            const h = held.get(name) ?? [];
            h.splice(h.indexOf(mode), 1);
            pump();
          });
      };
      const lock: Lock = { name, mode };
      if (opts.ifAvailable) return run(canGrant(name, mode, q) ? lock : null);
      if (opts.signal?.aborted)
        return reject(new DOMException("aborted", "AbortError"));
      const entry: Req = { name, mode, grant: () => run(lock) };
      opts.signal?.addEventListener("abort", () => {
        const i = q.indexOf(entry);
        if (i === -1) return;
        q.splice(i, 1);
        reject(new DOMException("aborted", "AbortError"));
        pump();
      });
      q.push(entry);
      pump();
    });
  };
  const holdInAnotherTab = async (name: string, mode: LockMode) => {
    let release = () => {};
    await new Promise<void>((ok) => {
      void request(
        name,
        { mode },
        () => (ok(), new Promise<void>((r) => (release = r))),
      );
    });
    return release;
  };
  return {
    request,
    query: () => Promise.resolve({ held: [], pending: [] }),
    holdInAnotherTab,
  };
};
