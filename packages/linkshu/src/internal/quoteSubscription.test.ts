import { Mint, Wallet } from "@cashu/cashu-ts";
import { Effect, Fiber } from "effect";
import { QuoteId } from "../domain/primitives";
import { mintQuoteSocket } from "../testing/mintQuoteSocket";
import { recordingInspector } from "../testing/inspector";
import { awaitMintQuoteSettled } from "./quoteSubscription";

describe("mint quote socket lifetime", () => {
  it("reconnects an acknowledged subscription and receives a PAID replayed while disconnected", async () => {
    const server = await mintQuoteSocket();
    const wallet = new Wallet(new Mint(server.mint));
    const quoteId = QuoteId.make("quote-1");
    const fiber = Effect.runFork(
      awaitMintQuoteSettled(wallet, { mint: server.mint, quoteId }).pipe(
        Effect.provide(recordingInspector().layer),
      ),
    );
    try {
      await vi.waitFor(() => {
        expect(
          wallet.mint.webSocketConnection?.activeSubscriptions,
        ).toHaveLength(1);
      });
      // Change state without a push, as if payment happened while disconnected.
      server.states.set(quoteId, "PAID");
      server.disconnect();
      const result = await Effect.runPromise(
        Fiber.join(fiber).pipe(Effect.timeout("2500 millis")),
      );
      expect(result.state).toBe("PAID");
      expect(server.subscribedQuotes).toEqual([quoteId, quoteId]);
    } finally {
      await Effect.runPromise(Fiber.interrupt(fiber));
      await server.close();
    }
  });
});
