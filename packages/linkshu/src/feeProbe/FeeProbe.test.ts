import type {
  MeltQuoteBolt11Response,
  MintQuoteBolt11Response,
} from "@cashu/cashu-ts";
import { Amount as CashuAmount } from "@cashu/cashu-ts";
import { Effect, Exit, Layer } from "effect";
import { MintUrl } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { WalletInstances } from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { inMemoryKeyValueStore } from "../ports/inMemoryKeyValueStore";
import { fakeWallet } from "../testing/fakeWallet";
import { FeeProbeDraft } from "./domain";
import { FeeProbe } from "./FeeProbe";

const mint = MintUrl.make("https://mint.example");
const probeMint = MintUrl.make("https://probe.example");
const draft = new FeeProbeDraft({ mint, probeMint });

const invoice = "lnbc100u1pexampleinvoice";

const mintQuote = (): MintQuoteBolt11Response => ({
  quote: "mint-quote-1",
  request: invoice,
  unit: "sat",
  amount: CashuAmount.from(10_000),
  state: "UNPAID",
  expiry: null,
});

const meltQuote = (): MeltQuoteBolt11Response => ({
  quote: "melt-quote-1",
  amount: CashuAmount.from(10_000),
  unit: "sat",
  state: "UNPAID",
  expiry: 0,
  request: invoice,
  fee_reserve: CashuAmount.from(101),
  payment_preimage: null,
});

const makeWallets = () => {
  const calls: string[] = [];
  const wallet = (url: MintUrl): LoadedWallet =>
    fakeWallet({
      createMintQuoteBolt11: () => {
        calls.push(`mintQuote:${url}`);
        return Promise.resolve(mintQuote());
      },
      createMeltQuoteBolt11: () => {
        calls.push(`meltQuote:${url}`);
        return Promise.resolve(meltQuote());
      },
    });
  return { calls, wallet };
};

const makeHarness = () => {
  const { calls, wallet } = makeWallets();
  const layer = FeeProbe.layerWithoutDependencies.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          WalletInstances,
          WalletInstances.of({
            loadFresh: () => Effect.die("not under test"),
            get: (url) => Effect.succeed(wallet(url)),
          }),
        ),
        inMemoryKeyValueStore,
        Inspector.disabled,
      ),
    ),
  );
  const run = <A, E>(program: Effect.Effect<A, E, FeeProbe>) =>
    Effect.runPromiseExit(program.pipe(Effect.provide(layer)));
  return { run, calls };
};

const probe = Effect.flatMap(FeeProbe, (service) =>
  service.probeLightningFee(draft),
);

describe("FeeProbe", () => {
  it("prices a melt quote against another mint's invoice", async () => {
    const { run, calls } = makeHarness();

    const exit = await run(probe);

    assert(Exit.isSuccess(exit));
    expect(exit.value.amount).toBe(10_000);
    expect(exit.value.feeReserve).toBe(101);
    expect(exit.value.percent).toBeCloseTo(1.01);
    // The invoice comes from the probe mint, the price from the mint measured.
    expect(calls).toEqual([`mintQuote:${probeMint}`, `meltQuote:${mint}`]);
  });
});
