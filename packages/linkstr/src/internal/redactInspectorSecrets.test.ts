import { redactInspectorSecrets } from "./redactInspectorSecrets";

const cashuToken =
  "cashuBo2Ftdgtftftftftftftftftftftftftftftftftftftftftftftftftftftftf";

describe("redactInspectorSecrets", () => {
  it("keeps the selected payer’s bank instructions out of diagnostics", () => {
    const row = { snapshot: { spdPayload: "private bank QR" } };
    expect(JSON.stringify(redactInspectorSecrets(row))).not.toContain(
      "private bank QR",
    );
  });

  it("drops what a group message says and its image keys", () => {
    const envelope = { _tag: "GroupMessageReceived", from: "peer" };
    expect(
      redactInspectorSecrets([
        { ...envelope, text: cashuToken, subject: cashuToken },
        { ...envelope, action: { kind: "edit", text: cashuToken } },
        { ...envelope, image: { key: "key", nonce: "nonce" } },
      ]),
    ).toEqual([envelope, envelope, envelope]);
  });

  it("redacts a NUT-18 JSON proof payload, including escaped keys", () => {
    const plain = JSON.stringify({
      mint: "https://mint.test",
      unit: "sat",
      proofs: [{ id: "00", amount: 1, secret: "secret-plain", C: "02" }],
    });
    const escaped =
      '{"mint":"https://mint.test","unit":"sat","\\u0070roofs":[{"id":"00","amount":1,"secret":"secret-escaped","C":"02"}]}';

    const redacted = redactInspectorSecrets({
      params: { token: escaped },
      raw: plain,
      error: { detail: escaped },
    });

    expect(JSON.stringify(redacted)).not.toContain("secret-plain");
    expect(JSON.stringify(redacted)).not.toContain("secret-escaped");
    expect(redacted).toEqual({
      params: { token: "[redacted cashu token]" },
      raw: "[redacted cashu token]",
      error: { detail: "[redacted cashu token]" },
    });
  });

  it("redacts a shared listing marker inside any text and keeps the rest", () => {
    const text =
      "fresh today\n\nEggs · 90 CZK per 10\nnostr:npub1x\nlinky:listing:v1:eyJrZXkiOiIwMSJ9_-";

    expect(redactInspectorSecrets({ draft: { content: text } })).toEqual({
      draft: {
        content:
          "fresh today\n\nEggs · 90 CZK per 10\nnostr:npub1x\nlinky:listing:v1:[redacted listing]",
      },
    });
  });
});
