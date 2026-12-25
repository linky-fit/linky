import { NewOperation } from "@linky-fit/linkshu";
import {
  createId,
  makeTransactionsRepository,
  makeWalletRepository,
  ShardDbError,
  transactionIdForOperation,
  type TransactionId,
} from "@linky-fit/linksync";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { makePaymentLog } from "@linky-fit/linky-core/state/wallet/paymentLog";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import {
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createTransferFixture } from "@linky-fit/linky-core/testing/cashuInventory";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { afterEach, expect, it, vi } from "vitest";
import { byTestId, press, typeInto } from "../../test/dom";
import { render, settle } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
import { TransactionScreen } from "./TransactionScreen";

afterEach(() => {
  testRoute.params = {};
});

const openHistory = async (
  { store }: Pick<ReturnType<typeof makeTestLinkyStore>, "store">,
  id: TransactionId,
) => {
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [
        sessionAtom,
        signedInSession({
          cashuMnemonic:
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
        }),
      ],
      [linkyStoreAtom, AsyncResult.success(store)],
    ],
  });
  testRoute.params = {
    id: paramId("transaction", "id", id, registry.get(deviceSaltAtom)),
  };
  const screen = await render(<TransactionScreen />, registry);
  const row = () => byTestId(screen, "payment-label")?.textContent;
  await vi.waitFor(async () => {
    await settle();
    expect(row()).toBeDefined();
  });
  const input = () =>
    byTestId<HTMLInputElement>(document.body, "payment-label-input");
  const save = async (text: string) => {
    await press(byTestId(screen, "payment-label"));
    await typeInto(input(), text);
    await press(byTestId(document.body, "payment-label-save"));
    await settle();
  };
  return { input, registry, row, save, screen };
};

const openTransaction = async (label?: string, duplicateLabel?: string) => {
  const { db, store } = makeTestLinkyStore();
  const transactions = makeTransactionsRepository(store);
  const id = createId<"Transaction">();
  const payment = {
    createdAtSec: 1_700_000_000,
    direction: "out",
    amount: 21,
    method: "cashu_chat",
    note: "Dinner",
    detailsJson: JSON.stringify({ gainedTokenIds: ["change"] }),
  } as const;
  await Effect.runPromise(
    transactions.insert({
      ...payment,
      id,
      status: "ok",
      ...(label === undefined ? {} : { label }),
    }),
  );
  if (duplicateLabel !== undefined)
    await Effect.runPromise(
      transactions.insert({
        ...payment,
        id: createId<"Transaction">(),
        status: "pending",
        label: duplicateLabel,
      }),
    );
  const history = await openHistory({ store }, id);
  const stored = async () =>
    (await Effect.runPromise(transactions.byId(id)))?.label;
  return { db, ...history, stored };
};

it("adds a trimmed label, changes it and removes it", async () => {
  const { input, save, stored } = await openTransaction();

  await save("  Birthday ");
  expect(input()).toBeNull();
  expect(await stored()).toBe("Birthday");

  await save("Party");
  expect(await stored()).toBe("Party");

  await save("  ");
  expect(await stored()).toBeNull();
});

it("keeps the label of a payment without a row once its row arrives", async () => {
  const { store } = makeTestLinkyStore();
  const transactions = makeTransactionsRepository(store);
  const send = createTransferFixture({ status: "done" });
  const operation = await Effect.runPromise(
    makeWalletRepository(store).operations.insert(new NewOperation(send)),
  );
  const id = transactionIdForOperation(operation.id);
  const { row, save } = await openHistory({ store }, id);
  expect(row()).toBe("Add label");
  expect(await Effect.runPromise(transactions.all)).toEqual([]);

  await save("Lunch");
  expect(row()).toBe("LunchLabel");
  expect(await Effect.runPromise(transactions.all)).toEqual([]);
  await makePaymentLog({
    kv: testPlatformPorts().kv,
    ownerId: "owner",
    transactions,
  }).writePaymentRow({
    transactionId: id,
    direction: "out",
    status: "ok",
    method: "cashu_chat",
    amount: 100,
  });
  await settle();
  expect(await Effect.runPromise(transactions.all)).toMatchObject([{ id }]);
  expect(row()).toBe("LunchLabel");

  await save("");
  expect(row()).toBe("Add label");
});

it("removes a label the row shows for a duplicate it hides", async () => {
  const { row, save } = await openTransaction(undefined, "Birthday");
  expect(row()).toBe("BirthdayLabel");
  await save("");
  expect(row()).toBe("Add label");
});

it("keeps the typed text when a save fails", async () => {
  const { db, input, save, stored } = await openTransaction("Birthday");
  vi.spyOn(db, "mutate").mockReturnValue(
    Effect.fail(new ShardDbError({ table: "transaction", message: "full" })),
  );
  await save("Party");
  expect(input()?.value).toBe("Party");
  expect(await stored()).toBe("Birthday");
});
