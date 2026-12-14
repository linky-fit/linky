import {
  GroupMessageReceipt,
  RelayRejection,
  RelayUrl,
  RumorId,
  WrapDelivery,
  WrapId,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Schema } from "effect";
import { expect, it } from "vitest";
import {
  directPublication,
  groupPublications,
  mergePublications,
  MessagePublications,
  publicationKey,
} from "./messagePublications";

const id = RumorId.make("ab".repeat(32));
const delivery = (relay: string) =>
  new WrapDelivery({
    wrapId: WrapId.make("cd".repeat(32)),
    acceptedBy: [RelayUrl.make(relay)],
    rejectedBy: [
      new RelayRejection({
        relay: RelayUrl.make("wss://unconfirmed.test?token=private"),
        detail: "private rejection",
      }),
    ],
  });

it("keeps the original recipients' relay results across a partial group retry and excludes the self copy", () => {
  const me = makeIdentity().pubkey;
  const ben = makeIdentity().pubkey;
  const carla = makeIdentity().pubkey;
  const first = groupPublications(
    new GroupMessageReceipt({
      rumorId: id,
      failed: [carla],
      missingRelays: [],
      copies: [
        { recipient: me, delivery: delivery("wss://self.test") },
        { recipient: ben, delivery: delivery("wss://ben.test") },
        {
          recipient: carla,
          delivery: new WrapDelivery({
            ...delivery("wss://carla.test"),
            acceptedBy: [],
          }),
        },
      ],
    }),
    me,
  );
  const retry = groupPublications(
    new GroupMessageReceipt({
      rumorId: id,
      failed: [],
      missingRelays: [],
      copies: [{ recipient: carla, delivery: delivery("wss://carla.test") }],
    }),
    me,
  );
  const history = mergePublications(first, retry);
  expect(Object.keys(history)).toHaveLength(2);
  expect(history[publicationKey(id, ben)]?.accepted).toEqual([
    "wss://ben.test",
  ]);
  expect(history[publicationKey(id, carla)]?.accepted).toEqual([
    "wss://carla.test",
  ]);
  expect(history[publicationKey(id, me)]).toBeUndefined();
});

it("persists relay addresses without query strings, rejection details or message identifiers", () => {
  const history = directPublication({
    rumorId: id,
    recipientCopy: delivery("wss://relay.test/inbox?token=private"),
  });
  const json = JSON.stringify(history);
  expect(json).not.toContain("private");
  expect(json).not.toContain(id);
  expect(
    Schema.decodeUnknownSync(Schema.fromJsonString(MessagePublications))(json)[
      publicationKey(id, null)
    ],
  ).toEqual({
    accepted: ["wss://relay.test/inbox"],
    rejected: ["wss://unconfirmed.test"],
  });
});
