import {
  encodeNpub,
  EventId,
  FetchedMuteList,
  MuteListChange,
  ProfileMetadata,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  adoptMuteList,
  blockPubkey,
  readBlockList,
} from "@linky-fit/linky-core/lib/blockList";
import { profileCacheAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import {
  makeTestAppRegistry,
  memoryKvPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const [contact, profiled, stranger] = [
  makeIdentity(),
  makeIdentity(),
  makeIdentity(),
];

const { syncMuteList } = vi.hoisted(() => ({
  syncMuteList: vi.fn(async () => true),
}));
vi.mock("@linky-fit/linky-core/state/contacts/muteList", () => ({
  syncMuteListAtom: Atom.make(() => syncMuteList),
}));
vi.mock("@linky-fit/linky-core/react/contacts/useDisplayContacts", () => ({
  useContacts: () => [
    {
      id: "deleted-contact",
      name: "Pepa",
      nameSetByUser: 1,
      npub: encodeNpub(contact.pubkey),
      archivedAtSec: 100,
    },
  ],
}));

import { BlockedScreen } from "./BlockedScreen";

const renderScreen = async () => {
  const { ports } = memoryKvPorts();
  const { kv } = ports;
  const registry = makeTestAppRegistry({ ports });
  registry.set(profileCacheAtom, {
    metadataByNpub: {
      [encodeNpub(profiled.pubkey)]: new ProfileMetadata({
        displayName: "Karel",
      }),
    },
    pictureByNpub: {},
    statusByNpub: {},
  });
  return { kv, container: await render(<BlockedScreen />, registry) };
};

const rowOf = (container: HTMLElement, pubkey: string) =>
  container.querySelector(`[data-testid="blocked-${pubkey}"]`);

describe("BlockedScreen", () => {
  it("names each block by its contact, profile or npub, and unblocks one, publishing the mute list", async () => {
    const { ports } = memoryKvPorts();
    const { kv } = ports;
    for (const { pubkey } of [contact, profiled, stranger])
      blockPubkey(kv, pubkey);
    const registry = makeTestAppRegistry({ ports });
    registry.set(profileCacheAtom, {
      metadataByNpub: {
        [encodeNpub(profiled.pubkey)]: new ProfileMetadata({
          displayName: "Karel",
        }),
      },
      pictureByNpub: {},
      statusByNpub: {},
    });
    const container = await render(<BlockedScreen />, registry);

    expect(rowOf(container, contact.pubkey)?.textContent).toContain("Pepa");
    expect(rowOf(container, profiled.pubkey)?.textContent).toContain("Karel");
    expect(rowOf(container, stranger.pubkey)?.textContent).toContain(
      encodeNpub(stranger.pubkey).slice(0, 10),
    );

    await act(async () => {
      rowOf(container, contact.pubkey)?.querySelector("button")?.click();
    });
    expect(rowOf(container, contact.pubkey)).toBeNull();
    expect(readBlockList(kv)).toEqual([profiled.pubkey, stranger.pubkey]);
    expect(syncMuteList).toHaveBeenCalled();
  });

  it("follows blocks made elsewhere in the app and in merged mute lists", async () => {
    const { kv, container } = await renderScreen();
    const merge = (muted: boolean, at: number) =>
      act(async () => {
        adoptMuteList(
          kv,
          new FetchedMuteList({
            eventId: EventId.make("e".repeat(64)),
            pubkeys: muted ? [stranger.pubkey] : [],
            changes: [
              new MuteListChange({
                pubkey: stranger.pubkey,
                muted,
                at: UnixSeconds.make(at),
              }),
            ],
            createdAt: UnixSeconds.make(at),
          }),
        );
      });

    await act(async () => blockPubkey(kv, profiled.pubkey));
    expect(rowOf(container, profiled.pubkey)).not.toBeNull();
    await merge(true, 1_000);
    expect(rowOf(container, stranger.pubkey)).not.toBeNull();
    await merge(false, 1_001);
    expect(rowOf(container, stranger.pubkey)).toBeNull();
    expect(rowOf(container, profiled.pubkey)).not.toBeNull();
  });

  it("says so when nobody is blocked", async () => {
    const { container } = await renderScreen();
    expect(container.textContent).toContain("You haven't blocked anyone.");
  });
});
