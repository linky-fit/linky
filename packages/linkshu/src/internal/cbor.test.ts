import { decodeCbor } from "./cbor";

const bytes = (hex: string): Uint8Array =>
  new Uint8Array(Buffer.from(hex, "hex"));

describe("decodeCbor", () => {
  // From RFC 8949, appendix A.
  it.each([
    ["17", 23],
    ["1903e8", 1000],
    ["1a000f4240", 1000000],
    ["1bffffffffffffffff", 18446744073709551615n],
    ["3903e7", -1000],
    ["f93e00", 1.5],
    ["f90001", 5.960464477539063e-8],
    ["f9c400", -4],
    ["f97c00", Infinity],
    ["fa47c35000", 100000],
    ["fb3ff199999999999a", 1.1],
    ["f4", false],
    ["f6", null],
    ["c11a514b67b0", 1363896240],
    ["4401020304", new Uint8Array([1, 2, 3, 4])],
    ["62c3bc", "ü"],
    ["8301820203820405", [1, [2, 3], [4, 5]]],
    ["a26161016162820203", { a: 1, b: [2, 3] }],
    ["9f018202039f0405ffff", [1, [2, 3], [4, 5]]],
    ["bf61610161629f0203ffff", { a: 1, b: [2, 3] }],
  ])("reads %s", (hex, value) => {
    expect(decodeCbor(bytes(hex))).toEqual(value);
  });

  it.each([
    ["an array missing an item", "8301"],
    ["text longer than the input", "6261"],
    ["bytes longer than the input", "42ff"],
    ["an unclosed array", "9f01"],
    ["an indefinite map ending after a key", "bf6161ff"],
    ["trailing bytes", "0102"],
    ["nothing", ""],
  ])("throws on %s", (_name, hex) => {
    expect(() => decodeCbor(bytes(hex))).toThrow();
  });
});
