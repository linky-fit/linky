import { makeIdentity } from "@linky-fit/linkstr/testing";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { readCashForm } from "./cashForm";

const contact = { pubkey: makeIdentity().pubkey, address: "hynek@linky.fit" };

describe("the cash form", () => {
  it("is ready with a found contact and a CZK amount with up to two decimals", () => {
    const form = readCashForm({ kind: "resolved", contact }, "1 250,50", false);
    expect(form.contact).toBe(contact);
    expect(form.amountCzk).toBe(125_050);
    expect(form.ready).toBe(true);
  });

  it("rejects an amount that is not money", () => {
    const form = readCashForm({ kind: "resolved", contact }, "1,234", false);
    expect(form.amountError).toBe(copy.cash.amountInvalid);
    expect(form.ready).toBe(false);
  });
});
