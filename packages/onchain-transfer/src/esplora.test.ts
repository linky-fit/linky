import { Effect } from "effect";
import {
  depositStatus,
  makeEsploraClient,
  paysAddress,
  type EsploraFetch,
  type EsploraTransaction,
} from "./esplora";

const address = "bcrt1pdeposit";
const other = "bcrt1pother";

const tx = (
  txid: string,
  outputs: ReadonlyArray<readonly [string | null, number]>,
  blockHeight: number | null,
): EsploraTransaction => ({
  txid,
  vout: outputs.map(([to, value]) =>
    to === null ? { value } : { scriptpubkey_address: to, value },
  ),
  status:
    blockHeight === null
      ? { confirmed: false }
      : { confirmed: true, block_height: blockHeight },
});

describe("paysAddress", () => {
  it("sums the outputs paying the address", () => {
    expect(
      paysAddress(
        tx(
          "a",
          [
            [address, 1_000],
            [other, 5_000],
            [null, 7],
            [address, 500],
          ],
          null,
        ),
        address,
      ),
    ).toBe(1_500);
    expect(paysAddress(tx("b", [[other, 5_000]], null), address)).toBe(0);
  });
});

describe("depositStatus", () => {
  it("sums several deposits and takes the least confirmed", () => {
    expect(
      depositStatus({
        address,
        transactions: [
          tx("a", [[address, 60_000]], 100),
          tx("b", [[address, 40_000]], 104),
          tx("c", [[other, 9]], 90),
        ],
        tipHeight: 105,
      }),
    ).toEqual({ receivedSat: 100_000, confirmations: 2, txids: ["a", "b"] });
  });

  it("is unconfirmed while any deposit is in the mempool", () => {
    expect(
      depositStatus({
        address,
        transactions: [
          tx("a", [[address, 60_000]], 100),
          tx("b", [[address, 40_000]], null),
        ],
        tipHeight: 105,
      }),
    ).toEqual({ receivedSat: 100_000, confirmations: 0, txids: ["a", "b"] });
  });
});

const fakeFetch = (
  routes: Record<string, { readonly status?: number; readonly body: string }>,
): { readonly fetch: EsploraFetch; readonly urls: string[] } => {
  const urls: string[] = [];
  return {
    urls,
    fetch: (url) => {
      urls.push(url);
      const route = routes[url];
      if (route === undefined) return Promise.reject(new Error("offline"));
      const status = route.status ?? 200;
      return Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        text: () => Promise.resolve(route.body),
      });
    },
  };
};

describe("makeEsploraClient", () => {
  const base = "http://localhost:3002";

  const failure = (route: {
    readonly status?: number;
    readonly body: string;
  }) => {
    const { fetch } = fakeFetch({ [`${base}/blocks/tip/height`]: route });
    return Effect.runPromise(
      Effect.flip(makeEsploraClient({ baseUrl: base, fetch }).tipHeight()),
    );
  };

  it("fails with EsploraError for an answer that does not decode", async () => {
    const error = await failure({ body: "tip" });
    expect(error._tag).toBe("EsploraError");
    expect(error.status).toBeUndefined();
  });
});
