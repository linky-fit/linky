export const shallowEqual = <T extends object>(a: T, b: T): boolean => {
  if (a === b) return true;
  let aCount = 0;
  for (const key in a) {
    aCount += 1;
    if (!Object.is(a[key], b[key])) return false;
  }
  let bCount = 0;
  for (const key in b) if (Object.hasOwn(b, key)) bCount += 1;
  return aCount === bCount;
};

export const sameItems = <T>(
  a: ReadonlyArray<T>,
  b: ReadonlyArray<T>,
): boolean =>
  a === b || (a.length === b.length && a.every((item, i) => item === b[i]));

export const keepUnchangedRows = <T extends { readonly id: string }>(
  previous: T[] | undefined,
  next: T[],
): T[] => {
  if (!previous) return next;
  if (sameItems(previous, next)) return previous;
  const previousById = new Map(previous.map((row) => [row.id, row]));
  let allSame = previous.length === next.length;
  const shared = next.map((row, i) => {
    const before = previousById.get(row.id);
    const chosen =
      before !== undefined && (before === row || shallowEqual(before, row))
        ? before
        : row;
    if (allSame && previous[i] !== chosen) allSame = false;
    return chosen;
  });
  return allSame ? previous : shared;
};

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

export const keepUnchangedSet = <T>(
  previous: ReadonlySet<T> | undefined,
  next: Set<T>,
): ReadonlySet<T> => {
  if (!previous || previous.size !== next.size) return next;
  for (const value of next) if (!previous.has(value)) return next;
  return previous;
};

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
