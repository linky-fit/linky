import { act } from "react";
import { describe, expect, it } from "vitest";
import { render } from "../../test/render";
import { useSingleFlight } from "./useSingleFlight";

describe("useSingleFlight", () => {
  it("drops a call while one runs, shows the run as busy, and runs again once it settled", async () => {
    let finish = () => {};
    let calls = 0;
    const action = () =>
      new Promise<void>((resolve) => {
        calls += 1;
        finish = resolve;
      });
    const seen: { run: () => Promise<void>; busy: boolean }[] = [];
    function Probe() {
      seen.push(useSingleFlight(action));
      return null;
    }
    await render(<Probe />);
    const latest = () => seen[seen.length - 1];
    let first: Promise<void> = Promise.resolve();
    await act(async () => {
      first = latest()?.run() ?? first;
      void latest()?.run();
    });
    expect(calls).toBe(1);
    expect(latest()?.busy).toBe(true);
    await act(async () => {
      finish();
      await first;
    });
    expect(latest()?.busy).toBe(false);
    await act(async () => {
      void latest()?.run();
    });
    expect(calls).toBe(2);
  });
});
