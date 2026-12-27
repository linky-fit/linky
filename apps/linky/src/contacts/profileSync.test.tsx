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
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";

type Params = Parameters<typeof useLinkstrProfileSync>[0];

const pubkey = derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(9)));
const npub = encodeNpub(pubkey);

const lookedUpAgain = async (lud16: string | null, openedOn = "contacts") => {
  const registry = makeTestAppRegistry();
  const { kv } = registry.get(platformAtom);
  const update = vi.fn<Params["contactsRepository"]["update"]>(
    () => Effect.void,
  );
  const id = createId<"Contact">();
  const routeKindAtom = Atom.make(openedOn);
  function ProfileSync() {
    useLinkstrProfileSync({
      avatarCache: null,
      contacts: [{ id, npub, lnAddress: "old@pay.test" }],
      contactsRepository: { update },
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
  saveCachedProfile(
    kv,
    npub,
    new ProfileMetadata({ lud16: "old@pay.test" }),
    1,
  );
  await render(<ProfileSync />, registry);

  const newer = new ProfileUpdated({
    pubkey,
    metadata: new ProfileMetadata(lud16 === null ? {} : { lud16 }),
    updatedAt: UnixSeconds.make(2),
  });
  saveCachedProfile(kv, npub, newer.metadata, newer.updatedAt);
  const watch = registry.get(profileWatchHandlerAtom);
  // The watch drops events no newer than this.
  expect(watch?.knownUpdatedAt?.(pubkey, 0)).toBe(1);
  watch?.onEvent(newer);
  return {
    id,
    update,
    closeForm: () => act(async () => registry.set(routeKindAtom, "contacts")),
  };
};

it.each(["new@pay.test", null])(
  "follows a contact's Lightning address to %s when a lookup cached it first",
  async (lud16) => {
    const { id, update } = await lookedUpAgain(lud16);
    expect(update).toHaveBeenCalledExactlyOnceWith(id, { lnAddress: lud16 });
  },
);

it("clears a removed Lightning address once an open contact form closes", async () => {
  const { id, update, closeForm } = await lookedUpAgain(null, "contactNew");
  expect(update).not.toHaveBeenCalled();
  await closeForm();
  expect(update).toHaveBeenCalledExactlyOnceWith(id, { lnAddress: null });
});
