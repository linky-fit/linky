/** UTF-8 `TextEncoder` and `TextDecoder`, which JavaScriptCore lacks outside a web view. */

const encode = (text = ""): Uint8Array => {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000)
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      );
    else
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 63),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      );
  }
  return Uint8Array.from(bytes);
};

const sequenceLength = (lead: number): number => {
  if (lead < 0x80) return 1;
  if (lead >= 0xf0 && lead < 0xf8) return 4;
  if (lead >= 0xe0) return 3;
  if (lead >= 0xc0) return 2;
  return 0;
};

const decode = (input?: ArrayBuffer | ArrayBufferView): string => {
  const bytes =
    input === undefined
      ? new Uint8Array()
      : ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(input);
  let text = "";
  for (let index = 0; index < bytes.length; ) {
    const lead = bytes[index] ?? 0;
    const length = sequenceLength(lead);
    if (length === 0 || index + length > bytes.length) {
      text += "�";
      index += 1;
      continue;
    }
    let code = length === 1 ? lead : lead & (0xff >> (length + 1));
    for (let offset = 1; offset < length; offset += 1)
      code = (code << 6) | ((bytes[index + offset] ?? 0) & 63);
    text += code > 0x10ffff ? "�" : String.fromCodePoint(code);
    index += length;
  }
  return text;
};

class Utf8Encoder {
  readonly encoding = "utf-8";
  encode(text?: string): Uint8Array {
    return encode(text);
  }
}

class Utf8Decoder {
  readonly encoding = "utf-8";
  decode(input?: ArrayBuffer | ArrayBufferView): string {
    return decode(input);
  }
}

export const installTextCodec = (): void => {
  Object.assign(globalThis, {
    TextEncoder: globalThis.TextEncoder ?? Utf8Encoder,
    TextDecoder: globalThis.TextDecoder ?? Utf8Decoder,
  });
};

installTextCodec();
