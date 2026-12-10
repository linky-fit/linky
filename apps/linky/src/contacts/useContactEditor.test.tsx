import { derivePubkey, encodeNpub, NostrSecretKey } from "@linky-fit/linkstr";
import { createId } from "@linky-fit/linksync";
import { Effect, Exit } from "effect";
import React from "react";
import { expect, it, vi } from "vitest";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { makeTestAppRegistry } from "../../test/webAppRegistry";
import { renderIntoDocument as renderBare } from "../../test/renderIntoDocument";
import { useContactEditor } from "@linky-fit/linky-core/react/contacts/useContactEditor";

const relays = vi.hoisted(() => ({
  fetchProfile: vi.fn(async () => Exit.succeed({ profile: null })),
  searchProfiles: vi.fn(),
}));

vi.mock("@linky-fit/linkstr-react", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@linky-fit/linkstr-react")>();
  return {
    ...actual,
    useLinkstrCommands: () => ({
      fetchProfile: relays.fetchProfile,
      searchProfiles: relays.searchProfiles,
    }),
  };
});
vi.mock("@linky-fit/linky-core/react/contacts/useContactSuggestions", () => ({
  useContactSuggestions: () => {},
}));

const registry = makeTestAppRegistry();
const renderIntoDocument = async (element: React.ReactElement) => {
  const view = await renderBare(
    <RegistryContext.Provider value={registry}>
      {element}
    </RegistryContext.Provider>,
  );
  return {
    ...view,
    rerender: (next: React.ReactElement) =>
      view.rerender(
        <RegistryContext.Provider value={registry}>
          {next}
        </RegistryContext.Provider>,
      ),
  };
};

type Params = Parameters<typeof useContactEditor>[0];
const contactId = createId<"Contact">();
const initialContact = { id: contactId, name: "Alice" };
const params: Params = {
  contacts: [initialContact],
  contactsRepository: {
    insert: () => Effect.void,
    update: () => Effect.void,
  },
  currentNpub: null,
  navigate: vi.fn(),
  restoreContact: vi.fn(async () => ({ ok: true as const })),
  screen: "contactEdit",
  selectedContactMetadata: null,
  selectedContact: initialContact,
  setStatus: vi.fn(),
  t: (key) => key,
};

it("drops search hits claiming a NIP-05 the domain verified to someone else", async () => {
  const pubkeyOf = (seed: number) =>
    derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(seed)));
  const [owner, impostor, namesake] = [pubkeyOf(9), pubkeyOf(10), pubkeyOf(11)];
  const hit = (pubkey: typeof owner, name: string, nip05: string) => ({
    pubkey,
    metadata: { name, nip05 },
    updatedAt: 1,
  });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ names: { nvk: owner } })),
  );
  const hits = [
    hit(owner, "N", "nvk@primal.net"),
    hit(impostor, "fiatjaf", "NVK@primal.net"),
    hit(namesake, "nvk fan", "fan@example.com"),
  ];
  relays.searchProfiles.mockImplementation(
    async ({ options }: { options: { onHits: (h: typeof hits) => void } }) => {
      options.onHits(hits);
      return Exit.succeed(hits);
    },
  );
  const searches: Array<
    ReturnType<typeof useContactEditor>["searchNewContact"]
  > = [];
  const Search = () => {
    const { searchNewContact } = useContactEditor({
      ...params,
      screen: "contactNew",
    });
    React.useEffect(() => {
      searches.push(searchNewContact);
    }, [searchNewContact]);
    return null;
  };
  const view = await renderIntoDocument(<Search />);

  const result = await searches.at(-1)?.("nvk@primal.net");

  expect(result).toEqual({
    kind: "found",
    contacts: [
      expect.objectContaining({ npub: encodeNpub(owner), nip05Verified: true }),
      expect.objectContaining({ npub: encodeNpub(namesake) }),
    ],
  });
  vi.restoreAllMocks();
  await view.unmount();
});
