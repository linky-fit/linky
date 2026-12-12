import { PrivateDirectMessage } from "nostr-tools/kinds";
import { npubEncode } from "nostr-tools/nip19";
import { unwrapEvent } from "nostr-tools/nip59";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import type { Event } from "nostr-tools/pure";
import { describe, expect, it } from "vitest";
import { handleContactRequest } from "./contact";
import type { Publish } from "./contact";

const keys = [generateSecretKey(), generateSecretKey()];
const pubkeys = keys.map(getPublicKey);
const recipients = pubkeys.map(npubEncode);
const relays = ["wss://one.test", "wss://two.test"];
const contact = {
  email: "lumen@example.com",
  message: "Máme kavárnu a rádi bychom fazole vyzkoušeli.",
};

const req = (body: unknown) =>
  new Request("https://fazole.fit/api/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const accepting = (): Publish & { readonly sent: [string[], Event][] } => {
  const sent: [string[], Event][] = [];
  const publish: Publish = (to, event) => {
    sent.push([[...to], event]);
    return Promise.resolve(
      to.map(() => ({ status: "fulfilled", value: "" }) as const),
    );
  };
  return Object.assign(publish, { sent });
};

describe("handleContactRequest", () => {
  it("sends one rumor tagging every recipient, wrapped for each, to the relays", async () => {
    const publish = accepting();
    const res = await handleContactRequest(req(contact), {
      recipients,
      relays,
      publish,
      now: () => 1_700_000_000_000,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "OK" });
    expect(publish.sent.map(([to]) => to)).toEqual([relays, relays]);

    const rumors = keys.map((key, i) => unwrapEvent(publish.sent[i]![1], key));
    expect(new Set(rumors.map((r) => r.id)).size).toBe(1);
    const [rumor] = rumors;
    expect(rumor?.kind).toBe(PrivateDirectMessage);
    expect(rumor?.created_at).toBe(1_700_000_000);
    expect(rumor?.tags).toEqual([
      ...pubkeys.map((k) => ["p", k]),
      ["subject", "fazole.fit: lumen@example.com"],
    ]);
    expect(rumor?.content).toBe(
      `Email: lumen@example.com\n\n${contact.message}`,
    );
    expect(pubkeys).not.toContain(rumor?.pubkey);
  });

  it("rejects a body without a way to reach the sender", async () => {
    const publish = accepting();
    const res = await handleContactRequest(req({ message: "Hello" }), {
      recipients,
      relays,
      publish,
    });
    expect(res.status).toBe(400);
    expect(publish.sent).toEqual([]);
  });
});
