import { expect, it } from "vitest";
import { press } from "../../test/dom";
import { render, unmountAll } from "../../test/render";
import { BeaconOffer, BeaconSwitchSection } from "./BeaconSwitch";

it("leaves Cash visible until the user asks to turn on the beacon", async () => {
  const view = await render(<BeaconSwitchSection />);
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  await press(view.querySelector('[role="switch"]'));
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("they’ve saved you too");
  expect(dialog?.textContent).toContain(
    "anyone scanning nearby can see your npub",
  );
});

it("still offers the beacon once when adding contacts", async () => {
  await render(<BeaconOffer />);
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("add each other with a tap");
  expect(dialog?.textContent).toContain("they’ve saved you too");

  await unmountAll();
  await render(<BeaconOffer />);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
