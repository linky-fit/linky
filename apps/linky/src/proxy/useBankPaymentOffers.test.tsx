import { installDistribution } from "@linky-fit/linky-core/platform/features";
import {
  BankOfferId,
  BankOfferReceipt,
  BankOfferSnapshotReceived,
  ClientId,
  emptyListingsDocument,
  encodeNpub,
  OwnBankOfferSnapshotConfirmed,
  Pubkey,
  RumorId,
  UnixSeconds,
  WrapDelivery,
  WrapId,
  type BankOfferDraft,
  type BankOfferInboxEvent,
  type BankOfferStatus,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";
import { Exit } from "effect";
import { IDBFactory } from "fake-indexeddb";
import { nip19 } from "nostr-tools";
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderIntoDocument } from "../../test/renderIntoDocument";
import {
  readBankPaymentOfferSpdRecord,
  rememberBankPaymentOfferSpdPayload,
  webBankPaymentOfferStorage,
} from "../platform/browserBankPaymentOfferStorage.web";
import type {
  ContactRowLike,
  LocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";

type SendBankOffer = (
  draft: BankOfferDraft,
) => Promise<Exit.Exit<BankOfferReceipt, Error>>;

const { sendBankOfferMock } = vi.hoisted(() => ({
  sendBankOfferMock: vi.fn<SendBankOffer>(),
}));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ sendBankOffer: sendBankOfferMock }),
}));

import { AtomRegistry, RegistryContext } from "@linky-fit/linkstr-react";
import { peerListingsAtom } from "@linky-fit/linky-core/state/contacts/listings";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { bankPaymentOfferMessagesAtom } from "@linky-fit/linky-core/state/messages/bankOffers";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { testPlatformPorts, signedInSession } from "../../test/webAppRegistry";
import { useBankPaymentOffers } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";

const owner = makeIdentity();
const recipient = makeIdentity();
const second = makeIdentity();
const NOW = 1_730_000_000;
const SPD = "SPD*1.0*ACC:CZ6508000000192000145399*AM:250*CC:CZK";
const contacts: ContactRowLike[] = [
  { id: "contact-1", npub: `nostr:${encodeNpub(recipient.pubkey)}` },
  { id: "contact-2", npub: encodeNpub(second.pubkey) },
];

let sequence = 0;
const rumorId = () => RumorId.make((++sequence).toString(16).padStart(64, "0"));

/** A snapshot of `offer-1` offered by `owner`; a payer status is authored by the peer. */
const snapshot = (
  status: BankOfferStatus,
  peer: Pubkey = recipient.pubkey,
  sentAt = NOW,
): BankOfferInboxEvent => {
  const fields = {
    snapshotId: rumorId(),
    offerId: BankOfferId.make("offer-1"),
    offerer: owner.pubkey,
    status,
    fiatAmount: "250.00",
    amountSat: 100,
    expiresAtSec:
      status === "offered" || status === "bank_details_sent"
        ? UnixSeconds.make(sentAt + 300)
        : null,
    spdPayload: status === "bank_details_sent" ? SPD : null,
    currency: "CZK",
    sentAt: UnixSeconds.make(sentAt),
  };
  return status === "offered" ||
    status === "bank_details_sent" ||
    status === "accepted_by_other" ||
    status === "canceled" ||
    status === "settled"
    ? new OwnBankOfferSnapshotConfirmed({ ...fields, to: peer })
    : new BankOfferSnapshotReceived({ ...fields, from: peer });
};

const persistedRow = (
  contactId: string,
  status: BankOfferStatus,
  createdAtSec = NOW,
): LocalNostrMessage => ({
  contactId,
  content: JSON.stringify({
    type: "linky.bank_payment_offer",
    amountText: "250 Kč",
    clientId: `${contactId}-${status}`,
    createdAt: createdAtSec,
    offerId: "offer-1",
    offererPublicKey: owner.pubkey,
    recipientPublicKey: recipient.pubkey,
    senderPublicKey: owner.pubkey,
    status,
  }),
  createdAtSec,
  direction: "out",
  id: `${contactId}-${status}`,
  pubkey: owner.pubkey,
  rumorId: null,
  wrapId: `wrap-${contactId}-${status}`,
});

