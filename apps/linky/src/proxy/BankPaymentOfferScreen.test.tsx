import { encodeNpub, encodeNsec } from "@linky-fit/linkstr";
import type { BankPaymentConfirmation } from "@linky-fit/linky-core/lib/bankPaymentOfferEntries";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { translations } from "@linky-fit/linky-core/i18n/index";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createLinkyBankPaymentOfferEvent } from "@linky-fit/linky-core/testing/bankPaymentOfferEvent";
import type {
  ContactRowLike,
  LocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";
import type { BankOfferStatus } from "@linky-fit/proxy-payment";
import { Redirect, router } from "expo-router";
import { act } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { buttonNamed, byTestId, press } from "../../test/dom";
import { render, settle, unmountAll } from "../../test/render";
import { testRoute } from "../../test/route";
import { fakeWalletCommands } from "../../test/walletCommands";

const t = (key: keyof typeof translations.en) => translations.en[key];

const fake: {
  contacts: ContactRowLike[];
  rows: LocalNostrMessage[];
  respond: Mock<
    (message: LocalNostrMessage, status: BankOfferStatus) => Promise<boolean>
  >;
  minimized: Mock<(chatId: string, offerId: string, value: boolean) => void>;
} = vi.hoisted(() => ({
  contacts: [],
  rows: [],
  respond: vi.fn(),
  minimized: vi.fn(),
}));

vi.mock(
  "@linky-fit/linky-core/state/messages/bankOffers",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/messages/bankOffers")
      >()),
      bankPaymentOfferMessagesAtom: Atom.readable(() => fake.rows),
    };
  },
);
vi.mock(
  "@linky-fit/linky-core/react/messages/useBankPaymentOffers",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/messages/useBankPaymentOffers")
    >()),
    useBankOfferCommands: () => ({ respondToBankPaymentOffer: fake.respond }),
  }),
);
vi.mock(
  "@linky-fit/linky-core/state/contacts/readModel",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/contacts/readModel")
      >()),
      contactsAtom: Atom.readable(() => fake.contacts),
    };
  },
);
const files = vi.hoisted(() => ({
  picked: {
    id: "staged-confirmation",
    name: "potvrzeni.png",
    type: "image/png",
    size: 10,
    arrayBuffer: async () => new ArrayBuffer(10),
    previewUri: "blob:confirmation",
    blob: null,
    uri: null,
  },
  sendFileReply: vi.fn<(file: object, message: object) => Promise<boolean>>(),
  pickGate: Promise.resolve(),
  openInBank: vi.fn<(payload: string) => Promise<void>>(),
  shareJpeg: vi.fn<(payload: string) => Promise<void>>(),
}));
vi.mock("../platform/pickedFiles", () => ({
  pickSources: ["files"],
  pickFiles: async () => {
    await files.pickGate;
    return { _tag: "Picked", files: [files.picked] };
  },
  releaseStagedFile: () => {},
}));
/** A confirmation that reached the conversation while the picker was open. */
const confirmations = vi.hoisted(() => {
  const state: { arrived: BankPaymentConfirmation | null } = { arrived: null };
  return state;
});
vi.mock(
  "@linky-fit/linky-core/lib/bankPaymentOfferEntries",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@linky-fit/linky-core/lib/bankPaymentOfferEntries")
      >();
    return {
      ...actual,
      findPaymentConfirmation: (
        ...args: Parameters<typeof actual.findPaymentConfirmation>
      ) =>
        confirmations.arrived === null
          ? actual.findPaymentConfirmation(...args)
          : confirmations.arrived,
    };
  },
);
vi.mock("../chat/useChatActions", () => ({
  useChatActions: () => ({ sendFileReply: files.sendFileReply }),
}));
vi.mock("../platform/spdPayment", () => ({
  openSpdPaymentInBank: files.openInBank,
  shareSpdPaymentQrJpeg: files.shareJpeg,
}));
vi.mock("../platform/bankPaymentOfferStorage", () => ({
  bankPaymentOfferStorage: {
    readBankPaymentOfferStaggerRecords: () => [],
    setBankPaymentOfferMinimized: fake.minimized,
  },
}));

