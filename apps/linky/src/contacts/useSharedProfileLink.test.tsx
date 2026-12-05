import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createId } from "@linky-fit/linksync";
import { Effect } from "effect";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import type { ContactId } from "@linky-fit/linksync";
import {
  useSharedProfileLink as useCoreSharedProfileLink,
  type SharedProfileLinkSource,
} from "@linky-fit/linky-core/react/contacts/useSharedProfileLink";
import { readAddContactNpubFromHash } from "@linky-fit/linky-core/lib/inboundLink";
import {
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeLocalStorageSet,
} from "../platform/browserStorage.web";

const navigateTo = vi.fn();

/** A pending link in storage, and an `#add/<npub>` hash taken out of the address bar. */
const hashLinkSource: SharedProfileLinkSource = {
  readPending: () =>
    safeLocalStorageGet(PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY),
  savePending: (npub) =>
    safeLocalStorageSet(PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY, npub),
  clearPending: () =>
    safeLocalStorageRemove(PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY),
  subscribe: (accept) => {
    const acceptHashLink = () => {
      const npub = readAddContactNpubFromHash(window.location.hash);
      if (!npub) return;
      const { pathname, search } = window.location;
      window.history.replaceState(null, "", `${pathname}${search}#contacts`);
      accept(npub);
    };
    acceptHashLink();
    window.addEventListener("hashchange", acceptHashLink);
    return () => window.removeEventListener("hashchange", acceptHashLink);
  },
};

const useSharedProfileLink = (
  params: Omit<
    Parameters<typeof useCoreSharedProfileLink>[0],
    "openChat" | "openProfile" | "source"
  >,
) =>
  useCoreSharedProfileLink({
    ...params,
    openChat: (id: ContactId) => navigateTo({ route: "chat", id }),
    openProfile: () => navigateTo({ route: "profile" }),
    source: hashLinkSource,
  });

vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: vi.fn(),
}));

type Params = Parameters<typeof useSharedProfileLink>[0];

const peerNpub = encodeNpub(makeIdentity().pubkey);
const ownNpub = encodeNpub(makeIdentity().pubkey);
const contactId = createId<"Contact">();

const makeParams = (overrides: Partial<Params> = {}): Params => ({
  accountHydrated: true,
  contacts: [],
  contactsRepository: { all: Effect.succeed([]) },
  currentNpub: ownNpub,
  saveNpubContact: vi.fn((npub: string) => ({
    contact: { id: contactId, npub },
    created: true,
    npub,
  })),
  setChatDraftOf: vi.fn(),
  t: (key) => key,
  ...overrides,
});

const Probe = (params: Params) => {
  useSharedProfileLink(params);
  return null;
};

const openHashLink = async (hash: string) => {
  await act(async () => {
    window.history.replaceState(null, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
};

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "#wallet");
  vi.mocked(navigateTo).mockClear();
});
afterEach(() => localStorage.clear());

describe("opening a shared profile link", () => {
  it("saves the peer and opens the conversation once its row is read back", async () => {
    const params = makeParams();
    const view = await renderIntoDocument(<Probe {...params} />);
    await openHashLink(`#add/${peerNpub.toUpperCase()}`);

    expect(params.saveNpubContact).toHaveBeenCalledWith(peerNpub);
    expect(params.setChatDraftOf).toHaveBeenCalledWith(
      contactId,
      "sharedProfileGreeting",
    );
    expect(window.location.hash).toBe("#contacts");
    expect(navigateTo).not.toHaveBeenCalled();

    await view.rerender(<Probe {...params} contacts={[{ id: contactId }]} />);
    expect(navigateTo).toHaveBeenCalledWith({ route: "chat", id: contactId });
    expect(localStorage.getItem(PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY)).toBe(
      null,
    );
    await view.unmount();
  });

  it("waits for hydration, so a restored account finds the contact it has", async () => {
    localStorage.setItem(PENDING_SHARED_PROFILE_NPUB_STORAGE_KEY, peerNpub);
    const params = makeParams({ accountHydrated: false });
    const view = await renderIntoDocument(<Probe {...params} />);
    expect(params.saveNpubContact).not.toHaveBeenCalled();

    await view.rerender(<Probe {...params} accountHydrated />);
    expect(params.saveNpubContact).toHaveBeenCalledWith(peerNpub);
    await view.unmount();
  });

  it("opens the stored contact before the rendered contacts include it", async () => {
    const params = makeParams({
      contactsRepository: {
        all: Effect.succeed([{ id: contactId, npub: peerNpub }]),
      },
    });
    const view = await renderIntoDocument(<Probe {...params} />);
    await openHashLink(`#add/${peerNpub}`);

    expect(params.saveNpubContact).not.toHaveBeenCalled();
    expect(params.setChatDraftOf).not.toHaveBeenCalled();
    expect(navigateTo).not.toHaveBeenCalled();

    await view.rerender(<Probe {...params} contacts={[{ id: contactId }]} />);
    expect(navigateTo).toHaveBeenCalledWith({ route: "chat", id: contactId });
    await view.unmount();
  });

  it("drafts no greeting for an existing contact", async () => {
    const params = makeParams({
      contacts: [{ id: contactId }],
      saveNpubContact: vi.fn((npub: string) => ({
        contact: { id: contactId, npub },
        created: false,
        npub,
      })),
    });
    const view = await renderIntoDocument(<Probe {...params} />);
    await openHashLink(`#add/${peerNpub}`);

    expect(params.setChatDraftOf).not.toHaveBeenCalled();
    expect(navigateTo).toHaveBeenCalledWith({ route: "chat", id: contactId });
    await view.unmount();
  });

  it("opens the profile for the user's own link", async () => {
    const params = makeParams();
    const view = await renderIntoDocument(<Probe {...params} />);
    await openHashLink(`#add/${ownNpub}`);

    expect(params.saveNpubContact).not.toHaveBeenCalled();
    expect(navigateTo).toHaveBeenCalledWith({ route: "profile" });
    await view.unmount();
  });
});
