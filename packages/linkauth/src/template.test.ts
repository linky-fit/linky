import { describe, expect, it } from "vitest";
import { normalizeAudience } from "./audience.js";
import { createNonce, isNonce } from "./nonce.js";
import { authTemplate, readAuthTemplate } from "./template.js";
import { AUDIENCE, NONCE } from "./testing/fixtures.js";

describe("authTemplate", () => {
  it("is read back, and only when canonical", () => {
    const template = authTemplate({ audience: AUDIENCE, nonce: NONCE });
    expect(readAuthTemplate(template)).toEqual({
      audience: AUDIENCE,
      nonce: NONCE,
    });
    expect(readAuthTemplate({ ...template, content: "Log in" })).toBeNull();
    expect(
      readAuthTemplate({ ...template, tags: [...template.tags].reverse() }),
    ).toBeNull();
    expect(readAuthTemplate({ ...template, kind: 27235 })).toBeNull();
    expect(
      readAuthTemplate(
        authTemplate({ audience: "https://shop.example/path", nonce: NONCE }),
      ),
    ).toBeNull();
    expect(
      readAuthTemplate(authTemplate({ audience: AUDIENCE, nonce: "short" })),
    ).toBeNull();
  });
});

describe("normalizeAudience", () => {
  it.each(["http://localhost.evil.example", "javascript:alert(1)"])(
    "rejects %s",
    (input) => {
      expect(normalizeAudience(input)).toBeNull();
    },
  );
});

describe("createNonce", () => {
  it("is URL-safe, at least 16 bytes and fresh", () => {
    const nonce = createNonce();
    expect(isNonce(nonce)).toBe(true);
    expect(nonce).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(nonce).not.toBe(createNonce());
  });
});
