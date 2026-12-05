import {
  BankOfferId,
  BankOfferReceipt,
  BankOfferSnapshotReceived,
  ClientId,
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
import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLinkyBankPaymentOfferEvent } from "@linky-fit/linky-core/testing/bankPaymentOfferEvent";
import { renderIntoDocument } from "../../testUtils/renderIntoDocument";
import {
  readBankPaymentOfferSpdRecord,
  readBankPaymentOfferStaggerRecords,
  rememberBankPaymentOfferSpdPayload,
  reserveBankPaymentOfferBankDetails,
  rememberBankPaymentOfferStaggerQueue,
  webBankPaymentOfferStorage,
} from "@linky-fit/linky/platform/browserBankPaymentOfferStorage.web";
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
import { mergeBankPaymentOffersIntoChatMessages } from "@linky-fit/linky-core/lib/bankPaymentOfferRows";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  bankOfferDefaultsAtom,
  bankPaymentOfferMessagesAtom,
} from "@linky-fit/linky-core/state/messages/bankOffers";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { testPlatformPorts } from "../../testUtils/appRegistry";
import { signedInSession } from "@linky-fit/linky-core/testing/appRegistry";
import {
  useActiveBankPaymentOfferContacts,
  useBankPaymentOffers,
} from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";

const owner = makeIdentity();
const recipient = makeIdentity();
const second = makeIdentity();
const NOW = 1_730_000_000;
const SPD = "SPD*1.0*ACC:CZ6508000000192000145399*AM:250*CC:CZK";
const contacts: ContactRowLike[] = [
  { id: "contact-1", npub: encodeNpub(recipient.pubkey) },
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
    amountText: "250 Kč",
    text: null,
    amountSat: 100,
    initiatedAtSec: UnixSeconds.make(NOW),
    bankPaidAtSec: null,
    expiresAtSec: null,
    extensionSec: null,
    spdPayload: null,
    currency: null,
    statusUpdatedAtSec: UnixSeconds.make(sentAt),
    clientId: null,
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
  content: createLinkyBankPaymentOfferEvent({
    amountText: "250 Kč",
    clientId: `${contactId}-${status}`,
    createdAt: createdAtSec,
    offerId: "offer-1",
    offererPublicKey: owner.pubkey,
    recipientPublicKey: recipient.pubkey,
    senderPublicKey: owner.pubkey,
    status,
  }).content,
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
    content: createLinkyBankPaymentOfferEvent({
      amountText: draft.amountText,
      amountSat: draft.amountSat ?? null,
      clientId,
      createdAt: sentAt,
      currency: draft.currency ?? null,
      expiresAtSec: draft.expiresAtSec ?? null,
      initiatedAtSec: draft.initiatedAtSec ?? null,
      offerId: draft.offerId,
      offererPublicKey: draft.offerer,
      recipientPublicKey: draft.to,
      senderPublicKey: owner.pubkey,
      spdPayload: draft.spdPayload ?? null,
      status: draft.status,
    }).content,
    offerId: draft.offerId,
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
    status: draft.status,
  });
};

