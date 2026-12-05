import { expect, it } from "vitest";
import { contentSecurityPolicy } from "./contentSecurityPolicy.web";

it.each([false, true])(
  "admits the page's own scripts, styles and fonts, and local services only when asked (%s)",
  (allowLocalhost) => {
    const policy = contentSecurityPolicy({
      scriptHashes: ["'sha256-a'", "'sha256-b'"],
      allowLocalhost,
    });
    expect(policy).toContain(
      "script-src 'self' 'wasm-unsafe-eval' 'sha256-a' 'sha256-b'",
    );
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain(
      "style-src 'self' 'unsafe-inline'; font-src 'self';",
    );
    expect(policy).not.toContain("fonts.googleapis.com");
    expect(policy.includes("http://localhost:*")).toBe(allowLocalhost);
    expect(policy.includes("ws://127.0.0.1:*")).toBe(allowLocalhost);
    expect(policy.split(/\s+/)).not.toContain("http:");
    expect(policy.split(/\s+/)).not.toContain("ws:");
  },
);
