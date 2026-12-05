import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { describe, expect, it } from "vitest";
import { render } from "../../test/render";
import {
  topupInvoiceRequestAtom,
  useForgetTopupInvoiceRequestOffRoute,
} from "./topupInvoiceRequest";

function Owner({ routeKind }: { readonly routeKind: string }) {
  useForgetTopupInvoiceRequestOffRoute(routeKind);
  return null;
}

const requestAfterRendering = async (routeKind: string) => {
  const registry = makeTestAppRegistry();
  registry.set(topupInvoiceRequestAtom, 21);
  await render(<Owner routeKind={routeKind} />, registry, { strict: true });
  return registry.get(topupInvoiceRequestAtom);
};

describe("useForgetTopupInvoiceRequestOffRoute", () => {
  it("keeps the request while the invoice is the open route", async () => {
    expect(await requestAfterRendering("topupInvoice")).toBe(21);
  });

  it("forgets the request once the user is on another route", async () => {
    expect(await requestAfterRendering("wallet")).toBeNull();
  });
});