const unmounts: (() => Promise<void>)[] = [];
let setWatchersActive: (active: boolean) => void = () => {};
const setup = async ({
  contacts: savedContacts = contacts,
  active: initiallyActive = true,
}: { contacts?: readonly ContactRowLike[]; active?: boolean } = {}) => {
  let value:
    | (ReturnType<typeof useBankPaymentOffers> & {
        activeBankPaymentOfferContacts: ReturnType<
          typeof useActiveBankPaymentOfferContacts
        >;
      })
    | undefined;
  const currentNsec = nip19.nsecEncode(owner.secretKey);
  const params: Parameters<typeof useBankPaymentOffers>[0] = {
    currentNsec,
    setStatus: vi.fn(),
    storage: webBankPaymentOfferStorage,
    t: (key) => key,
  };
  const registry = AtomRegistry.make({
    initialValues: [
      [contactsAtom, savedContacts],
      [sessionAtom, signedInSession({ nsec: currentNsec })],
      [platformAtom, testPlatformPorts()],
    ],
  });
  const Harness = () => {
    const [active, setActive] = useState(initiallyActive);
    useEffect(() => {
      setWatchersActive = setActive;
    }, []);
    const offers = useBankPaymentOffers({ ...params, active });
    const activeBankPaymentOfferContacts = useActiveBankPaymentOfferContacts();
    useEffect(() => {
      value = { ...offers, activeBankPaymentOfferContacts };
    }, [activeBankPaymentOfferContacts, offers]);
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
    const defaults = registry.get(bankOfferDefaultsAtom);
    return {
      ...value,
      bankPaymentOfferMessages: registry.get(bankPaymentOfferMessagesAtom),
      bankPaymentOfferRecipientCount: defaults.recipientCount,
      bankPaymentOfferStaggerDelaySec: defaults.staggerDelaySec,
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
    ).toBe("250 Kč");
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

  it("keeps one row per recipient with the latest status and dedupes persisted chat rows", async () => {
    const persisted = persistedRow("contact-1", "offered");
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(
        snapshot("accepted", recipient.pubkey, NOW + 5),
      );
      // The responder sends bank details to the acceptance; a stale replay changes nothing.
      current().applyBankPaymentOfferSnapshot(
        snapshot("accepted", recipient.pubkey, NOW + 5),
      );
    });
    const rows = current().bankPaymentOfferMessages;
    expect(rows.map((row) => row.contactId)).toEqual([
      "contact-1",
      "contact-2",
    ]);
    expect(rows[0]).toMatchObject({
      createdAtSec: NOW,
      direction: "out",
      id: "bank-payment-offer:contact-1:offer-1",
    });
    expect(
      mergeBankPaymentOffersIntoChatMessages(
        [persisted],
        rows.filter((row) => row.contactId === "contact-1"),
      ),
    ).toEqual([persisted]);
  });

  it("moves an unknown peer's offer to the contact once it is saved", async () => {
    const current = await setup({ contacts: [] });
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
    });
    expect(current().bankPaymentOfferMessages[0]?.contactId).toBe(
      `unknown:${recipient.pubkey}`,
    );
    const saved = await setup();
    await act(async () => {
      saved().applyBankPaymentOfferSnapshot(snapshot("offered"));
    });
    expect(saved().bankPaymentOfferMessages[0]?.contactId).toBe("contact-1");
    expect([...saved().activeBankPaymentOfferContacts(NOW).contactIds]).toEqual(
      ["contact-1"],
    );
  });

  it("sends the first recipient and persists the remaining staggered recipients", async () => {
    const current = await setup();
    await act(async () => {
      const requested = await current().requestBankPaymentOffer({
        amountSat: 100,
        amountText: "250 Kč",
        contacts,
        currency: "CZK",
        spdPayload: SPD,
        staggerDelaySec: 10,
      });
      expect(requested?.chatId).toBe("contact-1");
    });
    expect(sendBankOfferMock).toHaveBeenCalledTimes(1);
    expect(sendBankOfferMock.mock.calls[0]?.[0].currency).toBe("CZK");
    const [queued] = readBankPaymentOfferStaggerRecords(owner.pubkey);
    expect(queued).toMatchObject({
      currency: "CZK",
      expiresAtSec: NOW + 300,
      pending: [{ dueAtSec: NOW + 10, peer: second.pubkey }],
    });
    expect(current().bankPaymentOfferRecipientCount).toBe(2);
    expect(current().bankPaymentOfferStaggerDelaySec).toBe(10);
    expect(current().bankPaymentOfferMessages).toHaveLength(1);
  });

  it("dispatches a restored stagger queue at its due time with the original expiry", async () => {
    rememberBankPaymentOfferStaggerQueue({
      amountSat: 100,
      amountText: "250 Kč",
      createdAtSec: NOW,
      expiresAtSec: NOW + 300,
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      pending: [{ dueAtSec: NOW + 10, peer: recipient.pubkey }],
    });
    const current = await setup();
    expect(sendBankOfferMock).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(sendBankOfferMock).toHaveBeenCalledTimes(1);
    expect(sendBankOfferMock.mock.calls[0]?.[0]).toMatchObject({
      expiresAtSec: NOW + 300,
      status: "offered",
      to: recipient.pubkey,
    });
    expect(readBankPaymentOfferStaggerRecords(owner.pubkey)).toEqual([]);
    expect(current().bankPaymentOfferMessages).toHaveLength(1);
  });

  it("sends bank details once after an acceptance and tells the other recipient", async () => {
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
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

  it("sends bank details to a payer whose clock runs ahead and shows them sent", async () => {
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("accepted", recipient.pubkey, NOW + 5),
      );
    });
    await settle();
    expect(sendBankOfferMock.mock.calls[0]?.[0]).toMatchObject({
      sentAt: NOW + 5,
      status: "bank_details_sent",
    });
    expect(statusOf(current().bankPaymentOfferMessages[0])).toBe(
      "bank_details_sent",
    );
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(sendBankOfferMock).toHaveBeenCalledTimes(1);
  });

  it("opens the live offer of a bank QR instead of offering it again", async () => {
    const current = await setup();
    const request = (spdPayload = SPD) =>
      current().requestBankPaymentOffer({
        amountSat: 100,
        amountText: "250 Kč",
        contacts,
        spdPayload,
      });
    let first: Awaited<ReturnType<typeof request>> = null;
    await act(async () => {
      // Two taps in one task: the second joins the first request.
      const taps = await Promise.all([request(), request()]);
      first = taps[0];
      expect(taps[1]).toEqual(first);
    });
    expect(first).toMatchObject({ chatId: "contact-1" });
    expect(sendBankOfferMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      expect(await request()).toEqual(first);
    });
    expect(sendBankOfferMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      expect(await request(`${SPD}*X-VS:42`)).not.toEqual(first);
    });
    expect(sendBankOfferMock).toHaveBeenCalledTimes(4);

    // Both offers expire and are canceled; the QR can be offered again.
    await act(async () => vi.advanceTimersByTimeAsync(300_000));
    sendBankOfferMock.mockClear();
    await act(async () => {
      expect(await request()).not.toEqual(first);
    });
    expect(sendBankOfferMock).toHaveBeenCalledTimes(2);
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

  it("after a crash, resends only to the pinned payer whose self copy landed", async () => {
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    // Killed after the self copy landed, before the payer's copy was confirmed.
    await reserveBankPaymentOfferBankDetails({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      peer: second.pubkey,
    });
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("accepted", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(
        snapshot("bank_details_sent", second.pubkey, NOW + 1),
      );
    });
    await settle();
    expect(
      sendBankOfferMock.mock.calls.map(([draft]) => [draft.status, draft.to]),
    ).toEqual([
      ["bank_details_sent", second.pubkey],
      ["accepted_by_other", recipient.pubkey],
    ]);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await settle();
    expect(sendBankOfferMock).toHaveBeenCalledTimes(2);
  });

  it("keeps retrying the pinned payer while their copy fails, and closes the others", async () => {
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    sendBankOfferMock.mockImplementation(async (draft) =>
      draft.status === "bank_details_sent"
        ? Exit.fail(new Error("recipient not reached"))
        : Exit.succeed(receipt(draft)),
    );
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
    });
    await settle();
    // The self copy landed: its echo makes the pinned payer the winner.
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(
        snapshot("bank_details_sent", recipient.pubkey, NOW + 1),
      );
    });
    await settle();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await settle();
    const sends = sendBankOfferMock.mock.calls.map(([draft]) => [
      draft.status,
      draft.to,
    ]);
    expect(sends).toContainEqual(["accepted_by_other", second.pubkey]);
    const detailsTo = sends.flatMap(([status, to]) =>
      status === "bank_details_sent" ? [to] : [],
    );
    // The first try, the retry on the echo, and the timer's retry.
    expect(detailsTo.length).toBeGreaterThanOrEqual(3);
    expect(new Set(detailsTo)).toEqual(new Set([recipient.pubkey]));
  });

  it("follows an offer update during a responder pass right after it, without the retry timer", async () => {
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    let failFirstDetails = () => {};
    sendBankOfferMock.mockImplementation(async (draft) => {
      if (
        draft.status !== "bank_details_sent" ||
        sendBankOfferMock.mock.calls.length > 1
      ) {
        return Exit.succeed(receipt(draft));
      }
      return new Promise((resolve) => {
        failFirstDetails = () => resolve(Exit.fail(new Error("relay timeout")));
      });
    });
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
    });
    await settle();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(
        snapshot("accepted", second.pubkey, NOW + 1),
      );
    });
    await settle();
    // The update waits for the pass holding the offer's lock.
    expect(sendBankOfferMock).toHaveBeenCalledTimes(1);

    await act(async () => failFirstDetails());
    await settle();
    expect(
      sendBankOfferMock.mock.calls.map(([draft]) => [draft.status, draft.to]),
    ).toEqual([
      ["bank_details_sent", recipient.pubkey],
      ["bank_details_sent", recipient.pubkey],
      ["accepted_by_other", second.pubkey],
    ]);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await settle();
    expect(sendBankOfferMock).toHaveBeenCalledTimes(3);
  });

  it("sends no bank details without this device's record of the offer", async () => {
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(
        snapshot("offered", second.pubkey),
      );
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
    });
    await settle();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    await settle();
    expect(sendBankOfferMock).not.toHaveBeenCalled();
  });

  it("sends nothing while paused and catches up once active again", async () => {
    await rememberBankPaymentOfferSpdPayload({
      offerId: BankOfferId.make("offer-1"),
      ownerPubkey: owner.pubkey,
      spdPayload: SPD,
    });
    const current = await setup({ active: false });
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
      current().applyBankPaymentOfferSnapshot(snapshot("accepted"));
    });
    await settle();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(sendBankOfferMock).not.toHaveBeenCalled();
    expect(current().bankPaymentOfferMessages.map(statusOf)).toEqual([
      "accepted",
    ]);

    await act(async () => setWatchersActive(true));
    await settle();
    expect(sendBankOfferMock.mock.calls.map(([draft]) => draft.status)).toEqual(
      ["bank_details_sent"],
    );
  });

  it("cancels an owned offer when its phase expires", async () => {
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
    });
    await act(async () => vi.advanceTimersByTimeAsync(299_000));
    expect(sendBankOfferMock).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(sendBankOfferMock).toHaveBeenCalledTimes(1);
    expect(sendBankOfferMock.mock.calls[0]?.[0]).toMatchObject({
      status: "canceled",
    });
    expect(
      current().isBankPaymentOfferCanceled(BankOfferId.make("offer-1")),
    ).toBe(true);
  });

  it("responds from a chat row by looking the thread up, never from the row's content", async () => {
    const current = await setup();
    await act(async () => {
      current().applyBankPaymentOfferSnapshot(snapshot("offered"));
    });
    const [row] = current().bankPaymentOfferMessages;
    if (!row) throw new Error("missing row");
    await act(async () => {
      expect(
        await current().respondToBankPaymentOfferWithGroupState(
          { ...row, content: row.content.replace("250", "25000") },
          "canceled",
        ),
      ).toBe(true);
    });
    expect(sendBankOfferMock.mock.calls[0]?.[0]).toMatchObject({
      amountText: "250 Kč",
      status: "canceled",
      to: recipient.pubkey,
    });
    expect(statusOf(current().bankPaymentOfferMessages[0])).toBe("canceled");
  });
});
