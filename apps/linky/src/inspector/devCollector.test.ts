import { INSPECTOR_REPORT_PATH } from "@linky-fit/linky-core/inspector/inspectorRows";
import { afterEach, expect, it, vi } from "vitest";
import { makeDevCollector } from "./devCollector";

const row = (summary: string) => ({
  at: 1,
  channel: "app.log" as const,
  tag: "Test",
  summary,
  links: {},
  payload: {},
});

afterEach(() => {
  vi.useRealTimers();
});

it("posts the rows reported within 250 ms as one batch to the collector", async () => {
  vi.useFakeTimers();
  const send = vi.fn<typeof fetch>(
    async () => new Response(null, { status: 204 }),
  );
  const collect = makeDevCollector(send);

  collect("app-1", [row("first")]);
  collect("app-1", [row("second")]);
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(250);

  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(
    INSPECTOR_REPORT_PATH,
    expect.objectContaining({ method: "POST" }),
  );
  const [, init] = send.mock.calls[0] ?? [];
  expect(JSON.parse(String(init?.body))).toEqual({
    client: "app-1",
    rows: [row("first"), row("second")],
  });
});

it("drops a batch the collector cannot take and waits 5 s before the next", async () => {
  vi.useFakeTimers();
  const send = vi.fn<typeof fetch>(async () => {
    throw new TypeError("no collector");
  });
  const collect = makeDevCollector(send);

  collect("app-1", [row("lost")]);
  await vi.advanceTimersByTimeAsync(250);
  collect("app-1", [row("later")]);
  await vi.advanceTimersByTimeAsync(4_000);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1_500);

  expect(send).toHaveBeenCalledTimes(2);
  const [, init] = send.mock.calls[1] ?? [];
  expect(JSON.parse(String(init?.body)).rows).toEqual([row("later")]);
});
