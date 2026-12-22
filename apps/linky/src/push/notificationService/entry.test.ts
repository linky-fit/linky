import { createLinkyBankPaymentOfferEvent } from "@linky-fit/linky-core/testing/bankPaymentOfferEvent";
import { encodeNpub, encodeNsec, type Pubkey } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { wrapEvent } from "nostr-tools/nip59";
import { describe, expect, it } from "vitest";
import type { NotificationContext } from "../pushedNotification";
import "./entry";

const me = makeIdentity();
const peer = makeIdentity();
const nsec = encodeNsec(me.secretKey);

const wrapFromPeer = (content: string) =>
  JSON.parse(
    JSON.stringify(
      wrapEvent(
        {
          pubkey: peer.pubkey,
          created_at: 1_754_000_000,
          kind: 14,
          tags: [["p", me.pubkey]],
          content,
        },
        peer.secretKey,
        me.pubkey,
      ),
    ),
  );

const context = (
  contactNames: Record<string, string> = {},
): NotificationContext => ({
  recipientPubkey: me.pubkey,
  readRelays: [],
  language: "cs",
  operatorPubkey: null,
  contactNames,
  blockedPubkeys: [],
});

/** What the notification service extension hands the bundle, and what it shows. */
const notify = (input: {
  recipientPubkey?: Pubkey;
  context?: NotificationContext;
  wrap?: unknown;
}): unknown => {
  const linkyNotification: unknown = Reflect.get(
    globalThis,
    "linkyNotification",
  );
  if (typeof linkyNotification !== "function")
    throw new Error("the bundle defines no linkyNotification");
  const output: unknown = linkyNotification(
    JSON.stringify({
      nsec,
      recipientPubkey: input.recipientPubkey ?? me.pubkey,
      wrap: input.wrap ?? wrapFromPeer("Posílám fakturu"),
      context: input.context ?? context(),
    }),
  );
  return typeof output === "string" ? JSON.parse(output) : output;
};

describe("the notification service extension's script", () => {
  it("shows a read-only notice without the amount unless proxy payments are supported", () => {
    const event = createLinkyBankPaymentOfferEvent({
      amountText: "250 CZK",
      clientId: "offer",
      createdAt: 1_754_000_000,
      recipientPublicKey: me.pubkey,
      senderPublicKey: peer.pubkey,
    });
    const wrap = wrapEvent(event, peer.secretKey, me.pubkey);
    const input = { ...context(), language: "en" };
    expect(notify({ wrap, context: input })).toMatchObject({
      body: "Someone requested a proxy payment. This platform doesn’t support proxy payments.",
      senderPubkey: peer.pubkey,
    });
    expect(
      notify({ wrap, context: { ...input, proxyPayments: true } }),
    ).toMatchObject({
      body: expect.stringContaining("250 CZK"),
    });
  });

  it("titles the decrypted message with the sender's contact name", () => {
    expect(notify({ context: context({ [peer.pubkey]: "Jana" }) })).toEqual({
      title: "Jana",
      body: "Posílám fakturu",
      senderPubkey: peer.pubkey,
      unreadPeer: peer.pubkey,
    });
  });

  it("titles a sender who is no contact with their short npub", () => {
    expect(notify({})).toMatchObject({
      title: formatShortNpub(encodeNpub(peer.pubkey)),
    });
  });

  it("shows nothing for a push to another identity or a wrap it cannot read", () => {
    const other = makeIdentity().pubkey;
    expect(notify({ recipientPubkey: other })).toBeNull();
    expect(
      notify({ context: { ...context(), recipientPubkey: other } }),
    ).toBeNull();
    expect(notify({ wrap: { kind: 1059 } })).toBeNull();
  });

  it("shows nothing of a blocked sender's message", () => {
    expect(
      notify({ context: { ...context(), blockedPubkeys: [peer.pubkey] } }),
    ).toBeNull();
  });
});
