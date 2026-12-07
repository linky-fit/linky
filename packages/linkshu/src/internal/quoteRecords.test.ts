import { Effect } from "effect";
import {
  Amount,
  Bolt11Invoice,
  CurrencyUnit,
  KeysetId,
  MintUrl,
  NonNegativeAmount,
  QuoteId,
  UnixSeconds,
} from "../domain/primitives";
import { meltRecords } from "../melt/internal/meltRecords";
import { makeInMemoryKeyValueStore } from "../ports/inMemoryKeyValueStore";
import { makeInMemoryOperationStore } from "../ports/inMemoryOperationStore";
import { recordingInspector } from "../testing/inspector";

const draft = {
  quoteId: QuoteId.make("quote-1"),
  mint: MintUrl.make("https://mint.example"),
  unit: CurrencyUnit.make("sat"),
  keysetId: KeysetId.make("009a1f293253e41e"),
  invoice: Bolt11Invoice.make("lnbc1fakeinvoice"),
  amount: Amount.make(10),
  feeReserve: NonNegativeAmount.make(2),
  inputsTotal: Amount.make(13),
  expiresAt: null,
  createdAt: UnixSeconds.make(1),
  counter: null,
  envelope: null,
};

describe("quoteRecordStore", () => {
  it("settles a melt record with its counter and paid status", async () => {
    const store = makeInMemoryOperationStore();
    const records = meltRecords({
      kv: makeInMemoryKeyValueStore(),
      operationStore: store,
      inspector: recordingInspector().service,
    });

    const created = await Effect.runPromise(records.create(draft));
    const attempted = await Effect.runPromise(records.withCounter(created, 66));
    await Effect.runPromise(records.settle(attempted, "paid"));

    expect(await Effect.runPromise(store.loadAll)).toMatchObject([
      { id: created.id, status: "paid", counter: 66, error: null },
    ]);
  });
});
