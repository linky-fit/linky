import { router } from "expo-router";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { setTestStack, TABS_ONLY, testRoute } from "../../test/route";
import { useGoBack } from "./navigate";
import { routePath, routes, type Route } from "./routes";
import { saltedId } from "./saltedId";

const id = (value: string) => saltedId(value, "salt");
const chatA: Route = { kind: "chat", id: id("a") };
const chatB: Route = { kind: "chat", id: id("b") };
const offer: Route = {
  kind: "bankPaymentOffer",
  id: id("a"),
  offerId: id("offer"),
};

const stackOf = (...screens: ReadonlyArray<Route>) =>
  screens.map((screen) => {
    const { kind, ...params } = screen;
    return { name: routes[kind].pattern.slice(1), params };
  });

function GoBack({
  from,
  up,
}: {
  readonly from: Route;
  readonly up?: Route | undefined;
}) {
  const goBack = useGoBack();
  useEffect(() => goBack(from, up), [from, goBack, up]);
  return null;
}

const goBackFrom = (from: Route, up?: Route) =>
  render(<GoBack from={from} up={up} />);

describe("useGoBack", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    testRoute.pathname = "/contacts";
    setTestStack(TABS_ONLY);
  });

  it("leaves a conversation opened from another one for the contacts list", async () => {
    setTestStack([...TABS_ONLY, ...stackOf(chatA, chatB)]);
    await goBackFrom(chatB);
    expect(router.navigate).toHaveBeenCalledWith("/contacts");
    expect(router.back).not.toHaveBeenCalled();
  });

  it("unwinds the stack down to the screen one level up", async () => {
    setTestStack([
      ...TABS_ONLY,
      ...stackOf(chatA, { kind: "bankPayment" }, offer),
    ]);
    await goBackFrom(offer);
    expect(router.dismiss).toHaveBeenCalledWith(2);
  });

  it("puts the screen one level up in place of one the stack lacks it under", async () => {
    setTestStack([...TABS_ONLY, ...stackOf({ kind: "bankPayment" }, offer)]);
    await goBackFrom(offer, chatB);
    expect(router.replace).toHaveBeenCalledWith(routePath(chatB));
    expect(router.dismiss).not.toHaveBeenCalled();
  });

  it("stays on a tab root", async () => {
    await goBackFrom({ kind: "contacts" });
    expect(router.navigate).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