import { walletCommandsAtom } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
import { BankPaymentOfferScreen } from "./BankPaymentOfferScreen";

const me = makeIdentity();
const peer = makeIdentity();
const CHAT = "contact-peer";
const SPD = "SPD*1.0*ACC:CZ6508000000192000145399*AM:250*CC:CZK*X-VS:42";
const nowSec = () => Math.floor(Date.now() / 1000);
const CONFIRMATION_IMAGE: BankPaymentConfirmation["payload"] = {
  encryptedSha256: "3".repeat(64),
  encryptedSize: 1024,
  encryptionAlgorithm: "aes-gcm",
  fileType: "image/jpeg",
  key: "1".repeat(64),
  nonce: "2".repeat(24),
  originalSha256: "4".repeat(64),
  storageEncoding: "base64",
  type: "linky.private_image.v1",
  url: "https://blossom.example/blob",
};

/** The chat row of offer-1 with the peer, as the offer state builds it. */
const offerRow = (
  status: BankOfferStatus,
  offerer: "me" | "peer",
  fields: { bankPaidAtSec?: number; spdPayload?: string } = {},
): LocalNostrMessage => {
  const offererKey = offerer === "me" ? me.pubkey : peer.pubkey;
  return {
    contactId: CHAT,
    content: createLinkyBankPaymentOfferEvent({
      amountText: "250 CZK",
      amountSat: 4200,
      clientId: `offer-1-${status}`,
      createdAt: nowSec(),
      currency: "CZK",
      offerId: "offer-1",
      offererPublicKey: offererKey,
      recipientPublicKey: offerer === "me" ? peer.pubkey : me.pubkey,
      senderPublicKey: offererKey,
      status,
      ...fields,
    }).content,
    createdAtSec: nowSec(),
    direction: offerer === "me" ? "out" : "in",
    id: `bank-payment-offer:${CHAT}:offer-1`,
    localOnly: true,
    pubkey: offererKey,
    rumorId: null,
    status: "sent",
    wrapId: "wrap-1",
  };
};

const signedIn = () =>
  makeTestAppRegistry({
    session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
  });

const open = async (row: LocalNostrMessage, registry = signedIn()) => {
  fake.rows = [row];
  const wallet = fakeWalletCommands();
  fake.contacts = [{ id: CHAT, name: "Peer", npub: encodeNpub(peer.pubkey) }];
  registry.set(walletCommandsAtom, wallet.owner);
  const salt = registry.get(deviceSaltAtom);
  testRoute.params = {
    id: paramId("bankPaymentOffer", "id", CHAT, salt),
    offerId: paramId("bankPaymentOffer", "offerId", "offer-1", salt),
  };
  await render(<BankPaymentOfferScreen />, registry);
  return wallet;
};

const pressAttach = () =>
  act(async () =>
    byTestId(document.body, "bank-payment-offer-attach-confirmation")?.click(),
  );

const tapTwice = (testId: string) =>
  act(async () => {
    byTestId(document.body, testId)?.click();
    byTestId(document.body, testId)?.click();
  });

beforeEach(() => {
  confirmations.arrived = null;
  files.pickGate = Promise.resolve();
  fake.respond.mockReset();
  fake.respond.mockResolvedValue(true);
  fake.minimized.mockClear();
  vi.mocked(Redirect).mockClear();
  vi.mocked(router.back).mockClear();
});