const receipt = (draft: BankOfferDraft): BankOfferReceipt => {
  const sentAt =
    draft.sentAt ?? UnixSeconds.make(Math.floor(Date.now() / 1000));
  const clientId = draft.clientId ?? ClientId.make("sent-client");
  return new BankOfferReceipt({
    clientId,
    snapshot: new OwnBankOfferSnapshotConfirmed({
      to: draft.to,
      offerer: owner.pubkey,
      offerId: draft.offerId,
      snapshotId: rumorId(),
      sentAt,
      status: draft.status,
      amountSat: draft.amountSat,
      fiatAmount: draft.fiatAmount,
      currency: draft.currency,
      expiresAtSec: draft.expiresAtSec ?? null,
      spdPayload: draft.spdPayload ?? null,
    }),
    recipientCopy: new WrapDelivery({
      acceptedBy: [],
      rejectedBy: [],
      wrapId: WrapId.make("11".repeat(32)),
    }),
    rumorId: rumorId(),
    selfCopy: new WrapDelivery({
      acceptedBy: [],
      rejectedBy: [],
      wrapId: WrapId.make("33".repeat(32)),
    }),
    sentAt,
  });
};

const unmounts: (() => Promise<void>)[] = [];
const shared = {
  document: emptyListingsDocument,
  updatedAt: NOW,
  reachesReader: true,
};
const setup = async (mutual = true) => {
  let value: ReturnType<typeof useBankPaymentOffers> | undefined;
  const currentNsec = nip19.nsecEncode(owner.secretKey);
  const params: Parameters<typeof useBankPaymentOffers>[0] = {
    currentNsec,
    setStatus: vi.fn(),
    storage: webBankPaymentOfferStorage,
    t: (key) => key,
  };
  const registry = AtomRegistry.make({
    initialValues: [
      [contactsAtom, contacts],
      [
        peerListingsAtom,
        mutual ? { [recipient.pubkey]: shared, [second.pubkey]: shared } : {},
      ],
      [sessionAtom, signedInSession({ nsec: currentNsec })],
      [platformAtom, testPlatformPorts()],
    ],
  });
  const Harness = () => {
    const offers = useBankPaymentOffers({ ...params, active: true });
    useEffect(() => {
      value = offers;
    }, [offers]);
    return null;
  };
  const mounted = await renderIntoDocument(
    <RegistryContext.Provider value={registry}>
      <Harness />
    </RegistryContext.Provider>,
  );
  unmounts.push(mounted.unmount);
  return () => {
    if (!value) throw new Error("hook did not render");
    return {
      ...value,
      registry,
      bankPaymentOfferMessages: registry.get(bankPaymentOfferMessagesAtom),
    };
  };
};

