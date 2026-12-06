import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createId } from "@linky-fit/linksync";
import { Effect } from "effect";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type { ContactId } from "@linky-fit/linksync";
import {
  useSharedProfileLink as useCoreSharedProfileLink,
  type SharedProfileLinkSource,
} from "@linky-fit/linky-core/react/contacts/useSharedProfileLink";

const navigateTo = vi.fn();

/** A link source the test drives: a link stored for later, and links offered to the running hook. */
const linkSource: {
  pending: string | null;
  accept: ((npub: string) => void) | null;
} = { pending: null, accept: null };
const injectedSource: SharedProfileLinkSource = {
  readPending: () => linkSource.pending,
  savePending: (npub) => {
    linkSource.pending = npub;
  },
  clearPending: () => {
    linkSource.pending = null;
  },
  subscribe: (accept) => {
    linkSource.accept = accept;
    return () => {
      linkSource.accept = null;
    };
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
    source: injectedSource,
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
    restored: false,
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

const offerLink = async (npub: string) => {
  await act(async () => {
    linkSource.accept?.(npub);
  });
};

beforeEach(() => {
  linkSource.pending = null;
  vi.mocked(navigateTo).mockClear();
});

describe("opening a shared profile link", () => {
  it("saves the peer and opens the conversation once its row is read back", async () => {
    const params = makeParams();
    const view = await renderIntoDocument(<Probe {...params} />);
    await offerLink(peerNpub);

    expect(params.saveNpubContact).toHaveBeenCalledWith(peerNpub);
    expect(params.setChatDraftOf).toHaveBeenCalledWith(
      contactId,
      "sharedProfileGreeting",
    );
    expect(navigateTo).not.toHaveBeenCalled();

    await view.rerender(<Probe {...params} contacts={[{ id: contactId }]} />);
    expect(navigateTo).toHaveBeenCalledWith({ route: "chat", id: contactId });
    expect(linkSource.pending).toBe(null);
    await view.unmount();
  });

  it("waits for hydration, so a restored account finds the contact it has", async () => {
    linkSource.pending = peerNpub;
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
    await offerLink(peerNpub);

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
        restored: false,
        npub,
      })),
    });
    const view = await renderIntoDocument(<Probe {...params} />);
    await offerLink(peerNpub);

    expect(params.setChatDraftOf).not.toHaveBeenCalled();
    expect(navigateTo).toHaveBeenCalledWith({ route: "chat", id: contactId });
    await view.unmount();
  });

  it("opens the profile for the user's own link", async () => {
    const params = makeParams();
    const view = await renderIntoDocument(<Probe {...params} />);
    await offerLink(ownNpub);

    expect(params.saveNpubContact).not.toHaveBeenCalled();
    expect(navigateTo).toHaveBeenCalledWith({ route: "profile" });
    await view.unmount();
  });
});