describe("the offer screen", () => {
  it("returns to the conversation when the offer is not known, as after a reload", async () => {
    fake.rows = [];
    const registry = makeTestAppRegistry();
    const salt = registry.get(deviceSaltAtom);
    testRoute.params = {
      id: paramId("bankPaymentOffer", "id", CHAT, salt),
      offerId: paramId("bankPaymentOffer", "offerId", "offer-1", salt),
    };
    await render(<BankPaymentOfferScreen />, registry);
    expect(vi.mocked(Redirect).mock.calls[0]?.[0]).toEqual({
      href: `/chat/${testRoute.params["id"]}`,
    });
  });

  it("accepts an incoming offer once for a double tap", async () => {
    await open(offerRow("offered", "peer"));
    expect(document.body.textContent).toContain(
      t("bankPaymentOfferRequestedBy").replace("{name}", "Peer"),
    );
    let release = () => {};
    fake.respond.mockImplementation(
      () => new Promise((resolve) => (release = () => resolve(true))),
    );
    await tapTwice("bank-payment-offer-accept");
    await press(byTestId(document.body, "bank-payment-offer-decline"));
    await act(async () => release());
    expect(fake.respond.mock.calls.map(([, status]) => status)).toEqual([
      "accepted",
    ]);
  });

  it("declines and leaves the offer", async () => {
    await open(offerRow("offered", "peer"));
    await press(byTestId(document.body, "bank-payment-offer-decline"));
    expect(fake.respond.mock.calls.map(([, status]) => status)).toEqual([
      "declined",
    ]);
    expect(router.back).toHaveBeenCalled();
  });

  it("shows the bank details to the payer who got them and confirms the payment once", async () => {
    await open(offerRow("bank_details_sent", "peer", { spdPayload: SPD }));
    expect(
      document.querySelector(`[aria-label="${t("bankPaymentOfferQr")}"]`),
    ).not.toBeNull();
    expect(byTestId(document.body, "bank-payment-fields")).toBeNull();
    await press(buttonNamed(document.body, t("bankPaymentOfferDetails")));
    expect(
      byTestId(document.body, "bank-payment-fields")?.textContent,
    ).toContain("CZ6508000000192000145399");
    await tapTwice("bank-payment-offer-paid");
    expect(fake.respond.mock.calls.map(([, status]) => status)).toEqual([
      "bank_paid",
    ]);
  });

  it("never shows the bank details of an offer canceled after they went out", async () => {
    await open(offerRow("canceled", "peer", { spdPayload: SPD }));
    expect(
      document.querySelector(`[aria-label="${t("bankPaymentOfferQr")}"]`),
    ).toBeNull();
    expect(document.body.textContent).toContain(
      t("bankPaymentOfferCanceledTitle"),
    );
  });

  it("tells a payer someone else took the offer, and closes it for this run", async () => {
    await open(offerRow("accepted_by_other", "peer"));
    expect(document.body.textContent).toContain(
      t("bankPaymentOfferAcceptedByOther"),
    );
    await press(byTestId(document.body, "bank-payment-offer-close"));
    expect(fake.minimized).toHaveBeenCalledWith(CHAT, "offer-1", true);
    expect(router.back).toHaveBeenCalled();
  });

  it("settles a paid offer of mine once for a double tap", async () => {
    const wallet = await open(
      offerRow("bank_paid", "me", { bankPaidAtSec: nowSec() }),
    );
    expect(
      byTestId(document.body, "bank-payment-offer-recipient-bank_paid"),
    ).not.toBeNull();
    await tapTwice("bank-payment-offer-settle");
    await act(async () => wallet.settle());
    expect(wallet.commands.settleBankPaymentOffer).toHaveBeenCalledTimes(1);
  });

  it("cancels my offer once, after the user confirms", async () => {
    await open(offerRow("offered", "me"));
    await press(byTestId(document.body, "bank-payment-offer-cancel"));
    expect(fake.respond).not.toHaveBeenCalled();
    await press(byTestId(document.body, "bank-payment-offer-cancel-confirm"));
    expect(fake.respond.mock.calls.map(([, status]) => status)).toEqual([
      "canceled",
    ]);
  });

  it("shows an offer whose phase ran out as expired", async () => {
    const row = offerRow("offered", "peer");
    await open({
      ...row,
      content: createLinkyBankPaymentOfferEvent({
        amountText: "250 CZK",
        clientId: "offer-1-old",
        createdAt: nowSec() - 3600,
        offerId: "offer-1",
        offererPublicKey: peer.pubkey,
        recipientPublicKey: me.pubkey,
        senderPublicKey: peer.pubkey,
      }).content,
      createdAtSec: nowSec() - 3600,
    });
    expect(document.body.textContent).toContain(
      t("bankPaymentOfferExpiredTitle"),
    );
  });

  it("opens the bank details in a bank app or as a JPG once per double tap, and says why it could not", async () => {
    files.openInBank.mockResolvedValue(undefined);
    files.shareJpeg.mockRejectedValue(new Error("spd-share-unavailable"));
    await open(offerRow("bank_details_sent", "peer", { spdPayload: SPD }));

    await tapTwice("bank-payment-offer-open-in-bank");
    await tapTwice("bank-payment-offer-share-jpg");

    expect(files.openInBank.mock.calls).toEqual([[SPD]]);
    expect(files.shareJpeg.mock.calls).toEqual([[SPD]]);
    expect(document.body.textContent).toContain(
      t("spdPaymentShareUnavailable"),
    );
  });

  it("sends the payer's confirmation once as a reply to the offer, and shows it while it goes", async () => {
    let finish = () => {};
    files.sendFileReply.mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve(true))),
    );
    const row = offerRow("bank_paid", "peer", { spdPayload: SPD });
    await open(row);

    await tapTwice("bank-payment-offer-attach-confirmation");
    await vi.waitFor(() => expect(files.sendFileReply).toHaveBeenCalledOnce());
    expect(files.sendFileReply.mock.calls[0]).toEqual([files.picked, row]);
    expect(
      document.querySelector(
        `[aria-label="${t("bankPaymentOfferConfirmation")}"]`,
      ),
    ).not.toBeNull();
    await act(async () => finish());
  });

  it("sends one confirmation however often the offer is left and reopened while it goes, and lets a failed one be attached again", async () => {
    let finish: (sent: boolean) => void = () => {};
    files.sendFileReply.mockReset();
    files.sendFileReply.mockImplementation(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const row = offerRow("bank_paid", "peer", { spdPayload: SPD });
    const registry = signedIn();
    const attach = () =>
      act(async () =>
        byTestId(
          document.body,
          "bank-payment-offer-attach-confirmation",
        )?.click(),
      );

    await open(row, registry);
    await attach();
    await vi.waitFor(() => expect(files.sendFileReply).toHaveBeenCalledOnce());
    await unmountAll();
    await open(row, registry);
    expect(
      byTestId(
        document.body,
        "bank-payment-offer-attach-confirmation",
      )?.getAttribute("aria-busy"),
    ).toBe("true");
    await attach();
    await settle();
    expect(files.sendFileReply).toHaveBeenCalledOnce();

    await act(async () => finish(false));
    await attach();
    await vi.waitFor(() =>
      expect(files.sendFileReply).toHaveBeenCalledTimes(2),
    );
    await act(async () => finish(true));
  });

  it("keeps a sent confirmation's guard until the conversation shows it, so reopening the offer sends no second file", async () => {
    files.sendFileReply.mockReset();
    files.sendFileReply.mockResolvedValue(true);
    const row = offerRow("bank_paid", "peer", { spdPayload: SPD });
    const registry = signedIn();

    await open(row, registry);
    await pressAttach();
    await vi.waitFor(() => expect(files.sendFileReply).toHaveBeenCalledOnce());
    await settle();
    await unmountAll();
    await open(row, registry);
    await pressAttach();
    await settle();

    expect(files.sendFileReply).toHaveBeenCalledOnce();
  });

  it("sends no file picked after the confirmation reached the conversation", async () => {
    files.sendFileReply.mockReset();
    files.sendFileReply.mockResolvedValue(true);
    let pick = () => {};
    files.pickGate = new Promise((resolve) => (pick = resolve));
    const row = offerRow("bank_paid", "peer", { spdPayload: SPD });
    await open(row);

    await pressAttach();
    confirmations.arrived = { message: row, payload: CONFIRMATION_IMAGE };
    await act(async () => pick());
    await settle();

    expect(files.sendFileReply).not.toHaveBeenCalled();
  });
});
