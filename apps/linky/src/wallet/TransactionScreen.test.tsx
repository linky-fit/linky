import {
  createId,
  makeContactsRepository,
  makeTransactionsRepository,
  type TransactionInsert,
} from "@linky-fit/linksync";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import {
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { afterEach, expect, it } from "vitest";
import { byTestId } from "../../test/dom";
import { render, settle } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
import { TransactionScreen } from "./TransactionScreen";

afterEach(() => {
  testRoute.params = {};
});

type Row = Omit<TransactionInsert, "id" | "createdAtSec">;

/** Opens the first row's page; the others are stored beside it. */
const open = async (row: Row, ...others: Row[]) => {
  const { store } = makeTestLinkyStore();
  const transactions = makeTransactionsRepository(store);
  const contactId = createId<"Contact">();
  await Effect.runPromise(
    makeContactsRepository(store).insert({ id: contactId, name: "Alice" }),
  );
  const [id] = await Promise.all(
    [row, ...others].map(async (columns) => {
      const rowId = createId<"Transaction">();
      await Effect.runPromise(
        transactions.insert({
          id: rowId,
          createdAtSec: 1_700_000_000,
          unit: "sat",
          ...columns,
          ...(columns.contactId ? { contactId } : {}),
        }),
      );
      return rowId;
    }),
  );
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [sessionAtom, signedInSession()],
      [linkyStoreAtom, AsyncResult.success(store)],
    ],
  });
  testRoute.params = {
    id: paramId("transaction", "id", id ?? "", registry.get(deviceSaltAtom)),
  };
  const screen = await render(<TransactionScreen />, registry);
  await settle();
  return { screen, text: screen.textContent ?? "" };
};

const inOrder = (text: string, parts: readonly string[]) => {
  let from = 0;
  for (const part of parts) {
    const at = text.indexOf(part, from);
    expect(at, `"${part}" after ${from} in ${text}`).not.toBe(-1);
    from = at + part.length;
  }
};

const someContact = createId<"Contact">();
const preimage = "5e".repeat(32);

it("shows who was paid, what it cost and the proof, technical values last", async () => {
  const { screen, text } = await open({
    amount: 100,
    contactId: someContact,
    detailsJson: JSON.stringify({
      lightningAddress: "alice@wallet.example",
      lightningInvoice: "lnbc1notparsed0000000000000",
      lightningPreimage: preimage,
    }),
    direction: "out",
    fee: 3,
    method: "lightning_address",
    mint: "https://mint.example",
    note: "Dinner",
    status: "ok",
  });

  inOrder(text, [
    "Alice",
    "completed",
    "Dinner",
    "alice@wallet.example",
    "Fee",
    "Total with fee",
    "103",
    "mint.example",
    "Technical details",
    "Lightning invoice",
    "Lightning preimage",
    "5e5e5e5e",
  ]);
  expect(byTestId(screen, "transaction-contact")).not.toBeNull();
});

it("names the address or the server paid when no contact does", async () => {
  const address = await open({
    amount: 5,
    detailsJson: JSON.stringify({ lightningAddress: "bob@wallet.example" }),
    direction: "out",
    method: "lightning_address",
    status: "ok",
  });
  inOrder(address.text, ["bob@wallet.example", "completed"]);

  const posted = await open({
    amount: 5,
    detailsJson: JSON.stringify({ postUrl: "https://shop.example/pay/7" }),
    direction: "out",
    method: "cashu_chat",
    status: "ok",
  });
  inOrder(posted.text, [
    "shop.example",
    "completed",
    "Paid to",
    "shop.example",
  ]);
  expect(posted.text).not.toContain("/pay/7");
});

it("says how a Lightning payment came in", async () => {
  const { text } = await open({
    amount: 5,
    direction: "in",
    method: "lightning_address",
    status: "ok",
  });
  inOrder(text, ["completed", "Received via", "Your Lightning address"]);

  const madeUp = await open({
    amount: 5,
    detailsJson: JSON.stringify({ fromOperation: true }),
    direction: "in",
    method: "lightning_invoice",
    status: "ok",
  });
  expect(madeUp.text).not.toContain("Received via");
});

it("explains a payment in flight and one that failed", async () => {
  const lightning = {
    amount: 5,
    direction: "out",
    method: "lightning_invoice",
  } as const;
  const pending = await open({ ...lightning, status: "pending" });
  expect(pending.text).toContain("it can still go through or fail");
  expect(pending.text).not.toContain("Paid");
  const failed = await open({
    ...lightning,
    method: "lightning_address",
    status: "error",
  });
  expect(failed.text).toContain("The payment didn't go through.");
  expect(failed.text).not.toContain("Paid");
  expect(
    (await open({ ...lightning, method: "cashu_chat", status: "pending" }))
      .text,
  ).toContain("waiting to be delivered");
});

it("shows what a request paid in part has brought in", async () => {
  const detailsJson = JSON.stringify({ requestId: "request-1" });
  const { text } = await open(
    {
      amount: 100,
      contactId: someContact,
      detailsJson,
      direction: "in",
      method: "cashu_chat",
      status: "ok",
    },
    {
      amount: 40,
      detailsJson,
      direction: "in",
      method: "cashu_receive",
      mint: "https://mint.example",
      status: "ok",
    },
  );
  inOrder(text, [
    "pending",
    "hasn't been paid in full",
    "Received so far",
    "40",
  ]);
});
