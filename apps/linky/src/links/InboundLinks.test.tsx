import { encodeNpub, encodeNsec } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import type { SyncedNostrIdentity } from "@linky-fit/linky-core/lib/syncedNostrIdentity";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import { ContactId, createId } from "@linky-fit/linksync";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { provideScanCommands } from "../../test/scanCommands";

const openScanned = vi.hoisted(() => vi.fn());
vi.mock("../wallet/walletNavigation", () => ({
  useWalletNavigation: () => ({ openScanned }),
}));
vi.mock("../wallet/useLinkshuCommands", () => ({
  useLinkshuCommands: () => ({}),
}));
const readModel = await vi.hoisted(async () => {
  const { Atom: A } = await import("effect/reactivity");
  return {
    contacts: A.make<ReadonlyArray<ContactRowLike>>([]),
    loaded: A.make(true),
    hydrated: A.make(true),
    awaitingFirstHydration: A.make(false),
    identityToAdopt: A.make<SyncedNostrIdentity | null>(null),
  };
});
vi.mock("@linky-fit/linky-core/react/useLinksync", async () => {
  const { useAtomValue: useValue } = await import("@linky-fit/linkstr-react");
  const { Effect } = await import("effect");
  return {
    useAccountHydrated: () => useValue(readModel.hydrated),
    useAwaitingFirstHydration: () => useValue(readModel.awaitingFirstHydration),
    useContactsRepository: () => ({ all: Effect.succeed([]) }),
  };
});
vi.mock("@linky-fit/linky-core/react/useSyncedNostrIdentity", async () => {
  const { useAtomValue: useValue } = await import("@linky-fit/linkstr-react");
  return {
    useSyncedNostrIdentityToAdopt: () => useValue(readModel.identityToAdopt),
  };
});
vi.mock("@linky-fit/linky-core/react/contacts/useSaveNpubContact", () => ({
  useSaveNpubContact: () => vi.fn(),
}));
vi.mock("@linky-fit/linky-core/state/contacts/readModel", () => ({
  contactsAtom: readModel.contacts,
  contactsLoadedAtom: readModel.loaded,
}));

import { router } from "expo-router";
import { InboundLinks } from "./InboundLinks";
import { inboundLinks } from "./pendingLinks";

const TOKEN_TEXT = "cashu:cashuBexample";
const me = makeIdentity();
const sender = makeIdentity();
const CONTACT_ID = ContactId.orThrow(createId<"Contact">());

afterEach(() => {
  inboundLinks.reset();
  openScanned.mockClear();
  vi.mocked(router.push).mockClear();
  vi.mocked(router.navigate).mockClear();
});

describe("InboundLinks", () => {
  it("opens a link that waited for the session once, as typed text", async () => {
    const release = vi.fn();
    inboundLinks.offer({
      link: { _tag: "Text", text: TOKEN_TEXT },
      source: "url",
      release,
    });
    const registry = makeTestAppRegistry();
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);

    expect(scan.handleScannedText.mock.calls).toEqual([[TOKEN_TEXT]]);
    expect(release).toHaveBeenCalledOnce();
  });

  it("leaves another identity's tapped notification on its tab", async () => {
    inboundLinks.offer({
      link: {
        _tag: "NotificationOpen",
        detail: {
          route: "#wallet",
          outerEventId: "not-a-wrap-id",
          recipientPubkey: sender.pubkey,
        },
      },
      source: "notification",
    });
    const registry = makeTestAppRegistry({
      session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
    });
    registry.set(readModel.contacts, [
      { id: CONTACT_ID, npub: encodeNpub(sender.pubkey) },
    ]);
    provideScanCommands(registry);
    await render(<InboundLinks />, registry);

    await vi.waitFor(() =>
      expect(router.navigate).toHaveBeenCalledExactlyOnceWith("/wallet"),
    );
    expect(router.push).not.toHaveBeenCalled();
  });
});
