import { ProfileMetadata } from "@linky-fit/linkstr";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import type { AtomRegistry } from "effect/reactivity";
import { nip19 } from "nostr-tools";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  signedInSession,
} from "../../test/webAppRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import {
  myProfileAtom,
  myProfileMetadataAtom,
  ownedLightningAddressesAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";
import { useProfileEditor as useProfileEditorWith } from "@linky-fit/linky-core/react/profile/useProfileEditor";
import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";

const mocks = vi.hoisted(() => ({
  publishProfile: vi.fn(),
  publishStatus: vi.fn(),
  prepareProfilePicture: vi.fn(),
  setStatus: vi.fn(),
}));

vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    publishProfile: mocks.publishProfile,
    publishStatus: mocks.publishStatus,
  }),
}));
vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../../test/shellHooks")).shellHooksMock({
    setStatus: mocks.setStatus,
  }),
);

vi.mock(
  "@linky-fit/linky-core/react/profile/useProxyPaymentCurrencies",
  () => ({
    useOwnProxyPaymentCurrencies: () => [],
  }),
);

const nsec = nip19.nsecEncode(createSecretKey(3));

const navigate: ContactsNavigate = vi.fn();

/** The editor with a fake avatar cache and picture upload. */
const useProfileEditor = () =>
  useProfileEditorWith({
    avatarCache: { cache: vi.fn(), delete: vi.fn(), load: vi.fn() },
    navigate,
    preparePicture: mocks.prepareProfilePicture,
  });

describe("profile editor", () => {
  let unmount: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await unmount?.();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.publishProfile.mockResolvedValue(Exit.succeed(undefined));
    mocks.publishStatus.mockResolvedValue(Exit.succeed(undefined));
    mocks.prepareProfilePicture.mockResolvedValue(
      "https://blossom.primal.net/photo.jpg",
    );
  });

  let registry: AtomRegistry.AtomRegistry;

  const setup = async (
    lightningAddress: string,
    myProfileMetadata = new ProfileMetadata({ lud16: lightningAddress }),
  ) => {
    registry = makeTestAppRegistry({ session: signedInSession({ nsec }) });
    registry.set(myProfileMetadataAtom, myProfileMetadata);
    registry.set(myProfileAtom, {
      name: "Alice",
      picture: null,
      lnAddress: lightningAddress,
      status: null,
    });
    registry.set(ownedLightningAddressesAtom, {
      addresses: [],
      loading: false,
    });
    const editor: { current: ReturnType<typeof useProfileEditor> | null } = {
      current: null,
    };
    const Probe = () => {
      const value = useProfileEditor();
      useEffect(() => {
        editor.current = value;
      }, [value]);
      return null;
    };
    ({ unmount } = await renderIntoDocument(
      <RegistryContext.Provider value={registry}>
        <Probe />
      </RegistryContext.Provider>,
    ));
    await act(async () => editor.current?.toggleProfileEditing());
    return editor;
  };

  it("saves a typed linky.fit name only once npub.cash confirmed it is owned", async () => {
    const editor = await setup("bob@getalby.com");
    await act(async () =>
      registry.set(ownedLightningAddressesAtom, {
        addresses: [],
        loading: true,
      }),
    );
    await act(async () => editor.current?.setProfileEditLnAddress("bob"));
    expect(editor.current?.profileEditsSavable).toBe(false);
    expect(editor.current?.unregisteredOwnLightningAddress).toBeNull();
    await act(async () => editor.current?.saveProfileEdits());
    expect(mocks.publishProfile).not.toHaveBeenCalled();

    await act(async () =>
      registry.set(ownedLightningAddressesAtom, {
        addresses: ["bob@linky.fit"],
        loading: false,
      }),
    );
    expect(editor.current?.profileEditsSavable).toBe(true);
    await act(async () => editor.current?.saveProfileEdits());
    expect(mocks.publishProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        lud16: "bob@linky.fit",
        nip05: "bob@linky.fit",
      }),
    );
  });

  it("keeps fields it does not edit, including ones set in other apps", async () => {
    const editor = await setup(
      "alice@linky.fit",
      new ProfileMetadata({
        about: "Builder",
        displayName: "Alice",
        extraFields: { banner: "https://example.com/b.png", bot: false },
        lud16: "alice@linky.fit",
        name: "Alice",
        nip05: "alice@nostr.example",
      }),
    );
    await act(async () => editor.current?.setProfileEditName("New name"));
    await act(async () => editor.current?.saveProfileEdits());

    expect(mocks.publishProfile).toHaveBeenCalledWith(
      new ProfileMetadata({
        about: "Builder",
        displayName: "New name",
        extraFields: { banner: "https://example.com/b.png", bot: false },
        lud16: "alice@linky.fit",
        name: "New name",
        nip05: "alice@linky.fit",
        picture: "https://blossom.primal.net/photo.jpg",
      }),
    );
  });
});
