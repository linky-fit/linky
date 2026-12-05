import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { useLegacyLocalMessagesImport } from "@linky-fit/linky-core/react/migrations/useLegacyLocalMessagesImport";
import { normalizeLegacyLocalMessage } from "@linky-fit/linky-core/lib/messageRows";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import type { StoredMessage } from "@linky-fit/linky-core/state/messages/chatWrites";
import type {
  LocalNostrMessage,
  NewLocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";
import { renderIntoDocument } from "../../testUtils/renderIntoDocument";

const STORE_KEY = "linky.local.nostrMessages.v1.owner-1";
const DONE_KEY = "linky.messages_evolu_migrated_v1:owner-1";
const OVERLAY_KEY = "linky.local.nostrMessages.v1.overlay.owner-1";

const legacy = (n: number, wrapId = `wrap-${n}`) => ({
  id: `local-${n}`,
  contactId: "contact-1",
  direction: "out",
  content: `hello ${n}`,
  wrapId,
  pubkey: "a1".repeat(32),
  createdAtSec: 100 + n,
  status: n === 2 ? "pending" : "sent",
});

const run = async ({
  hydrated = true,
  initial,
  rows = [],
  stored = [],
}: {
  hydrated?: boolean;
  initial: Record<string, string>;
  rows?: ReadonlyArray<string> | null;
  stored?: ReadonlyArray<LocalNostrMessage>;
}) => {
  const { items, kv } = memoryKv(initial);
  const storeMessage = vi.fn(
    (message: NewLocalNostrMessage): StoredMessage => ({
      message: { ...message, id: "stored" },
      written: Promise.resolve({ ok: true }),
    }),
  );
  const Probe = () => {
    useLegacyLocalMessagesImport({
      chatWrites: { storeMessage },
      hydrated,
      kv,
      loadedMessageRows: rows,
      nostrMessagesLocal: stored,
    });
    return null;
  };
  await renderIntoDocument(<Probe />);
  await act(async () => {});
  return { items, storeMessage };
};

describe("useLegacyLocalMessagesImport", () => {
  it("stores each pre-Evolu message once, marks the owner migrated and deletes the store, leaving the overlay", async () => {
    const { items, storeMessage } = await run({
      initial: {
        [STORE_KEY]: JSON.stringify([legacy(1), legacy(2), legacy(1)]),
        [OVERLAY_KEY]: "[]",
      },
    });
    expect(storeMessage.mock.calls.map(([message]) => message)).toMatchObject([
      { content: "hello 1", status: "sent" },
      { content: "hello 2", status: "pending" },
    ]);
    expect(items.get(DONE_KEY)).toBe("1");
    expect(items.has(STORE_KEY)).toBe(false);
    expect(items.has(OVERLAY_KEY)).toBe(true);
  });

  it("skips messages already stored and deletes a store an earlier run migrated", async () => {
    const first = await run({
      initial: { [STORE_KEY]: JSON.stringify([legacy(1)]) },
      stored: [normalizeLegacyLocalMessage(legacy(1))].filter(
        (message): message is LocalNostrMessage => message !== null,
      ),
    });
    expect(first.storeMessage).not.toHaveBeenCalled();
    const again = await run({
      initial: { [STORE_KEY]: JSON.stringify([legacy(3)]), [DONE_KEY]: "1" },
    });
    expect(again.storeMessage).not.toHaveBeenCalled();
    expect(again.items.has(STORE_KEY)).toBe(false);
  });

  it("waits for hydration and the first read of the message rows", async () => {
    const initial = { [STORE_KEY]: JSON.stringify([legacy(1)]) };
    for (const options of [{ hydrated: false }, { rows: null }]) {
      const { items, storeMessage } = await run({ initial, ...options });
      expect(storeMessage).not.toHaveBeenCalled();
      expect(items.has(STORE_KEY)).toBe(true);
    }
  });
});
