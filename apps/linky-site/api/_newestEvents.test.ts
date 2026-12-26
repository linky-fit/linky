import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchNewestEvents } from "./_newestEvents";

type Answer = [delayMs: number, createdAt: number | null];

const answers = vi.hoisted((): { left: Answer[] } => ({ left: [] }));
vi.mock("nostr-tools/pool", () => ({
  SimplePool: class {
    get = async () => {
      const [delayMs, createdAt] = answers.left.shift() ?? [0, null];
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return createdAt === null ? null : { created_at: createdAt };
    };
    destroy = () => {};
  },
}));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("uses a newer profile even if that relay's status is late", async () => {
  answers.left = [
    [50, 1],
    [50, null],
    [50, 1],
    [50, null],
    [50, 1],
    [50, null],
    [100, 2],
    [1500, 3],
  ];
  const result = fetchNewestEvents(
    [{ kinds: [0] }, { kinds: [30315] }],
    ([event]) => event !== null,
  );
  await vi.advanceTimersByTimeAsync(550);
  expect(await result).toEqual({
    events: [{ created_at: 2 }, null],
    complete: false,
  });
  await vi.runAllTimersAsync();
});

it.each<{ name: string; relays: Answer[]; newest: number; complete: boolean }>([
  {
    name: "takes the newest event of a last relay that is only a little late",
    relays: [
      [50, 1],
      [50, 1],
      [50, 1],
      [400, 2],
    ],
    newest: 2,
    complete: true,
  },
  {
    name: "marks an answer that did not wait for a slow relay",
    relays: [
      [50, 1],
      [50, 1],
      [50, 1],
      [1500, 2],
    ],
    newest: 1,
    complete: false,
  },
  {
    name: "waits for the slow relay when no other has the event",
    relays: [
      [50, null],
      [50, null],
      [50, null],
      [1500, 2],
    ],
    newest: 2,
    complete: true,
  },
])("$name", async ({ relays, newest, complete }) => {
  answers.left = relays;
  const result = fetchNewestEvents(
    [{ kinds: [0] }],
    ([event]) => event !== null,
  );
  await vi.runAllTimersAsync();
  expect(await result).toEqual({
    events: [{ created_at: newest }],
    complete,
  });
});
