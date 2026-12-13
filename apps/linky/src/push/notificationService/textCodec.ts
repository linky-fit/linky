const encode = (text = ""): Uint8Array => {
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000)
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else
      out.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 63),
        0x80 | ((c >> 6) & 63),
        0x80 | (c & 63),
      );
  }
  return Uint8Array.from(out);
};

const decode = (input?: ArrayBuffer | ArrayBufferView): string => {
  const b = !input
    ? new Uint8Array()
    : ArrayBuffer.isView(input)
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(input);
  let out = "";
  for (let i = 0; i < b.length; ) {
    const lead = b[i] ?? 0;
    const len =
      lead < 0x80
        ? 1
        : lead >= 0xf0 && lead < 0xf8
          ? 4
          : lead >= 0xe0
            ? 3
            : lead >= 0xc0
              ? 2
              : 0;
    if (!len || i + len > b.length) {
      out += "\uFFFD";
      i += 1;
      continue;
    }
    let c = len === 1 ? lead : lead & (0xff >> (len + 1));
    for (let o = 1; o < len; o += 1) c = (c << 6) | ((b[i + o] ?? 0) & 63);
    out += c > 0x10ffff ? "\uFFFD" : String.fromCodePoint(c);
    i += len;
  }
  return out;
};

export const installTextCodec = (): void => {
  Object.assign(globalThis, {
    TextEncoder:
      globalThis.TextEncoder ??
      class {
        readonly encoding = "utf-8";
        encode = encode;
      },
    TextDecoder:
      globalThis.TextDecoder ??
      class {
        readonly encoding = "utf-8";
        decode = decode;
      },
  });
};
installTextCodec();
