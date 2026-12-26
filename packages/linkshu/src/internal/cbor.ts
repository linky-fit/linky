const BREAK = 0xff;
const INDEFINITE = 31;

export type CborValue =
  | null
  | undefined
  | boolean
  | number
  | bigint
  | string
  | Uint8Array
  | CborValue[]
  | { [key: string]: CborValue };

/** One CBOR item filling all of `bytes`; tags are dropped. Throws on malformed input, in time bounded by its size. */
export const decodeCbor = (bytes: Uint8Array): CborValue => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = new TextDecoder("utf-8", { ignoreBOM: true });
  let offset = 0;

  /** The start of the next `size` bytes, which are now read. */
  const take = (size: number): number => {
    const start = offset;
    offset += size;
    if (offset > bytes.length) throw new RangeError("CBOR ends early");
    return start;
  };

  const readArgument = (info: number): number | bigint => {
    if (info < 24) return info;
    if (info === 24) return view.getUint8(take(1));
    if (info === 25) return view.getUint16(take(2));
    if (info === 26) return view.getUint32(take(4));
    if (info === 27) return view.getBigUint64(take(8));
    throw new TypeError(`CBOR length ${info}`);
  };

  const readBytes = (info: number): Uint8Array => {
    const start = take(Number(readArgument(info)));
    return bytes.subarray(start, offset);
  };

  const readItems = (info: number, perEntry: number): CborValue[] => {
    const items: CborValue[] = [];
    if (info === INDEFINITE) {
      while (bytes[offset] !== BREAK) items.push(readItem());
      take(1);
    } else {
      const count = Number(readArgument(info)) * perEntry;
      while (items.length < count) items.push(readItem());
    }
    return items;
  };

  const readMap = (info: number): CborValue => {
    const items = readItems(info, 2);
    const entries: Array<[string, CborValue]> = [];
    for (let i = 0; i < items.length; i += 2) {
      const key = items[i];
      if (key !== null && typeof key === "object")
        throw new TypeError("CBOR map key");
      if (i + 1 === items.length) throw new TypeError("CBOR key without value");
      entries.push([String(key), items[i + 1]]);
    }
    return Object.fromEntries(entries);
  };

  const readFloat16 = (): number => {
    const half = view.getUint16(take(2));
    const exponent = (half >> 10) & 0x1f;
    const fraction = (half & 0x3ff) / 1024;
    const magnitude =
      exponent === 0
        ? fraction * 2 ** -14
        : exponent === 31
          ? fraction === 0
            ? Infinity
            : NaN
          : (1 + fraction) * 2 ** (exponent - 15);
    return half & 0x8000 ? -magnitude : magnitude;
  };

  const readSimple = (info: number): CborValue => {
    if (info === 20) return false;
    if (info === 21) return true;
    if (info === 22) return null;
    if (info === 23) return undefined;
    if (info === 25) return readFloat16();
    if (info === 26) return view.getFloat32(take(4));
    if (info === 27) return view.getFloat64(take(8));
    throw new TypeError(`CBOR simple value ${info}`);
  };

  const readItem = (): CborValue => {
    const head = view.getUint8(take(1));
    const info = head & 0x1f;
    switch (head >> 5) {
      case 0:
        return readArgument(info);
      case 1: {
        const value = readArgument(info);
        return typeof value === "bigint" ? -1n - value : -1 - value;
      }
      case 2:
        return readBytes(info);
      case 3:
        return text.decode(readBytes(info));
      case 4:
        return readItems(info, 1);
      case 5:
        return readMap(info);
      case 6:
        readArgument(info);
        return readItem();
      default:
        return readSimple(info);
    }
  };

  const item = readItem();
  if (offset !== bytes.length) throw new RangeError("CBOR has trailing bytes");
  return item;
};
