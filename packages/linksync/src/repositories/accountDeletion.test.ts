import { Pubkey } from "@linky-fit/linkstr";
import { createId } from "../model/ids";
import { linkyStore, runNow } from "../testing/linky";
import { makeConnectedAppsRepository } from "./connectedApps";
import { domainTableRepository } from "./domainRepository";
import { makeSettingsRepository } from "./settings";
import {
  deleteLinkyRows,
  fazoleSupportConversationId,
  hasPaymentRisk,
} from "./accountDeletion";

it("tombstones Linky rows across rotations and preserves Fazole and the deletion marker on retry", () => {
  const { store } = linkyStore();
  const settings = makeSettingsRepository(store);
  const contacts = domainTableRepository(store, "contacts", "contact");
  const conversations = domainTableRepository(
    store,
    "messages",
    "conversation",
  );
  runNow(settings.setRaw("fazole.shop", "business"));
  runNow(settings.set("linkyAccountDeleted", "deleted"));
  const connectedApps = makeConnectedAppsRepository(store);
  const owner = Pubkey.make("a".repeat(64));
  runNow(
    connectedApps.add(owner, {
      id: "app",
      clientPubkey: owner,
      relays: [],
      name: null,
      url: null,
      permissions: [],
      connectedAtSec: 1,
    }),
  );
  runNow(contacts.insert({ id: createId<"Contact">(), name: "Alice" }));
  runNow(store.rotate("contacts"));
  runNow(contacts.insert({ id: createId<"Contact">(), name: "Bob" }));
  runNow(
    conversations.insert({ id: fazoleSupportConversationId, kind: "direct" }),
  );
  runNow(deleteLinkyRows(store));
  runNow(deleteLinkyRows(store));
  expect(runNow(contacts.all)).toEqual([]);
  expect(runNow(connectedApps.all)).toEqual([]);
  expect(runNow(conversations.all)).toHaveLength(1);
  expect(runNow(settings.getRaw("fazole.shop"))).toBe("business");
  expect(runNow(settings.get("linkyAccountDeleted"))).toBe("deleted");
});

it("blocks a pending transaction even without wallet proofs", () => {
  const { store } = linkyStore();
  expect(runNow(hasPaymentRisk(store))).toBe(false);
  runNow(
    domainTableRepository(store, "transactions", "transaction").insert({
      id: createId<"Transaction">(),
      status: "pending",
      createdAtSec: 1,
      direction: "out",
    }),
  );
  expect(runNow(hasPaymentRisk(store))).toBe(true);
});
