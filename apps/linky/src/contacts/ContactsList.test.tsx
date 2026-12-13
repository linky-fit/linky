import { derivePubkey, encodeNpub, NostrSecretKey } from "@linky-fit/linkstr";
import { createId, createIdFromString } from "@linky-fit/linksync";
import type { DisplayContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { tokenContactPickAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Effect, Exit } from "effect";
import { router } from "expo-router";
import { act, useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const contact = (
  id: string,
  fields: Partial<DisplayContact> = {},
): DisplayContact & { id: string } => ({
  name: id,
  ...fields,
  id: createIdFromString<"Contact">(id),
});

const mocks = vi.hoisted(
  (): {
    sections: {
      conversations: DisplayContact[];
      others: DisplayContact[];
      pinned: DisplayContact[];
    };
    tokenSends: Array<{ contact: string; tokenId: string }>;
    tokenHold: Promise<void> | null;
    readonly fetchProfile: ReturnType<typeof vi.fn>;
    readonly searchProfiles: ReturnType<typeof vi.fn>;
  } => ({
    sections: { conversations: [], others: [], pinned: [] },
    tokenSends: [],
    tokenHold: null,
    fetchProfile: vi.fn(async () => Exit.succeed({ profile: null })),
    searchProfiles: vi.fn(),
  }),
);

vi.mock("../guide/Guide", () => ({ OnboardingChecklist: () => null }));
vi.mock("@linky-fit/linky-core/react/contacts/useContactsList", () => ({
  useContactsListView: () => ({
    contactFilterOptions: [],
    showGroupFilter: false,
    visibleContacts: mocks.sections,
  }),
}));
vi.mock("@linky-fit/linky-core/react/contacts/useContactSuggestions", () => ({
  useContactSuggestions: () => {},
}));
vi.mock("@linky-fit/linkstr-react", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    fetchProfile: mocks.fetchProfile,
    searchProfiles: mocks.searchProfiles,
  }),
}));
vi.mock(
  "@linky-fit/linky-core/react/contacts/useContactActions",
  async (orig) => ({
    ...(await orig<
      typeof import("@linky-fit/linky-core/react/contacts/useContactActions")
    >()),
    useOpenContactCandidate: () => vi.fn(),
    useOpenNewContactPage: () => () => router.push("/contact/new"),
  }),
);
vi.mock("@linky-fit/linky-core/state/contacts/readModel", async (orig) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await orig<
      typeof import("@linky-fit/linky-core/state/contacts/readModel")
    >()),
    contactsAtom: Atom.make(() => [
      ...mocks.sections.pinned,
      ...mocks.sections.conversations,
      ...mocks.sections.others,
    ]),
  };
});
vi.mock("@linky-fit/linky-core/react/wallet/useWalletTokens", async (orig) => {
  const { useAtom } = await import("@linky-fit/linkstr-react");
  const { tokenContactPickAtom: pickAtom } =
    await import("@linky-fit/linky-core/state/wallet/tokenActivity");
  return {
    ...(await orig<
      typeof import("@linky-fit/linky-core/react/wallet/useWalletTokens")
    >()),
    useTokenContactSend: () => {
      const [pick, setPick] = useAtom(pickAtom);
      return {
        cancelPendingCashuContactSend: async () => {},
        pendingCashuContactSend: null,
        pendingCashuTokenContactPickId: pick,
        sendCashuTokenToContact: async (
          c: { name?: string | null },
          tokenId: string,
        ) => {
          setPick(null);
          mocks.tokenSends.push({ contact: c.name ?? "", tokenId });
          await mocks.tokenHold;
        },
      };
    },
  };
});

import { useContactEditor } from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { ContactsList } from "./ContactScreens";

describe("ContactsList & editor", () => {
  beforeEach(() => {
    mocks.sections = { conversations: [], others: [], pinned: [] };
    mocks.tokenSends.length = 0;
    mocks.tokenHold = null;
  });

  it("ignores a second token-send pick while one send is in flight", async () => {
    mocks.sections.others = [
      contact("Alice", { npub: "npub1alice" }),
      contact("Bob", { npub: "npub1bob" }),
    ];
    let settle = () => {};
    mocks.tokenHold = new Promise((r) => {
      settle = r;
    });
    const tokenId = createId<"CashuOperation">();
    const registry = makeTestAppRegistry();
    registry.set(tokenContactPickAtom, tokenId);
    const container = await render(<ContactsList inPane={false} />, registry);
    const press = (name: string) =>
      act(async () => {
        container.querySelector<HTMLElement>(`[aria-label="${name}"]`)?.click();
      });

    await press("Alice");
    await act(async () => registry.set(tokenContactPickAtom, tokenId));
    await press("Bob");
    expect(mocks.tokenSends).toEqual([{ contact: "Alice", tokenId }]);
    await act(async () => settle());
    await act(async () => registry.set(tokenContactPickAtom, tokenId));
    await press("Bob");
    expect(mocks.tokenSends).toEqual([
      { contact: "Alice", tokenId },
      { contact: "Bob", tokenId },
    ]);
  });

  it("drops search hits claiming a NIP-05 verified to someone else", async () => {
    const pkOf = (s: number) =>
      derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(s)));
    const [owner, impostor, namesake] = [pkOf(9), pkOf(10), pkOf(11)];
    const hits = [
      {
        pubkey: owner,
        metadata: { name: "N", nip05: "nvk@primal.net" },
        updatedAt: 1,
      },
      {
        pubkey: impostor,
        metadata: { name: "fiatjaf", nip05: "NVK@primal.net" },
        updatedAt: 1,
      },
      {
        pubkey: namesake,
        metadata: { name: "nvk fan", nip05: "fan@example.com" },
        updatedAt: 1,
      },
    ];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ names: { nvk: owner } })),
    );
    mocks.searchProfiles.mockImplementation(
      async ({
        options,
      }: {
        options: { onHits: (h: typeof hits) => void };
      }) => {
        options.onHits(hits);
        return Exit.succeed(hits);
      },
    );
    const searchRef: {
      current: ReturnType<typeof useContactEditor>["searchNewContact"] | null;
    } = { current: null };
    const init = { id: createId<"Contact">(), name: "Alice" };
    function Probe() {
      const { searchNewContact } = useContactEditor({
        contacts: [init],
        contactsRepository: {
          insert: () => Effect.void,
          update: () => Effect.void,
        },
        currentNpub: null,
        navigate: vi.fn(),
        restoreContact: vi.fn(async () => ({ ok: true as const })),
        screen: "contactNew",
        selectedContactMetadata: null,
        selectedContact: init,
        setStatus: vi.fn(),
        t: (k) => k,
      });
      useEffect(() => {
        searchRef.current = searchNewContact;
      }, [searchNewContact]);
      return null;
    }
    await render(<Probe />, makeTestAppRegistry());
    expect(await searchRef.current?.("nvk@primal.net")).toEqual({
      kind: "found",
      contacts: [
        expect.objectContaining({
          npub: encodeNpub(owner),
          nip05Verified: true,
        }),
        expect.objectContaining({ npub: encodeNpub(namesake) }),
      ],
    });
    vi.restoreAllMocks();
  });
});
