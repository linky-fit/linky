import { describe, expect, it } from "vitest";
import { isDisplayableProfilePictureUrl } from "./profileCache";

describe("isDisplayableProfilePictureUrl", () => {
  it("rejects non-image and svg data urls", () => {
    expect(isDisplayableProfilePictureUrl("data:text/plain;base64,AAAA")).toBe(
      false,
    );
    expect(
      isDisplayableProfilePictureUrl("data:image/svg+xml;base64,AAAA"),
    ).toBe(false);
  });
});
