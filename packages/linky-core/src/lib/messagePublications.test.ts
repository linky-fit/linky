import {
  RelayRejection,
  RelayUrl,
  RumorId,
  WrapDelivery,
  WrapId,
} from "@linky-fit/linkstr";
import { Schema } from "effect";
import { expect, it } from "vitest";
import {
  directPublication,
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
