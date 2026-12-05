import {
  isOpenBankPaymentOffer,
  isOpenChatForContact,
} from "@linky-fit/linky-core/lib/inboxNotificationRoute";
import { createId } from "@linky-fit/linksync";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useObserveOpenChat } from "../chat/openChat";
import { render } from "../../test/render";
import { setTestRouteFocused } from "../../test/route";
import { useObserveOpenTransfer } from "../wallet/onchain/openTransfer";
import { useInboxToastRoute, useObserveOpenOffer } from "./openOffer";

const TRANSFER = createId<"OnchainTransfer">();

const shown: { route: ReturnType<typeof useInboxToastRoute> | null } = {
  route: null,
};

function Shell({ screen }: { readonly screen: "chat" | "offer" | "transfer" }) {
  const route = useInboxToastRoute();
  useEffect(() => {
    shown.route = route;
  }, [route]);
  return screen === "chat" ? (
    <Chat />
  ) : screen === "offer" ? (
    <Offer />
  ) : (
    <Transfer />
  );
}
function Transfer() {
  useObserveOpenTransfer(TRANSFER);
  return null;
}
function Chat() {
  useObserveOpenChat("contact-1");
  return null;
}
function Offer() {
  useObserveOpenOffer("offer-1");
  return null;
}

describe("the screen the inbox shows no toast for", () => {
  afterEach(() => setTestRouteFocused(true));

  it("is the offer whose screen is focused, and nothing once it is not", async () => {
    await render(<Shell screen="offer" />);
    expect(isOpenBankPaymentOffer(shown.route ?? { kind: "" }, "offer-1")).toBe(
      true,
    );
    await act(async () => setTestRouteFocused(false));
    expect(shown.route).toEqual({ kind: "none" });
  });

  it("is the on-chain transfer whose screen is focused, and nothing once it is not", async () => {
    await render(<Shell screen="transfer" />);
    expect(shown.route).toEqual({ kind: "onchainTransfer", id: TRANSFER });
    await act(async () => setTestRouteFocused(false));
    expect(shown.route).toEqual({ kind: "none" });
  });

  it("is the focused conversation while no offer screen is", async () => {
    await render(<Shell screen="chat" />);
    expect(isOpenChatForContact(shown.route ?? { kind: "" }, "contact-1")).toBe(
      true,
    );
    expect(isOpenBankPaymentOffer(shown.route ?? { kind: "" }, "offer-1")).toBe(
      false,
    );
  });
});
