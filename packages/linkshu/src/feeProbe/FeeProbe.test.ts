import { Amount as CA } from "@cashu/cashu-ts";
import { Effect } from "effect";
import { MintUrl } from "../domain";
import * as H from "../testing/harness";
import { FeeProbe, FeeProbeDraft } from "./FeeProbe";

const mint = MintUrl.make("https://mint.example");
const probeMint = MintUrl.make("https://probe.example");
const invoice = "lnbc100u1pexampleinvoice";

describe("FeeProbe", () => {
  it("prices a melt quote against another mint's invoice", async () => {
    const calls: string[] = [];
    const h = H.makeSvcRunner(FeeProbe, FeeProbe.layerWithoutDependencies, {
      get: (url) =>
        Effect.succeed(
          H.fakeWallet({
            createMintQuoteBolt11: () => {
              calls.push(`mintQuote:${url}`);
              return Promise.resolve(
                H.mintQuoteRes({
                  quote: "mint-quote-1",
                  request: invoice,
                  amount: CA.from(10_000),
                  expiry: null,
                }),
              );
            },
            createMeltQuoteBolt11: () => {
              calls.push(`meltQuote:${url}`);
              return Promise.resolve(
                H.meltQuoteRes({
                  quote: "melt-quote-1",
                  request: invoice,
                  amount: CA.from(10_000),
                  fee_reserve: CA.from(101),
                  expiry: 0,
                }),
              );
            },
          }),
        ),
    });
    const res = await h.call((s) =>
      s.probeLightningFee(new FeeProbeDraft({ mint, probeMint })),
    );
    expect([res.amount, res.feeReserve]).toEqual([10_000, 101]);
    expect(res.percent).toBeCloseTo(1.01);
    expect(calls).toEqual([`mintQuote:${probeMint}`, `meltQuote:${mint}`]);
  });
});
