import { encodeNpub, encodeNsec } from "@linky-fit/linkstr";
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
import { router } from "expo-router";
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

const tapTwice = (testId: string) =>
  act(async () => {
    byTestId(document.body, testId)?.click();
    byTestId(document.body, testId)?.click();
  });

beforeEach(() => {
  files.pickGate = Promise.resolve();
  fake.respond.mockReset();
  fake.respond.mockResolvedValue(true);
  fake.minimized.mockClear();
  vi.mocked(router.back).mockClear();
});

describe("the offer screen", () => {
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
});
