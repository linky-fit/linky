import { getEncodedToken, Mint, Wallet } from "@cashu/cashu-ts";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { Bip39Seed, MintUrl } from "../domain/primitives";
import { runLinkshu } from "../headless";
import { proof } from "../testing/fakeWallet";
import { allProofs, seedProofs } from "../testing/inventory";
import { MiniMint } from "../testing/miniMint";
import { ReceiveDraft } from "./domain";
import { Receive } from "./Receive";

const mint = MintUrl.make("https://mint.example");
const swap = "/v1/swap";
const config = { bip39Seed: Bip39Seed.make(new Uint8Array(64).fill(7)) };

const setup = () => {
  const issuer = new MiniMint();
  const original = issuer.addKeyset();
  vi.stubGlobal("fetch", issuer.fetch);
  const token = (label: string, id = original, unit = "sat") =>
    getEncodedToken({ mint, unit, proofs: [{ ...proof(4, label), id }] });
  return { issuer, token };
};

const receive = (text: string) =>
  Effect.flatMap(Receive, (service) =>
    service.receive(new ReceiveDraft({ text })),
  );

afterEach(() => vi.unstubAllGlobals());

it("recovers signed outputs after an unreadable swap answer and a rate-limited restore", async () => {
  const { issuer, token } = setup();
  const incoming = receive(token("payment"));
  issuer.onNext(swap, (answer) => {
    answer();
    return new Response("{");
  });
  await runLinkshu(
    config,
    Effect.gen(function* () {
      expect((yield* Effect.flip(incoming))._tag).toBe("MintUnreachable");
      issuer.onNext("/v1/restore", () => new Response("", { status: 429 }));
      expect((yield* Effect.flip(incoming))._tag).toBe("MintUnreachable");
      expect((yield* incoming).amount).toBe(4);
      expect(yield* allProofs).toMatchObject([
        { state: "available", amount: 4 },
      ]);
    }),
  );
});

it("recovers a swap that reaches the mint just as the wallet retries it", async () => {
  const { issuer, token } = setup();
  const incoming = receive(token("payment"));
  issuer.onNext(swap, (first) => {
    issuer.onNext(swap, (second) => {
      first();
      return second();
    });
    return new Response("", { status: 429 });
  });
  await runLinkshu(
    config,
    Effect.gen(function* () {
      expect((yield* Effect.flip(incoming))._tag).toBe("MintUnreachable");
      expect((yield* incoming).amount).toBe(4);
      expect(yield* allProofs).toMatchObject([
        { state: "available", amount: 4 },
      ]);
    }),
  );
});

it("never counts a colliding slot used for another payment of the same amount", async () => {
  const { issuer, token } = setup();
  await runLinkshu(config, receive(token("other device")));
  const text = token("payment");
  issuer.onNext(swap, (first) => {
    issuer.onNext(swap, () => new Response("", { status: 503 }));
    return first();
  });
  await runLinkshu(
    config,
    Effect.gen(function* () {
      expect((yield* Effect.flip(receive(text)))._tag).toBe("MintUnreachable");
      const sender = new Wallet(new Mint(mint), { unit: "sat" });
      yield* Effect.promise(async () => {
        await sender.loadMint();
        await sender.receive(text);
      });
      expect((yield* Effect.flip(receive(text)))._tag).toBe(
        "TokenAlreadySpent",
      );
      expect(yield* allProofs).toEqual([]);
    }),
  );
});

it("receives an old token after rotation and checks ownership on the next keyset change", async () => {
  const { issuer, token } = setup();
  await runLinkshu(
    config,
    Effect.gen(function* () {
      yield* receive(token("before"));
      issuer.addKeyset();
      expect((yield* receive(token("after"))).amount).toBe(4);
      const id = issuer.addKeyset();
      yield* seedProofs(
        "https://other.example",
        [{ ...proof(4, "foreign"), id }],
        "spent",
      );
      const refusal = yield* Effect.flip(receive(token("new", id)));
      expect(refusal).toMatchObject({
        _tag: "MintRejected",
        keysetOwner: "https://other.example",
      });
    }),
  );
});

it("a missing unit does not block a deferred receive in sat at the same mint", async () => {
  const { issuer, token } = setup();
  await runLinkshu(
    config,
    Effect.gen(function* () {
      expect(
        (yield* Effect.flip(receive(token("unsupported", undefined, "usd"))))
          ._tag,
      ).toBe("ReceiveDeferred");
      issuer.onNext("/v1/checkstate", () => new Response("", { status: 503 }));
      expect((yield* Effect.flip(receive(token("sat"))))._tag).toBe(
        "ReceiveDeferred",
      );
      issuer.addKeyset();
      const results = yield* (yield* Receive).resumeDeferred();
      expect(results.map(({ status }) => status)).toEqual([
        "pending",
        "received",
      ]);
      expect(yield* allProofs).toMatchObject([
        { state: "available", amount: 4 },
      ]);
    }),
  );
});
