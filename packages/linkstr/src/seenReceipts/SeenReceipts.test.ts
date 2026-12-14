import { Effect, Layer } from "effect";
import { finalizeEvent } from "nostr-tools";
import { RelayUrl, UnixSeconds } from "../domain/primitives";
import { runLinkstr } from "../headless";
import type { SignedWrapEvent } from "../internal/nostrEvent";
import { NostrTransport } from "../services/NostrTransport";
import { makeIdentity } from "../testing";
import { stubWrapTransportService } from "../testing/transport";
import { SeenReceipts } from "./SeenReceipts";
import { SeenReceiptDraft } from "./domain";

const alice = makeIdentity();
const bob = makeIdentity();
const inbox = RelayUrl.make("wss://bob.test");
const own = RelayUrl.make("wss://alice.test");
const draft = new SeenReceiptDraft({
  to: bob.pubkey,
  sinceSec: UnixSeconds.make(1),
  seenUpToSec: UnixSeconds.make(2),
});

it.each([true, false])(
  "checks visibility after connecting to the peer's inbox (still visible: %s)",
  async (visible) => {
    const published: SignedWrapEvent[] = [];
    let connected = false;
    const list = finalizeEvent(
      {
        created_at: 100,
        kind: 10050,
        content: "",
        tags: [["relay", inbox]],
      },
      bob.secretKey,
    );
    const transport = Layer.succeed(NostrTransport, {
      ...stubWrapTransportService(published, () => true, {
        fetch: () => Effect.succeed([list]),
      }),
      connect: (relays) =>
        Effect.sync(() => {
          connected = relays.includes(inbox);
          return connected;
        }),
    });
    const result = await runLinkstr(
      {
        secretKey: alice.secretKey,
        readRelays: [own],
        writeRelays: [own],
        dmRelays: [own],
        transport,
      },
      Effect.flatMap(SeenReceipts, (receipts) =>
        receipts.sendLatest(() => (connected && !visible ? null : draft)),
      ),
    );
    expect(connected).toBe(true);
    expect(published).toHaveLength(visible ? 2 : 0);
    expect(result?.recipientCopy.acceptedBy ?? []).toEqual(
      visible ? [inbox] : [],
    );
  },
);
