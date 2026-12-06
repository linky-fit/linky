import { useAtomValue } from "@linky-fit/linkstr-react";
import { useScannedTextHandler } from "@linky-fit/linky-core/react/wallet/useScannedTextHandler";
import { encodeNpub, encodeNsec } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import type { SyncedNostrIdentity } from "@linky-fit/linky-core/lib/syncedNostrIdentity";
import type { ContactRowLike } from "@linky-fit/linky-core/types/appTypes";
import {
  ContactId,
  createId,
  type ContactsRepository,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { provideScanCommands } from "../../test/scanCommands";

const openScanned = vi.hoisted(() => vi.fn());
vi.mock("../wallet/walletNavigation", () => ({
  useWalletNavigation: () => ({ openScanned }),
}));
const wallet = vi.hoisted(() => ({ ready: true }));
vi.mock("../wallet/useLinkshuCommands", () => ({
  useLinkshuCommands: () => (wallet.ready ? {} : null),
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
/** The contact rows the account's store holds, which the read model shows a read later; a read waits for `gate`. */
const store = vi.hoisted(
  (): {
    rows: ReadonlyArray<{ id: string; npub: string | null }>;
    gate: Promise<void>;
  } => ({ rows: [], gate: Promise.resolve() }),
);
vi.mock("@linky-fit/linky-core/react/useLinksync", async () => {
  const { useAtomValue: useValue } = await import("@linky-fit/linkstr-react");
  const { Effect: E } = await import("effect");
  return {
    useAccountHydrated: () => useValue(readModel.hydrated),
    useAwaitingFirstHydration: () => useValue(readModel.awaitingFirstHydration),
    useContactsRepository: () => ({
      all: E.promise(() => store.gate.then(() => store.rows)),
    }),
  };
});
vi.mock("@linky-fit/linky-core/react/useSyncedNostrIdentity", async () => {
  const { useAtomValue: useValue } = await import("@linky-fit/linkstr-react");
  return {
    useSyncedNostrIdentityToAdopt: () => useValue(readModel.identityToAdopt),
  };
});
const saveNpubContact = vi.hoisted(() =>
  vi.fn<
    (
      npub: string,
      onWriteFailed?: () => void,
    ) => {
      contact: { id: string; npub: string };
      created: boolean;
      npub: string;
    }
  >((npub) => ({
    contact: { id: npub, npub },
    created: true,
    restored: false,
    npub,
  })),
);
/** Link turn deadlines, which pass only when a test passes them. */
const deadlines = vi.hoisted((): { waiting: Array<() => void> } => ({
  waiting: [],
}));
vi.mock("@linky-fit/linky-core/utils/time", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@linky-fit/linky-core/utils/time")>();
  return {
    ...actual,
    sleep: (ms: number) =>
      ms === 30_000
        ? new Promise<void>((resolve) => deadlines.waiting.push(resolve))
        : actual.sleep(ms),
  };
});
vi.mock("@linky-fit/linky-core/react/contacts/useSaveNpubContact", () => ({
  useSaveNpubContact: () => saveNpubContact,
}));
vi.mock("@linky-fit/linky-core/state/contacts/readModel", () => ({
  contactsAtom: readModel.contacts,
  contactsLoadedAtom: readModel.loaded,
}));

import { router } from "expo-router";
import { forgetInboundLinks } from "./forgetInboundLinks";
import { listenForFragmentLinksInTest } from "../../test/fragmentListener";
import { InboundLinks } from "./InboundLinks";
import { inboundLinks, LINK_TURN_DEADLINE_MS } from "./pendingLinks";

const passDeadlines = () =>
  act(async () => deadlines.waiting.splice(0).forEach((pass) => pass()));

const TOKEN_TEXT = "cashu:cashuBexample";
const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const LOGIN_LINK =
  "https://linky.fit/#linkauth?o=https%3A%2F%2Fdemo.example&n=nonce";
const custom = makeIdentity();
/** The custom identity another device of a restored account made active. */
const CUSTOM_IDENTITY: SyncedNostrIdentity = {
  nsec: encodeNsec(custom.secretKey),
  npub: encodeNpub(custom.pubkey),
  source: "custom",
  switchedAtSec: 1,
};
const OTHER_NPUB =
  "npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6";
const CONTACT_ID = ContactId.orThrow(createId<"Contact">());
const PAY_ALICE = {
  route: "lnAddressPay",
  lnAddress: "alice@linky.fit",
} as const;

const insert = vi.fn<ContactsRepository["insert"]>(() => Effect.void);

/** The wallet owner's scanned-text handler over the contacts read model, handed to the scanner commands as WalletSync hands it. */
function ScannedTextHandler({
  provide,
}: {
  readonly provide: (handle: (text: string) => Promise<void>) => void;
}) {
  const handle = useScannedTextHandler({
    canPayCashuRequest: () => false,
    closeScan: () => {},
    contacts: useAtomValue(readModel.contacts),
    contactsRepository: { insert },
    currentNpub: null,
    extractCashuTokenFromText: () => null,
    lightningInvoiceAutoPayLimit: 0,
    lnurlProxyOrigin: null,
    navigate: openScanned,
    onchainSendEnabled: false,
    onContactIdentifierScanned: null,
    openSavedContact: () => {},
    payCashuPaymentRequest: async () => {},
    payLightningInvoiceWithCashu: async () => "notSent" as const,
    requestLightningInvoiceConfirmation: () => {},
    requestLinkauthLogin: async () => {},
    requestLnurlAuthConfirmation: () => {},
    requestLnurlWithdrawConfirmation: () => {},
    requestSiteLoginConfirmation: async () => {},
    saveCashuFromText: async () => {},
    scanAcceptsBankPayment: false,
    scanEntryPoint: null,
    setStatus: () => {},
    t: (key) => key,
  });
  useEffect(() => provide(handle), [handle, provide]);
  return null;
}

/** The shell with a `nostr:` link waiting for it, whose contacts read model has answered `loaded`. */
const openNpubLink = async ({
  loaded,
  contacts,
  hydrated = true,
}: {
  readonly loaded: boolean;
  readonly contacts: ReadonlyArray<ContactRowLike>;
  readonly hydrated?: boolean;
}) => {
  inboundLinks.offer({
    link: { _tag: "Text", text: `nostr:${NPUB}` },
    source: "url",
  });
  const registry = makeTestAppRegistry();
  registry.set(readModel.loaded, loaded);
  registry.set(readModel.contacts, contacts);
  registry.set(readModel.hydrated, hydrated);
  const scan = provideScanCommands(registry);
  let handle: (text: string) => Promise<void> = async () => {};
  scan.handleScannedText.mockImplementation((text) => handle(text));
  await render(
    <>
      <ScannedTextHandler
        provide={(next) => {
          handle = next;
        }}
      />
      <InboundLinks />
    </>,
    registry,
  );
  return registry;
};

afterEach(() => {
  deadlines.waiting = [];
  wallet.ready = true;
  store.rows = [];
  store.gate = Promise.resolve();
  saveNpubContact.mockClear();
  vi.mocked(router.push).mockClear();
  vi.mocked(router.navigate).mockClear();
  inboundLinks.reset();
  openScanned.mockClear();
  insert.mockReset();
  insert.mockImplementation(() => Effect.void);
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

  it("waits for the wallet runtime before opening a link", async () => {
    wallet.ready = false;
    inboundLinks.offer({
      link: { _tag: "Text", text: TOKEN_TEXT },
      source: "fragment",
    });
    const registry = makeTestAppRegistry();
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);

    expect(scan.handleScannedText).not.toHaveBeenCalled();
    expect(inboundLinks.take(() => true)?.link).toEqual({
      _tag: "Text",
      text: TOKEN_TEXT,
    });
  });

  it("waits for the account's data before opening a link", async () => {
    const link = { _tag: "Text", text: `nostr:${NPUB}` } as const;
    inboundLinks.offer({ link, source: "url" });
    const registry = makeTestAppRegistry();
    registry.set(readModel.hydrated, false);
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);

    expect(scan.handleScannedText).not.toHaveBeenCalled();
    expect(openScanned).not.toHaveBeenCalled();
    expect(inboundLinks.take(() => true)?.link).toEqual(link);
  });

  it("opens a site login at once on a device that did not restore the account, while its data has not arrived", async () => {
    inboundLinks.offer({
      link: { _tag: "Text", text: LOGIN_LINK },
      source: "fragment",
    });
    const registry = makeTestAppRegistry();
    registry.set(readModel.hydrated, false);
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);

    expect(scan.handleScannedText.mock.calls).toEqual([[LOGIN_LINK]]);
  });

  it("opens a site login on a restored account only once its data arrived and no other identity waits to be adopted", async () => {
    const link = { _tag: "Text", text: LOGIN_LINK } as const;
    inboundLinks.offer({ link, source: "fragment" });
    const registry = makeTestAppRegistry();
    registry.set(readModel.hydrated, false);
    registry.set(readModel.awaitingFirstHydration, true);
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);
    expect(scan.handleScannedText).not.toHaveBeenCalled();

    await act(async () => {
      registry.set(readModel.identityToAdopt, CUSTOM_IDENTITY);
      registry.set(readModel.awaitingFirstHydration, false);
      registry.set(readModel.hydrated, true);
    });
    expect(scan.handleScannedText).not.toHaveBeenCalled();

    await act(async () => registry.set(readModel.identityToAdopt, null));
    expect(scan.handleScannedText.mock.calls).toEqual([[LOGIN_LINK]]);
  });

  it("opens a payment screen with a link's details while running", async () => {
    const registry = makeTestAppRegistry();
    const scan = provideScanCommands(registry);
    await render(<InboundLinks />, registry);
    const destination = {
      route: "lnAddressPay",
      lnAddress: "alice@linky.fit",
    } as const;
    await act(async () =>
      inboundLinks.offer({
        link: { _tag: "Destination", destination },
        source: "fragment",
      }),
    );

    expect(openScanned).toHaveBeenCalledExactlyOnceWith(destination);
    expect(scan.handleScannedText).not.toHaveBeenCalled();
  });

  describe("a nostr: link once the account hydrated", () => {
    it("waits for the contacts read model and then opens the contact the account already holds", async () => {
      const registry = await openNpubLink({ loaded: false, contacts: [] });

      expect(insert).not.toHaveBeenCalled();
      expect(openScanned).not.toHaveBeenCalled();

      await act(async () => {
        registry.set(readModel.contacts, [{ id: CONTACT_ID, npub: NPUB }]);
        registry.set(readModel.loaded, true);
      });

      expect(insert).not.toHaveBeenCalled();
      expect(openScanned).toHaveBeenCalledExactlyOnceWith({
        route: "contact",
        id: CONTACT_ID,
      });
    });

    it("opens the stored contact that hydration brought before the read model shows it", async () => {
      const registry = await openNpubLink({
        loaded: true,
        contacts: [],
        hydrated: false,
      });

      await act(async () => {
        store.rows = [{ id: CONTACT_ID, npub: NPUB }];
        registry.set(readModel.hydrated, true);
      });

      expect(insert).not.toHaveBeenCalled();
      expect(openScanned).toHaveBeenCalledExactlyOnceWith({
        route: "contact",
        id: CONTACT_ID,
      });
    });

    it("saves the npub once when the loaded contacts do not hold it", async () => {
      await openNpubLink({
        loaded: true,
        contacts: [{ id: CONTACT_ID, npub: "npub1someoneelse" }],
      });

      expect(insert).toHaveBeenCalledOnce();
      expect(insert.mock.calls[0]?.[0]).toMatchObject({ npub: NPUB });
      expect(openScanned).not.toHaveBeenCalled();
    });
  });
  describe("a tapped notification", () => {
    const me = makeIdentity();
    const sender = makeIdentity();
    const openNotification = async (
      detail: Record<string, string>,
      route = "#contacts",
    ) => {
      inboundLinks.offer({
        link: {
          _tag: "NotificationOpen",
          detail: { route, outerEventId: "not-a-wrap-id", ...detail },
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
    };

    it("opens the conversation of a sender who is a contact", async () => {
      await openNotification({
        recipientPubkey: me.pubkey,
        senderPubkey: sender.pubkey,
      });
      await vi.waitFor(() => expect(router.push).toHaveBeenCalledOnce());
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it.each([
      ["another identity's notification", { recipientPubkey: sender.pubkey }],
      ["a notification naming no contact", { recipientPubkey: me.pubkey }],
    ])("leaves %s on its tab", async (_, detail) => {
      await openNotification(detail, "#wallet");
      await vi.waitFor(() =>
        expect(router.navigate).toHaveBeenCalledExactlyOnceWith("/wallet"),
      );
      expect(router.push).not.toHaveBeenCalled();
    });
  });

  describe("a shared profile link", () => {
    const offerProfileLink = () =>
      inboundLinks.offer({
        link: { _tag: "SharedProfile", npub: NPUB },
        source: "fragment",
      });
    const navigated = () => [
      ...vi.mocked(router.push).mock.calls,
      ...vi.mocked(router.navigate).mock.calls,
    ];

    it("saves the peer and opens the conversation once the account hydrated", async () => {
      offerProfileLink();
      const registry = makeTestAppRegistry();
      await render(<InboundLinks />, registry);
      await act(async () =>
        registry.set(readModel.contacts, [{ id: NPUB, npub: NPUB }]),
      );

      expect(saveNpubContact).toHaveBeenCalledExactlyOnceWith(
        NPUB,
        expect.any(Function),
      );
      expect(router.push).toHaveBeenCalledOnce();
    });

    it("takes a link opened in the running page out of the address bar, saves the peer and opens the conversation", async () => {
      listenForFragmentLinksInTest();
      const registry = makeTestAppRegistry();
      await render(<InboundLinks />, registry);
      await act(async () => {
        window.history.replaceState(
          null,
          "",
          `/contacts#add/${NPUB.toUpperCase()}`,
        );
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      });
      await act(async () =>
        registry.set(readModel.contacts, [{ id: NPUB, npub: NPUB }]),
      );

      expect(window.location.hash).toBe("");
      expect(window.location.pathname).toBe("/contacts");
      expect(saveNpubContact).toHaveBeenCalledExactlyOnceWith(
        NPUB,
        expect.any(Function),
      );
      expect(router.push).toHaveBeenCalledOnce();
    });

    it("stays in the queue before hydration, so a close forgets it", async () => {
      offerProfileLink();
      const registry = makeTestAppRegistry();
      registry.set(readModel.hydrated, false);
      await render(<InboundLinks />, registry);

      forgetInboundLinks();
      await act(async () => registry.set(readModel.hydrated, true));

      expect(saveNpubContact).not.toHaveBeenCalled();
      expect(navigated()).toEqual([]);
    });

    it("saves and opens nothing when intake closed while the stored contacts were read", async () => {
      let answer = () => {};
      store.gate = new Promise((resolve) => (answer = resolve));
      offerProfileLink();
      const registry = makeTestAppRegistry();
      await render(<InboundLinks />, registry);
      expect(inboundLinks.take(() => true)).toBeNull();

      forgetInboundLinks();
      await act(async () => answer());
      await act(async () =>
        registry.set(readModel.contacts, [{ id: NPUB, npub: NPUB }]),
      );

      expect(saveNpubContact).not.toHaveBeenCalled();
      expect(navigated()).toEqual([]);
    });
  });

  describe("links arriving while one is handled", () => {
    const npubLink = { _tag: "Text", text: `nostr:${NPUB}` } as const;
    const offerProfileLink = (npub: string) =>
      inboundLinks.offer({
        link: { _tag: "SharedProfile", npub },
        source: "fragment",
      });

    /** Contact inserts the store shows only once the test lets them through. */
    const holdInserts = () => {
      let letThrough = () => {};
      const through = new Promise<void>((resolve) => (letThrough = resolve));
      insert.mockImplementation((row) =>
        Effect.promise(async () => {
          await through;
          store.rows = [...store.rows, { id: row.id, npub: row.npub ?? null }];
        }),
      );
      return letThrough;
    };

    it("saves one contact for the same nostr: link opened twice before the first insert is visible, and opens it the second time", async () => {
      const letThrough = holdInserts();
      await openNpubLink({ loaded: true, contacts: [] });
      await vi.waitFor(() => expect(insert).toHaveBeenCalledOnce());
      await act(async () =>
        inboundLinks.offer({ link: npubLink, source: "url" }),
      );

      await act(async () => letThrough());
      await vi.waitFor(() => expect(openScanned).toHaveBeenCalledOnce());

      expect(insert).toHaveBeenCalledOnce();
      expect(openScanned).toHaveBeenCalledWith({
        route: "contact",
        id: insert.mock.calls[0]?.[0].id,
      });
    });

    it("handles two different links both, the second once the first saved its contact", async () => {
      const letThrough = holdInserts();
      await openNpubLink({ loaded: true, contacts: [] });
      await vi.waitFor(() => expect(insert).toHaveBeenCalledOnce());
      const destination = {
        route: "lnAddressPay",
        lnAddress: "alice@linky.fit",
      } as const;
      await act(async () =>
        inboundLinks.offer({
          link: { _tag: "Destination", destination },
          source: "fragment",
        }),
      );
      expect(openScanned).not.toHaveBeenCalled();

      await act(async () => letThrough());

      await vi.waitFor(() =>
        expect(openScanned).toHaveBeenCalledExactlyOnceWith(destination),
      );
      expect(store.rows).toMatchObject([{ npub: NPUB }]);
    });

    it("handles the next link after a handling that threw", async () => {
      let fail: (error: Error) => void = () => {};
      const registry = makeTestAppRegistry();
      const scan = provideScanCommands(registry);
      scan.handleScannedText.mockImplementationOnce(
        () => new Promise<void>((_, reject) => (fail = reject)),
      );
      await render(<InboundLinks />, registry);
      await act(async () =>
        inboundLinks.offer({
          link: { _tag: "Text", text: TOKEN_TEXT },
          source: "url",
        }),
      );
      await act(async () =>
        inboundLinks.offer({
          link: { _tag: "Text", text: "cashu:cashuBnext" },
          source: "url",
        }),
      );
      expect(scan.handleScannedText.mock.calls).toEqual([[TOKEN_TEXT]]);

      await act(async () => fail(new Error("mint down")));

      await vi.waitFor(() =>
        expect(scan.handleScannedText.mock.calls).toEqual([
          [TOKEN_TEXT],
          ["cashu:cashuBnext"],
        ]),
      );
    });

    it("parks its deadline on the queue's own", () => {
      expect(LINK_TURN_DEADLINE_MS).toBe(30_000);
    });

    it("saves one contact for a nostr: link opened again after the first one's turn ran out with its insert pending", async () => {
      const letThrough = holdInserts();
      await openNpubLink({ loaded: true, contacts: [] });
      await vi.waitFor(() => expect(insert).toHaveBeenCalledOnce());
      await passDeadlines();
      await act(async () =>
        inboundLinks.offer({ link: npubLink, source: "url" }),
      );
      expect(insert).toHaveBeenCalledOnce();

      await act(async () => letThrough());

      await vi.waitFor(() =>
        expect(openScanned).toHaveBeenCalledExactlyOnceWith({
          route: "contact",
          id: insert.mock.calls[0]?.[0].id,
        }),
      );
      expect(insert).toHaveBeenCalledOnce();
    });

    it("lets a nostr: link of a peer whose shared profile save ran out of turn wait for that save", async () => {
      offerProfileLink(NPUB);
      const registry = makeTestAppRegistry();
      const scan = provideScanCommands(registry);
      await render(<InboundLinks />, registry);
      await vi.waitFor(() => expect(saveNpubContact).toHaveBeenCalledOnce());
      await passDeadlines();
      await act(async () =>
        inboundLinks.offer({ link: npubLink, source: "url" }),
      );
      expect(scan.handleScannedText).not.toHaveBeenCalled();
      expect(openScanned).not.toHaveBeenCalled();

      await act(async () => {
        store.rows = [{ id: NPUB, npub: NPUB }];
        registry.set(readModel.contacts, [{ id: NPUB, npub: NPUB }]);
      });

      await vi.waitFor(() =>
        expect(openScanned).toHaveBeenCalledExactlyOnceWith({
          route: "contact",
          id: NPUB,
        }),
      );
      expect(scan.handleScannedText).not.toHaveBeenCalled();
    });

    it("hands the turn on when a shared profile's contact insert fails", async () => {
      saveNpubContact.mockImplementationOnce((npub, onWriteFailed) => {
        queueMicrotask(() => onWriteFailed?.());
        return {
          contact: { id: npub, npub },
          created: true,
          restored: false,
          npub,
        };
      });
      offerProfileLink(NPUB);
      const registry = makeTestAppRegistry();
      provideScanCommands(registry);
      await render(<InboundLinks />, registry);
      await vi.waitFor(() => expect(saveNpubContact).toHaveBeenCalledOnce());
      await act(async () =>
        inboundLinks.offer({
          link: { _tag: "Destination", destination: PAY_ALICE },
          source: "fragment",
        }),
      );

      await vi.waitFor(() =>
        expect(openScanned).toHaveBeenCalledExactlyOnceWith(PAY_ALICE),
      );
      expect(deadlines.waiting.length).toBeGreaterThan(0);
      expect(router.push).not.toHaveBeenCalled();
    });

    it("lets a shared profile link that ran out of turn end only its own handling, not the next one's", async () => {
      offerProfileLink(NPUB);
      const registry = makeTestAppRegistry();
      provideScanCommands(registry);
      await render(<InboundLinks />, registry);
      await vi.waitFor(() => expect(saveNpubContact).toHaveBeenCalledOnce());
      await passDeadlines();
      let answer = () => {};
      store.gate = new Promise((resolve) => (answer = resolve));
      await act(async () => offerProfileLink(OTHER_NPUB));
      await act(async () =>
        inboundLinks.offer({
          link: { _tag: "Destination", destination: PAY_ALICE },
          source: "fragment",
        }),
      );

      await act(async () =>
        registry.set(readModel.contacts, [{ id: NPUB, npub: NPUB }]),
      );
      await act(async () => answer());
      expect(saveNpubContact).toHaveBeenLastCalledWith(
        OTHER_NPUB,
        expect.any(Function),
      );
      expect(openScanned).not.toHaveBeenCalled();

      await act(async () =>
        registry.set(readModel.contacts, [
          { id: NPUB, npub: NPUB },
          { id: OTHER_NPUB, npub: OTHER_NPUB },
        ]),
      );
      await vi.waitFor(() =>
        expect(openScanned).toHaveBeenCalledExactlyOnceWith(PAY_ALICE),
      );
    });

    it("opens the contact a shared profile link saved for a nostr: link of the same peer that came while it was handled", async () => {
      inboundLinks.offer({
        link: { _tag: "SharedProfile", npub: NPUB },
        source: "fragment",
      });
      const registry = makeTestAppRegistry();
      const scan = provideScanCommands(registry);
      await render(<InboundLinks />, registry);
      await vi.waitFor(() => expect(saveNpubContact).toHaveBeenCalledOnce());
      await act(async () =>
        inboundLinks.offer({ link: npubLink, source: "url" }),
      );
      expect(scan.handleScannedText).not.toHaveBeenCalled();
      expect(openScanned).not.toHaveBeenCalled();

      await act(async () => {
        store.rows = [{ id: NPUB, npub: NPUB }];
        registry.set(readModel.contacts, [{ id: NPUB, npub: NPUB }]);
      });

      await vi.waitFor(() =>
        expect(openScanned).toHaveBeenCalledExactlyOnceWith({
          route: "contact",
          id: NPUB,
        }),
      );
      expect(router.push).toHaveBeenCalledOnce();
      expect(scan.handleScannedText).not.toHaveBeenCalled();
    });
  });

  it("handles no linked npub when intake closed while the stored contacts were read", async () => {
    let answer = () => {};
    store.gate = new Promise((resolve) => (answer = resolve));
    store.rows = [{ id: CONTACT_ID, npub: NPUB }];
    await openNpubLink({ loaded: true, contacts: [] });

    forgetInboundLinks();
    await act(async () => answer());

    expect(insert).not.toHaveBeenCalled();
    expect(openScanned).not.toHaveBeenCalled();
  });
});
