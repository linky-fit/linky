import { makeSettingsRepository } from "@linky-fit/linksync";
import { Effect } from "effect";
import { act } from "react";
import { expect, it } from "vitest";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { useProxyPaymentCurrenciesMigration } from "@linky-fit/linky-core/react/profile/useProxyPaymentCurrenciesMigration";

const migrate = async (
  setting: ReadonlyArray<string> | null | undefined,
  status: string | null,
) => {
  const { store } = makeTestLinkyStore();
  const settings = makeSettingsRepository(store);
  const Probe = () => {
    useProxyPaymentCurrenciesMigration({
      setting,
      status,
      settingsRepository: settings,
      hydrated: true,
    });
    return null;
  };
  const view = await renderIntoDocument(<Probe />);
  await act(async () => {});
  await view.unmount();
  return Effect.runPromise(settings.get("proxyPaymentCurrencies"));
};

it("carries the status's currencies into the unset setting", async () => {
  expect(await migrate(null, "Paying for lunch\nCZK, EUR")).toEqual([
    "CZK",
    "EUR",
  ]);
});

it("leaves a set setting, an empty one included, an unread one, and a status without currencies alone", async () => {
  expect(await migrate([], "CZK")).toBeNull();
  expect(await migrate(undefined, "CZK")).toBeNull();
  expect(await migrate(null, "Just text")).toBeNull();
});
