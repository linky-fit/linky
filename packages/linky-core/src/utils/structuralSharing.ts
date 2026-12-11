/** Both hold the same keys with `Object.is`-equal values. */
export const shallowEqual = <T extends object>(a: T, b: T): boolean => {
  if (a === b) return true;
  let aCount = 0;
  for (const key in a) {
    aCount += 1;
    if (!Object.is(a[key], b[key])) return false;
  }
  let bCount = 0;
  for (const key in b) {
    if (Object.hasOwn(b, key)) bCount += 1;
  }
  return aCount === bCount;
};

/** The same items in the same order. */
export const sameItems = <T>(
  a: ReadonlyArray<T>,
  b: ReadonlyArray<T>,
): boolean =>
  a === b ||
  (a.length === b.length && a.every((item, index) => item === b[index]));

/**
 * `next` with each row whose fields all equal those of the previous row with
 * its id replaced by that previous row, so memoized views of it stay put;
 * `previous` itself when no row changed. Rows hold only primitive fields.
 */
export const keepUnchangedRows = <T extends { readonly id: string }>(
  previous: T[] | undefined,
  next: T[],
): T[] => {
  if (!previous) return next;
  if (sameItems(previous, next)) return previous;
  const previousById = new Map<string, T>();
  for (let i = 0; i < previous.length; i += 1) {
    const row = previous[i]!;
    previousById.set(row.id, row);
  }
  let allSame = previous.length === next.length;
  const shared = new Array<T>(next.length);
  for (let i = 0; i < next.length; i += 1) {
    const row = next[i]!;
    const before = previousById.get(row.id);
    const chosen =
      before !== undefined && (before === row || shallowEqual(before, row))
        ? before
        : row;
    shared[i] = chosen;
    if (allSame && previous[i] !== chosen) allSame = false;
  }
  return allSame ? previous : shared;
};

/**
 * `next` with each list holding the same items as the previous list under its
 * key replaced by that list; `previous` itself when no list changed.
 */
export const keepUnchangedLists = <K, T>(
  previous: ReadonlyMap<K, T[]> | undefined,
  next: Map<K, T[]>,
): ReadonlyMap<K, T[]> => {
  if (!previous) return next;
  let changed = previous.size !== next.size;
  for (const [key, list] of next) {
    const before = previous.get(key);
    if (before && sameItems(before, list)) next.set(key, before);
    else changed = true;
  }
  return changed ? next : previous;
};

/** `previous` when both sets hold the exact same primitive values, otherwise `next`. */
export const keepUnchangedSet = <T>(
  previous: ReadonlySet<T> | undefined,
  next: Set<T>,
): ReadonlySet<T> => {
  if (!previous || previous.size !== next.size) return next;
  for (const value of next) if (!previous.has(value)) return next;
  return previous;
};

/** `previous` when both maps hold the exact same keys and `Object.is`-equal values. */
export const keepUnchangedMap = <K, V>(
  previous: ReadonlyMap<K, V> | undefined,
  next: Map<K, V>,
): ReadonlyMap<K, V> => {
  if (!previous || previous.size !== next.size) return next;
  for (const [key, value] of next) {
    if (!previous.has(key) || !Object.is(previous.get(key), value)) return next;
  }
  return previous;
};
