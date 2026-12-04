import { describe, expect, it } from "vitest";

interface BuiltinTarget {
  readonly object: object;
  readonly key: string;
}

const POLYFILLED_BUILTINS: readonly BuiltinTarget[] = [
  { object: Array, key: "fromAsync" },
  { object: Array.prototype, key: "toReversed" },
  { object: Array.prototype, key: "toSorted" },
  { object: Array.prototype, key: "toSpliced" },
  { object: Promise, key: "withResolvers" },
  { object: Set.prototype, key: "difference" },
  { object: String.prototype, key: "isWellFormed" },
];

const getBuiltin = (target: object, key: string) => {
  const value: unknown = Reflect.get(target, key);
  if (typeof value !== "function") {
    throw new TypeError(`${key} should be polyfilled`);
  }
  return value;
};

describe("browserPolyfills", () => {
  it("installs missing ES2023/ES2024 built-ins required by Evolu", async () => {
    const saved = POLYFILLED_BUILTINS.map(({ object, key }) => ({
      object,
      key,
      descriptor: Object.getOwnPropertyDescriptor(object, key),
    }));

    try {
      for (const { object, key } of POLYFILLED_BUILTINS) {
        Reflect.deleteProperty(object, key);
        expect(Reflect.get(object, key)).toBeUndefined();
      }

      await import("./browserPolyfills");

      const isWellFormed = getBuiltin(String.prototype, "isWellFormed");
      expect(Reflect.apply(isWellFormed, "select 1;", [])).toBe(true);
      expect(Reflect.apply(isWellFormed, "\uD83D\uDE00", [])).toBe(true);
      expect(Reflect.apply(isWellFormed, "\uD800", [])).toBe(false);
      expect(Reflect.apply(isWellFormed, "\uDC00", [])).toBe(false);
      expect(Reflect.apply(isWellFormed, "\uD800a", [])).toBe(false);

      expect(
        Reflect.apply(getBuiltin(Array.prototype, "toSorted"), [3, 1, 2], []),
      ).toEqual([1, 2, 3]);
      expect(
        Reflect.apply(getBuiltin(Array.prototype, "toReversed"), [1, 2, 3], []),
      ).toEqual([3, 2, 1]);
      expect(
        Reflect.apply(
          getBuiltin(Array.prototype, "toSpliced"),
          [1, 2, 3],
          [1, 1, 9],
        ),
      ).toEqual([1, 9, 3]);
      expect(
        Reflect.apply(getBuiltin(Array.prototype, "toSpliced"), [1, 2, 3], [1]),
      ).toEqual([1]);
      expect(
        Reflect.apply(
          getBuiltin(Set.prototype, "difference"),
          new Set([1, 2, 3]),
          [new Set([2])],
        ),
      ).toEqual(new Set([1, 3]));
      expect(
        await Reflect.apply(getBuiltin(Array, "fromAsync"), Array, [
          [Promise.resolve(1), Promise.resolve(2)],
          (value: number, index: number) => value + index,
        ]),
      ).toEqual([1, 3]);

      const deferred: unknown = Reflect.apply(
        getBuiltin(Promise, "withResolvers"),
        Promise,
        [],
      );
      if (typeof deferred !== "object" || deferred === null) {
        throw new TypeError("withResolvers should return an object");
      }
      Reflect.apply(getBuiltin(deferred, "resolve"), deferred, [42]);
      expect(await Reflect.get(deferred, "promise")).toBe(42);
    } finally {
      for (const { object, key, descriptor } of saved) {
        if (descriptor) {
          Object.defineProperty(object, key, descriptor);
        } else {
          Reflect.deleteProperty(object, key);
        }
      }
    }
  });
});
