import { StoredOperation } from "@linky-fit/linkshu";
import {
  makeTransactionsRepository,
  makeWalletRepository,
  transactionIdForOperation,
} from "@linky-fit/linksync";
import { Effect, Schema } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, expect, it, vi } from "vitest";
import { signedInSession, testPlatformPorts } from "../../testing/appRegistry";
import { createTransferFixture } from "../../testing/cashuInventory";
import { makeTestLinkyStore } from "../../testing/linkyStore";
import { platformAtom } from "../platform";
import { sessionAtom } from "../session/session";
import { linkyStoreAtom } from "../session/store";
import { allTransactionsAtom, historyLoadedAtom } from "./history";

afterEach(() => void vi.useRealTimers());

const send = (tokenText: string) => {
  const { id: _, ...operation } = Schema.encodeSync(StoredOperation)(
    createTransferFixture({ status: "done", tokenText }),
  );
  return Schema.decodeUnknownSync(
    Schema.Struct({
      ...StoredOperation.fields,
      id: Schema.optional(Schema.String),
    }),
  )(operation);
};

it("lists a payment without a row once loaded, and a new one only when its row stays away", async () => {
  const { store } = makeTestLinkyStore();
  const wallet = makeWalletRepository(store);
  const transactions = makeTransactionsRepository(store);
  const old = await Effect.runPromise(
    wallet.operations.insert(send("cashuBold")),
  );

  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(platformAtom, testPlatformPorts()),
      Atom.initialValue(
        sessionAtom,
        signedInSession({
          cashuMnemonic:
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
        }),
      ),
      Atom.initialValue(linkyStoreAtom, AsyncResult.success(store)),
    ],
  });
  const ids = () => registry.get(allTransactionsAtom).map(({ id }) => id);
  registry.mount(allTransactionsAtom);
  registry.mount(historyLoadedAtom);
  expect(registry.get(historyLoadedAtom)).toBe(false);
  expect(ids()).toEqual([]);

  await vi.waitFor(() => expect(registry.get(historyLoadedAtom)).toBe(true));
  vi.useFakeTimers();
  const oldId = transactionIdForOperation(old.id);
  expect(ids()).toEqual([oldId]);

  const fresh = await Effect.runPromise(
    wallet.operations.insert(send("cashuBfresh")),
  );
  const freshId = transactionIdForOperation(fresh.id);
  await vi.advanceTimersByTimeAsync(4_000);
  expect(ids()).toEqual([oldId]);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(new Set(ids())).toEqual(new Set([oldId, freshId]));

  await Effect.runPromise(
    transactions.insert({
      id: freshId,
      createdAtSec: 2,
      direction: "out",
      status: "ok",
      method: "cashu_chat",
    }),
  );
  await vi.advanceTimersByTimeAsync(100);
  expect(registry.get(allTransactionsAtom)).toMatchObject([
    { id: freshId, method: "cashu_chat" },
    { id: oldId, method: "cashu_emit" },
  ]);
});
