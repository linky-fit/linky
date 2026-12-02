// Minimal polyfills for Evolu 8 workers on older browser runtimes.
if (typeof Reflect.get(Set.prototype, "difference") !== "function") {
  Object.defineProperty(Set.prototype, "difference", {
    configurable: true,
    writable: true,
    value: function <T>(
      this: Set<T>,
      other: { has(value: T): boolean },
    ): Set<T> {
      const result = new Set<T>();
      for (const value of this) {
        if (!other.has(value)) result.add(value);
      }
      return result;
    },
  });
}

if (typeof Reflect.get(Promise, "withResolvers") !== "function") {
  Object.defineProperty(Promise, "withResolvers", {
    configurable: true,
    writable: true,
    value: function <T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    },
  });
}

if (typeof Reflect.get(Array.prototype, "toSorted") !== "function") {
  Object.defineProperty(Array.prototype, "toSorted", {
    configurable: true,
    writable: true,
    value: function <T>(
      this: ReadonlyArray<T>,
      compareFn?: (a: T, b: T) => number,
    ): T[] {
      return [...this].sort(compareFn);
    },
  });
}

if (typeof Reflect.get(Array.prototype, "toReversed") !== "function") {
  Object.defineProperty(Array.prototype, "toReversed", {
    configurable: true,
    writable: true,
    value: function <T>(this: ReadonlyArray<T>): T[] {
      return [...this].reverse();
    },
  });
}

if (typeof Reflect.get(Array.prototype, "toSpliced") !== "function") {
  Object.defineProperty(Array.prototype, "toSpliced", {
    configurable: true,
    writable: true,
    value: function <T>(
      this: ReadonlyArray<T>,
      start: number,
      deleteCount?: number,
      ...items: T[]
    ): T[] {
      const copy = [...this];
      if (deleteCount === undefined) {
        copy.splice(start);
      } else {
        copy.splice(start, deleteCount, ...items);
      }
      return copy;
    },
  });
}

if (typeof Reflect.get(Array, "fromAsync") !== "function") {
  async function fromAsync<T, U>(
    iterable: AsyncIterable<T> | Iterable<T | PromiseLike<T>>,
    mapFn?: (value: T, index: number) => U | PromiseLike<U>,
    thisArg?: unknown,
  ): Promise<Array<T | U>> {
    const result: Array<T | U> = [];
    let index = 0;
    for await (const item of iterable) {
      result.push(mapFn ? await mapFn.call(thisArg, item, index) : item);
      index += 1;
    }
    return result;
  }

  Object.defineProperty(Array, "fromAsync", {
    configurable: true,
    writable: true,
    value: fromAsync,
  });
}

if (typeof Reflect.get(String.prototype, "isWellFormed") !== "function") {
  Object.defineProperty(String.prototype, "isWellFormed", {
    configurable: true,
    writable: true,
    value: function (this: string): boolean {
      const text = String(this);
      for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          if (i + 1 >= text.length) return false;
          const next = text.charCodeAt(i + 1);
          if (next < 0xdc00 || next > 0xdfff) return false;
          i += 1;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          return false;
        }
      }
      return true;
    },
  });
}
