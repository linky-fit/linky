import { encodeNpub, Pubkey } from "@linky-fit/linkstr";
import {
  createId,
  listingKey,
  listingKeysOf,
  makeContactsRepository,
  makeHiddenListingsRepository,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { act } from "react";
import { afterEach, expect, it } from "vitest";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { localStorageKv } from "../platform/browserStorage.web";
import { LOCAL_HIDDEN_LISTINGS_KEY } from "@linky-fit/linky-core/lib/hiddenListingsMigration";
import { useHiddenListingsMigration } from "@linky-fit/linky-core/react/collaboration/useHiddenListingsMigration";

const ALICE = Pubkey.make(
  "32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245",
);
const STRANGER = Pubkey.make(
  "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d",
);

afterEach(() => localStorage.clear());

it("moves the hides into the table without hiding again what another device showed", async () => {
  const { store } = makeTestLinkyStore();
  const contacts = makeContactsRepository(store);
  const hidden = makeHiddenListingsRepository(store);
  const alice = createId<"Contact">();
  await Effect.runPromise(
    contacts.insert({
      id: alice,
      npub: encodeNpub(ALICE),
      hiddenListingIdsJson: '["bike","lamp"]',
    }),
  );
  await Effect.runPromise(hidden.setHidden(ALICE, "lamp", true));
  await Effect.runPromise(hidden.setHidden(ALICE, "lamp", false));
  localStorage.setItem(
    LOCAL_HIDDEN_LISTINGS_KEY,
    JSON.stringify([`${STRANGER}:milk`]),
  );
  const contactRows = await Effect.runPromise(contacts.all);

  const Probe = () => {
    useHiddenListingsMigration({
      contactRows,
      contactsRepository: contacts,
      hiddenListingsRepository: hidden,
      complete: true,
      stillComplete: store.complete("contacts"),
      kv: localStorageKv,
    });
    return null;
  };
  const view = await renderIntoDocument(<Probe />);
  await act(async () => {});

  expect(listingKeysOf(await Effect.runPromise(hidden.all))).toEqual(
    new Set([listingKey(ALICE, "bike"), listingKey(STRANGER, "milk")]),
  );
  expect(
    (await Effect.runPromise(contacts.byId(alice)))?.hiddenListingIdsJson,
  ).toBeNull();
  expect(localStorage.getItem(LOCAL_HIDDEN_LISTINGS_KEY)).toBeNull();
  await view.unmount();
});

it("clears no contact's hides once a new shard appeared, since that would copy the contact above its newer version", async () => {
  const { store } = makeTestLinkyStore();
  const contacts = makeContactsRepository(store);
  const hidden = makeHiddenListingsRepository(store);
  const alice = createId<"Contact">();
  await Effect.runPromise(
    contacts.insert({
      id: alice,
      npub: encodeNpub(ALICE),
      hiddenListingIdsJson: '["bike"]',
    }),
  );
  const contactRows = await Effect.runPromise(contacts.all);
  let complete = true;
  const hiddenListingsRepository: Pick<typeof hidden, "insertIfAbsent"> = {
    insertIfAbsent: (row) =>
      Effect.tap(hidden.insertIfAbsent(row), () =>
        Effect.sync(() => {
          complete = false;
        }),
      ),
  };
  const stillComplete = Effect.sync(() => complete);

  const Probe = () => {
    useHiddenListingsMigration({
      contactRows,
      contactsRepository: contacts,
      hiddenListingsRepository,
      complete: true,
      stillComplete,
      kv: localStorageKv,
    });
    return null;
  };
  const view = await renderIntoDocument(<Probe />);
  await act(async () => {});

  expect(
    (await Effect.runPromise(contacts.byId(alice)))?.hiddenListingIdsJson,
  ).toBe('["bike"]');
  await view.unmount();
});
