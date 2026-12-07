import {
  emptyListingsDocument,
  ListingsDocument,
  ListingsDraft,
  Pubkey,
  RelayUrl,
} from "@linky-fit/linkstr";
import { Exit } from "effect";
import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { usePublishWhenChanged } from "@linky-fit/linky-core/react/collaboration/usePublishWhenChanged";
import { subscribeAppHidden } from "../platform/appHidden";

const memoryKv = (): KeyValuePort => {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
    keys: () => [...store.keys()],
    trySetItem: (key, value) => {
      store.set(key, value);
      return true;
    },
  };
};

const alice = Pubkey.make(
  "32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245",
);
const offering = new ListingsDocument({ cash: "offer" });
const firstRelay = [RelayUrl.make("wss://first.example")];

const publisherOf = (
  publish: (draft: ListingsDraft) => Promise<Exit.Exit<unknown, unknown>>,
) => {
  const kv = memoryKv();
  return function Publisher({
    document,
    relays = firstRelay,
  }: {
    document: ListingsDocument;
    relays?: ReadonlyArray<RelayUrl>;
  }) {
    const draft = React.useMemo(
      () => new ListingsDraft({ document, recipients: [alice] }),
      [document],
    );
    usePublishWhenChanged({
      kv,
      storageKey: "linky.listings.published.test",
      hydrated: true,
      draft,
      relays,
      publish,
      subscribeAppHidden,
    });
    return null;
  };
};

const settle = () => act(() => vi.advanceTimersByTimeAsync(2_000));

describe("usePublishWhenChanged", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("withdraws a document changed while its publish was in flight", async () => {
    const sent: ListingsDocument[] = [];
    const pending: Array<() => void> = [];
    const Publisher = publisherOf((draft) => {
      sent.push(draft.document);
      return new Promise((resolve) => {
        pending.push(() => resolve(Exit.void));
      });
    });

    const view = await renderIntoDocument(<Publisher document={offering} />);
    await settle();
    expect(sent).toEqual([offering]);

    await view.rerender(<Publisher document={emptyListingsDocument} />);
    await act(async () => pending.shift()?.());
    await settle();
    expect(sent).toEqual([offering, emptyListingsDocument]);
  });

  it("publishes a state again after a failed publish that may have replaced some chunks", async () => {
    const sent: ListingsDocument[] = [];
    const outcomes = [Exit.void, Exit.fail("one chunk refused")];
    const Publisher = publisherOf((draft) => {
      sent.push(draft.document);
      return Promise.resolve(outcomes.shift() ?? Exit.void);
    });

    const view = await renderIntoDocument(<Publisher document={offering} />);
    await settle();
    await view.rerender(<Publisher document={emptyListingsDocument} />);
    await settle();
    await view.rerender(<Publisher document={offering} />);
    await settle();
    expect(sent).toEqual([offering, emptyListingsDocument, offering]);
  });
});
