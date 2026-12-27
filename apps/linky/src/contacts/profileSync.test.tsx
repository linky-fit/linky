import {
  derivePubkey,
  encodeNpub,
  NostrSecretKey,
  ProfileMetadata,
  ProfileUpdated,
  UnixSeconds,
} from "@linky-fit/linkstr";
import {
  profileWatchHandlerAtom,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { createId } from "@linky-fit/linksync";
import { useLinkstrProfileSync } from "@linky-fit/linky-core/react/useLinkstrProfileSync";
import { saveCachedProfile } from "@linky-fit/linky-core/lib/profileCache";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { expect, it } from "vitest";
import { render } from "../../test/render";

type Params = Parameters<typeof useLinkstrProfileSync>[0];

const pubkey = derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(9)));
const npub = encodeNpub(pubkey);

/** A contact saved with an old address, on the screen `openedOn`. */
const savedContact = async (openedOn = "contacts") => {
  const registry = makeTestAppRegistry();
  const { kv } = registry.get(platformAtom);
  const id = createId<"Contact">();
  const routeKindAtom = Atom.make(openedOn);
  const lnAddressAtom = Atom.make<string | null>("old@pay.test");
  const contactsRepository: Params["contactsRepository"] = {
    update: (_, { lnAddress }) =>
      Effect.sync(() => {
        if (lnAddress !== undefined) registry.set(lnAddressAtom, lnAddress);
      }),
  };
  function ProfileSync() {
    useLinkstrProfileSync({
      avatarCache: null,
      contacts: [{ id, npub, lnAddress: useAtomValue(lnAddressAtom) }],
      contactsRepository,
      currentNpub: null,
      enabled: true,
      kv,
      routeKind: useAtomValue(routeKindAtom),
      setNostrMetadataByNpub: () => {},
      setNostrPictureByNpub: () => {},
      setNostrStatusByNpub: () => {},
    });
    return null;
  }
  const profile = (lud16: string | null, updatedAt: number) =>
    new ProfileUpdated({
      pubkey,
      metadata: new ProfileMetadata(lud16 === null ? {} : { lud16 }),
      updatedAt: UnixSeconds.make(updatedAt),
    });
  const lookUp = ({ metadata, updatedAt }: ProfileUpdated) =>
    saveCachedProfile(kv, npub, metadata, updatedAt);
  lookUp(profile("old@pay.test", 1));
  await render(<ProfileSync />, registry);
  return {
    profile,
    lookUp,
    /** A relay sends the profile; the watch drops one no newer than `knownUpdatedAt`. */
    relaySends: (sent: ProfileUpdated) =>
      act(async () => {
        const watch = registry.get(profileWatchHandlerAtom);
        if (sent.updatedAt > (watch?.knownUpdatedAt?.(pubkey, 0) ?? 0))
          watch?.onEvent(sent);
      }),
    closeForm: () => act(async () => registry.set(routeKindAtom, "contacts")),
    lnAddress: () => registry.get(lnAddressAtom),
  };
};

it.each(["new@pay.test", null])(
  "follows a contact's Lightning address to %s when a lookup cached it first",
  async (lud16) => {
    const contact = await savedContact();
    const newer = contact.profile(lud16, 2);
    contact.lookUp(newer);
    await contact.relaySends(newer);
    expect(contact.lnAddress()).toBe(lud16);
  },
);

it("follows a Lightning address changed under an open contact form, then removed", async () => {
  const contact = await savedContact("contactNew");
  await contact.relaySends(contact.profile("new@pay.test", 2));
  expect(contact.lnAddress()).toBe("old@pay.test");
  await contact.closeForm();
  expect(contact.lnAddress()).toBe("new@pay.test");
  await contact.relaySends(contact.profile(null, 3));
  expect(contact.lnAddress()).toBeNull();
});

it("clears a Lightning address removed under an open contact form", async () => {
  const contact = await savedContact("contactNew");
  await contact.relaySends(contact.profile(null, 2));
  await contact.closeForm();
  expect(contact.lnAddress()).toBeNull();
});
