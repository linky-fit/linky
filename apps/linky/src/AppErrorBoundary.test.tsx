import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppErrorBoundary } from "./AppErrorBoundary";
import { BOOT_DIAGNOSTIC_TEST_PHRASES } from "./platform/bootDiagnosticSecrets.fixture";
import { getBootDiagnosticSnapshot } from "./platform/bootGuard";

const NSEC = `nsec1${"q".repeat(58)}`;
const [PHRASE = ""] = BOOT_DIAGNOSTIC_TEST_PHRASES;

const BrokenScreen = (): React.ReactElement => {
  throw new Error(`render failure near ${NSEC} ${PHRASE}`);
};

describe("AppErrorBoundary", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("keeps secrets out of the failed screen and the recorded boot diagnostics", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <AppErrorBoundary>
          <BrokenScreen />
        </AppErrorBoundary>,
      );
    });

    expect(container.textContent).toContain("render failure near");
    expect(container.textContent).not.toContain(NSEC);
    expect(container.textContent).not.toContain(PHRASE.split(" ")[1]);
    const recorded = JSON.stringify(getBootDiagnosticSnapshot());
    expect(recorded).toContain("react-error-boundary");
    expect(recorded).not.toContain(NSEC);
    expect(recorded).not.toContain(PHRASE.split(" ")[1]);

    await act(async () => root.unmount());
  });
});
