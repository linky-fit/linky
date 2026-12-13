import { encodeNpub, Pubkey } from "@linky-fit/linkstr";
import * as LS from "@linky-fit/linksync";
import { LOCAL_HIDDEN_LISTINGS_KEY } from "@linky-fit/linky-core/lib/hiddenListingsMigration";
import { useHiddenListingsMigration } from "@linky-fit/linky-core/react/collaboration/useHiddenListingsMigration";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { Effect } from "effect";
import { act } from "react";
import { afterEach, expect, it } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { localStorageKv } from "../platform/browserStorage.web";

const A = Pubkey.make(
  "32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245",
);
const S = Pubkey.make(
  "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d",
);
const run = Effect.runPromise;
afterEach(() => localStorage.clear());

it("moves the hides into the table without hiding again what another device showed", async () => {
  const { store } = makeTestLinkyStore();
  const contacts = LS.makeContactsRepository(store);
  const hidden = LS.makeHiddenListingsRepository(store);
  const alice = LS.createId<"Contact">();
  await run(
    Effect.all([
      contacts.insert({
        id: alice,
        npub: encodeNpub(A),
        hiddenListingIdsJson: '["bike","lamp"]',
      }),
      hidden.setHidden(A, "lamp", true),
      hidden.setHidden(A, "lamp", false),
    ]),
  );
  localStorage.setItem(LOCAL_HIDDEN_LISTINGS_KEY, `["${S}:milk"]`);
  const contactRows = await run(contacts.all);
  const props = {
    contactRows,
    contactsRepository: contacts,
    hiddenListingsRepository: hidden,
    hydrated: true,
    kv: localStorageKv,
  };
  const Probe = () => (useHiddenListingsMigration(props), null);
  const view = await renderIntoDocument(<Probe />);
  await act(async () => {});
  expect(LS.listingKeysOf(await run(hidden.all))).toEqual(
    new Set([LS.listingKey(A, "bike"), LS.listingKey(S, "milk")]),
  );
  expect((await run(contacts.byId(alice)))?.hiddenListingIdsJson).toBeNull();
  expect(localStorage.getItem(LOCAL_HIDDEN_LISTINGS_KEY)).toBeNull();
  await view.unmount();
});
