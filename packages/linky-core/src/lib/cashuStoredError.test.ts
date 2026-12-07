import { describe, expect, it } from "vitest";
import { formatStoredCashuError } from "./cashuStoredError";

describe("formatStoredCashuError", () => {
  it("decodes serialized tagged errors", () => {
    expect(
      formatStoredCashuError(
        JSON.stringify({ _tag: "TokenAlreadySpent", mint: "m" }),
      ),
    ).toBe("Token already spent");
  });

  it("passes legacy plain text through", () => {
    expect(formatStoredCashuError("Accept failed: boom")).toBe(
      "Accept failed: boom",
    );
  });

  it("keeps unknown tagged JSON verbatim rather than losing it", () => {
    const stored = JSON.stringify({ _tag: "FutureError", x: 1 });
    expect(formatStoredCashuError(stored)).toBe(stored);
  });
});
