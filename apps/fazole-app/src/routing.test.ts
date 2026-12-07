import { describe, expect, it } from "vitest";
import { resolveRoute } from "./routing";

describe("routing", () => {
  it("keeps a signed-out device on the welcome flows", () => {
    expect(resolveRoute("setup", "signedOut")).toBe("setup");
    expect(resolveRoute("restore", "signedOut")).toBe("restore");
    expect(resolveRoute("terminal", "signedOut")).toBe("welcome");
    expect(resolveRoute("pay/abc", "signedOut")).toBe("welcome");
    expect(resolveRoute("support", "signedOut")).toBe("welcome");
    expect(resolveRoute("restoring", "signedOut")).toBe("welcome");
  });
});
