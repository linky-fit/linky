import {
  derivePubkey,
  encodeNpub,
  NostrSecretKey,
  ProfileMetadata,
  ProfileUpdated,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { profileWatchHandlerAtom } from "@linky-fit/linkstr-react";
import { createId } from "@linky-fit/linksync";
import { useLinkstrProfileSync } from "@linky-fit/linky-core/react/useLinkstrProfileSync";
import {
  loadCachedProfile,
  saveCachedProfile,
} from "@linky-fit/linky-core/lib/profileCache";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { render } from "../../test/render";

type Params = Parameters<typeof useLinkstrProfileSync>[0];

const pubkey = derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(9)));
const npub = encodeNpub(pubkey);

function ProfileSync({ params }: { readonly params: Params }) {
  useLinkstrProfileSync(params);
  return null;
}

it.each([
  ["follows a contact's new Lightning address", "new@pay.test"],
  ["clears a Lightning address the contact removed", null],
])("%s that a lookup cached before the watch saw it", async (_, lud16) => {
  const registry = makeTestAppRegistry();
  const { kv } = registry.get(platformAtom);
  const update = vi.fn<Params["contactsRepository"]["update"]>(
    () => Effect.void,
  );
  const id = createId<"Contact">();
  saveCachedProfile(
    kv,
    npub,
    new ProfileMetadata({ lud16: "old@pay.test" }),
    1,
  );
  await render(
    <ProfileSync
      params={{
        avatarCache: null,
        contacts: [{ id, npub, lnAddress: "old@pay.test" }],
        contactsRepository: { update },
        currentNpub: null,
        enabled: true,
        kv,
        routeKind: "contacts",
        setNostrMetadataByNpub: () => {},
        setNostrPictureByNpub: () => {},
        setNostrStatusByNpub: () => {},
      }}
    />,
    registry,
  );
  const newer = new ProfileUpdated({
    pubkey,
    metadata: new ProfileMetadata(lud16 === null ? {} : { lud16 }),
    updatedAt: UnixSeconds.make(2),
  });
  saveCachedProfile(kv, npub, newer.metadata, newer.updatedAt);

  const watch = registry.get(profileWatchHandlerAtom);
  expect(watch?.knownUpdatedAt?.(pubkey, 0)).toBe(1);
  watch?.onEvent(newer);

  expect(update).toHaveBeenCalledExactlyOnceWith(id, { lnAddress: lud16 });
  expect(loadCachedProfile(kv, npub)?.updatedAt).toBe(2);
});
