import { encodeNsec } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  activeNostrIdentityId,
  OwnerId,
  type NostrIdentityRecord,
} from "@linky-fit/linksync";
import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { testPlatformPorts } from "../../../testUtils/appRegistry";
import { signedInSession } from "@linky-fit/linky-core/testing/appRegistry";
import { renderIntoDocument } from "../../../testUtils/renderIntoDocument";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import { toSyncedNostrIdentity } from "@linky-fit/linky-core/lib/syncedNostrIdentity";
import { useIdentityOwnersComposition } from "./useIdentityOwnersComposition";

const mocks = vi.hoisted(() => {
  const synced: { row: NostrIdentityRecord | null } = { row: null };
  return { calls: new Array<string>(), synced };
});

vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useAppOwnerId: () => "owner-1",
  useIdentityRepository: () => null,
  useInboxCursorsRepository: () => null,
}));
vi.mock("@linky-fit/linky-core/react/useSyncedNostrIdentity", () => ({
  useSyncedNostrIdentityToAdopt: () =>
    mocks.synced.row ? toSyncedNostrIdentity(mocks.synced.row) : null,
}));
vi.mock("../useProfileAuthDomain", () => ({
  useProfileAuthDomain: () => ({}),
}));
vi.mock("@linky-fit/linky-core/react/useProvideOwnerCommands", () => ({
  useProvideOwnerCommands: () => {},
}));
vi.mock("../../lib/beaconStore", () => ({
  stopBeaconForIdentityChange: () => mocks.calls.push("stopBeacon"),
}));
vi.mock("../../../platform/identitySecrets", () => ({
  persistSyncedActiveNostrIdentity: async () => {
    mocks.calls.push("persistIdentity");
  },
}));

const localNsec = encodeNsec(makeIdentity().secretKey);
const syncedNsec = encodeNsec(makeIdentity().secretKey);

const mount = async () => {
  const registry = AtomRegistry.make({
    initialValues: [
      [
        platformAtom,
        testPlatformPorts({
          lifecycle: {
            ...testPlatformPorts().lifecycle,
            reload: () => mocks.calls.push("reload"),
          },
        }),
      ],
      [sessionAtom, signedInSession({ nsec: localNsec })],
    ],
  });
  const Harness = () => {
    useIdentityOwnersComposition({
      currentNsec: localNsec,
      lang: "en",
      pushToast: () => {},
      t: (key) => key,
    });
    return null;
  };
  const { unmount } = await renderIntoDocument(
    <RegistryContext.Provider value={registry}>
      <Harness />
    </RegistryContext.Provider>,
  );
  await act(async () => {});
  await unmount();
  return registry;
};

describe("an identity switch synced from another device", () => {
  it("stops the beacon before reloading into the synced identity", async () => {
    mocks.calls.length = 0;
    mocks.synced.row = {
      id: activeNostrIdentityId,
      nsec: syncedNsec,
      npub: null,
      source: null,
      switchedAtSec: null,
      ownerId: OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    const registry = await mount();

    expect(mocks.calls).toEqual(["stopBeacon", "persistIdentity", "reload"]);
    // The page still runs on the seed's identity until the reload, so its re-derivation cannot write that identity back.
    expect(sessionSecrets(registry.get(sessionAtom))?.nsec).toBe(localNsec);
  });

  it("leaves the beacon alone while the synced identity matches", async () => {
    mocks.calls.length = 0;
    mocks.synced.row = null;

    await mount();

    expect(mocks.calls).toEqual([]);
  });
});
