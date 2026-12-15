import { describe, expect, it } from "vitest";
import { requestMintUrls } from "./requestMintUrls";

describe("requestMintUrls", () => {
  it("lists the default mint first, then the user's other mints once", () => {
    expect(
      requestMintUrls({
        allowTestMints: false,
        defaultMintUrl: "https://default.example/",
        mintUrls: [
          "https://other.example",
          "https://default.example",
          "https://other.example/",
        ],
      }),
    ).toEqual(["https://default.example", "https://other.example"]);
  });

  it("leaves out hidden test mints without advertising a configured fallback", () => {
    expect(
      requestMintUrls({
        allowTestMints: false,
        defaultMintUrl: null,
        mintUrls: ["https://testnut.cashu.space"],
      }),
    ).toEqual([]);
  });
});