// fake-indexeddb runs on real macrotasks, which the fake timers leave alone.
const settle = () =>
  act(async () => {
    for (let i = 0; i < 100; i++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  });

const statusOf = (row: LocalNostrMessage | undefined) =>
  decodeBankPaymentOffer(row?.content ?? "")?.status;

describe("useBankPaymentOffers", () => {
  beforeEach(() => {
    installDistribution("web");
    vi.useFakeTimers({
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
      ],
    });
    vi.setSystemTime(NOW * 1000);
    window.localStorage.clear();
    vi.stubGlobal("indexedDB", new IDBFactory());
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        query: async () => ({ held: [], pending: [] }),
        request: async (_name: string, callback: () => unknown) => callback(),
      },
    });
    sendBankOfferMock.mockImplementation(async (draft) =>
      Exit.succeed(receipt(draft)),
    );
  });

  afterEach(async () => {
    for (const unmount of unmounts.splice(0)) await unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    sendBankOfferMock.mockReset();
    window.localStorage.clear();
  });

  it("does not invite a contact who has not saved me back", async () => {
    installDistribution("appStore");
    const current = await setup(false);
    expect(
      await current().requestBankPaymentOffer({
        contacts,
        amountSat: 100,
        spdPayload: SPD,
      }),
    ).toBeNull();
    expect(current().bankPaymentOfferMessages).toEqual([]);
    expect(sendBankOfferMock).not.toHaveBeenCalled();
  });

  it("withholds bank details without mutual contact proof but can repay an outstanding transfer", async () => {
    installDistribution("testFlight");
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    const current = await setup(false);
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
    });
    await settle();
    expect(sendBankOfferMock).not.toHaveBeenCalled();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("bank_details_sent"));
      current().applyBankPaymentOfferSnapshot(snapshot("bank_paid"));
    });
    const [paid] = current().bankPaymentOfferMessages;
    if (!paid) throw new Error("missing paid offer");
    expect(current().getBankPaymentOfferForSettlement(paid)?.amountSat).toBe(
      100,
    );
  });

  it("keeps offers readable without sending, settling or expiring them on an unknown installation", async () => {
    installDistribution("unknown");
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    const current = await setup();
    expect(
      await current().requestBankPaymentOffer({
        contacts,
        amountSat: 100,
        spdPayload: SPD,
      }),
    ).toBeNull();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
    });
    await settle();
    expect(current().bankPaymentOfferMessages.map(statusOf)).toEqual([
      "accepted",
    ]);
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("bank_details_sent"));
      current().applyBankPaymentOfferSnapshot(snapshot("bank_paid"));
    });
    const [paid] = current().bankPaymentOfferMessages;
    if (!paid) throw new Error("missing paid offer");
    expect(current().getBankPaymentOfferForSettlement(paid)).toBeNull();
    expect(
      await current().respondToBankPaymentOfferWithGroupState(paid, "canceled"),
    ).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(310_000));
    expect(sendBankOfferMock).not.toHaveBeenCalled();
    expect(current().bankPaymentOfferMessages.map(statusOf)).toEqual([
      "bank_paid",
    ]);
  });

  it("does not authorize persisted chat snapshots after reload or act on them", async () => {
    const forged = persistedRow("contact-1", "bank_paid");
    const current = await setup();
    expect(current().bankPaymentOfferMessages).toEqual([]);
    expect(current().getBankPaymentOfferForSettlement(forged)).toBeNull();
    await act(async () => {
      expect(
        await current().respondToBankPaymentOfferWithGroupState(
          forged,
          "settled",
        ),
      ).toBe(false);
      expect(
        await current().respondToBankPaymentOfferWithGroupState(
          forged,
          "bank_details_sent",
        ),
      ).toBe(false);
    });
    expect(sendBankOfferMock).not.toHaveBeenCalled();
  });

  it("settles only the current authenticated thread of the signed-in offerer", async () => {
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
      current().applyBankPaymentOfferSnapshot(snapshot("bank_details_sent"));
      current().applyBankPaymentOfferSnapshot(snapshot("bank_paid"));
    });
    // The responder closes nothing here: the winner already has the details.
    const [paid] = current().bankPaymentOfferMessages;
    if (!paid) throw new Error("missing paid offer");
    expect(current().getBankPaymentOfferForSettlement(paid)).toMatchObject({
      peer: recipient.pubkey,
      status: "bank_paid",
    });
    // The row's content is never trusted; the thread is looked up by contact and offer.
    expect(
      current().getBankPaymentOfferForSettlement({
        ...paid,
        content: paid.content.replace("250", "25000"),
      })?.amountText,
    ).toBe("250.00 CZK");
    expect(
      current().getBankPaymentOfferForSettlement({
        ...paid,
        contactId: "contact-2",
      }),
    ).toBeNull();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(
        snapshot("canceled", recipient.pubkey, NOW + 1),
      );
    });
    expect(current().getBankPaymentOfferForSettlement(paid)).toBeNull();
    expect(
      current().isBankPaymentOfferCanceled(BankOfferId.make("offer-1")),
    ).toBe(true);
  });

  it("sends details once as soon as a mutual payer syncs, skipping an earlier non-mutual acceptance", async () => {
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    const current = await setup(false);
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(
        snapshot("accepted", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(
        snapshot("accepted", recipient.pubkey, NOW + 1),
      );
    });
    await settle();
    expect(sendBankOfferMock).not.toHaveBeenCalled();
    await act(async () => {
      current().registry.set(peerListingsAtom, { [recipient.pubkey]: shared });
    });
    await settle();
    const statuses = sendBankOfferMock.mock.calls.map(([draft]) => [
      draft.status,
      draft.to,
    ]);
    expect(statuses).toEqual([
      ["bank_details_sent", recipient.pubkey],
      ["accepted_by_other", second.pubkey],
    ]);
    expect(sendBankOfferMock.mock.calls[0]?.[0].spdPayload).toBe(SPD);
    expect(
      (
        await readBankPaymentOfferSpdRecord({
          offerId: BankOfferId.make("offer-1"),
          ownerPubkey: owner.pubkey,
        })
      )?.pin,
    ).toEqual({ delivered: true, peer: recipient.pubkey });
    expect(current().bankPaymentOfferMessages.map(statusOf)).toEqual([
      "bank_details_sent",
      "accepted_by_other",
    ]);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(sendBankOfferMock).toHaveBeenCalledTimes(2);
  });

  it("retries only the missing final message after recovering a settled offer", async () => {
    await webBankPaymentOfferStorage.resolution(
      owner.pubkey,
      BankOfferId.make("offer-1"),
      () => ({ payer: recipient.pubkey, status: "settled" }),
    );
    sendBankOfferMock.mockImplementationOnce(async () =>
      Exit.fail(new Error("offline")),
    );
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("settled"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
    });
    await settle();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await settle();
    expect(
      sendBankOfferMock.mock.calls.map(([draft]) => [draft.status, draft.to]),
    ).toEqual([
      ["settled", second.pubkey],
      ["settled", second.pubkey],
    ]);
  });

  it("pins the first attempted recipient across a failed publish and a reordered acceptance", async () => {
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    sendBankOfferMock.mockImplementation(async (draft) =>
      draft.status === "bank_details_sent"
        ? Exit.fail(new Error("acknowledgment lost"))
        : Exit.succeed(receipt(draft)),
    );
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(
        snapshot("accepted", recipient.pubkey, NOW + 2),
      );
    });
    await settle();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(
        snapshot("accepted", second.pubkey, NOW + 1),
      );
    });
    await settle();
    const attempts = () =>
      sendBankOfferMock.mock.calls
        .filter(([draft]) => draft.status === "bank_details_sent")
        .map(([draft]) => draft.to);
    expect(attempts().length).toBeGreaterThan(0);
    expect(new Set(attempts())).toEqual(new Set([recipient.pubkey]));
    // Reload rebuilds the state from snapshots, but must retain the recipient choice.
    await unmounts.shift()?.();
    const reloaded = await setup();
    await act(async () => {
      reloaded().applyBankPaymentOfferSnapshot(snapshot("offered"));
      reloaded().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
      reloaded().applyBankPaymentOfferSnapshot(
        snapshot("accepted", second.pubkey, NOW + 1),
      );
      reloaded().applyBankPaymentOfferSnapshot(
        snapshot("accepted", recipient.pubkey, NOW + 2),
      );
    });
    sendBankOfferMock.mockImplementation(async (draft) =>
      Exit.succeed(receipt(draft)),
    );
    await settle();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await settle();
    expect(new Set(attempts())).toEqual(new Set([recipient.pubkey]));
    expect(reloaded().bankPaymentOfferMessages.map(statusOf)).toEqual([
      "bank_details_sent",
      "accepted_by_other",
    ]);
  });

  it("does not retry legacy successful-send markers without detailsSent", async () => {
    localStorage.setItem(
      "linky.bank_payment_offer_spd.v1.offer-1",
      JSON.stringify({
        createdAtSec: NOW,
        ownerPubkey: owner.pubkey,
        sentCandidateKeys: [`offer-1:${recipient.pubkey}`],
        spdPayload: SPD,
      }),
    );
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
    });
    await settle();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await settle();
    expect(sendBankOfferMock).not.toHaveBeenCalled();
  });
});
