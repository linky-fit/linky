import { translations } from "@linky-fit/linky-core/i18n/index";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import {
  makeTestAppRegistry,
  memoryKvPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { LocalizedError } from "@linky-fit/linky-core/utils/localizedError";
import { expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press } from "../test/dom";
import { render, settle } from "../test/render";
import { SignOutRow } from "./settings/SignOutRow";
import { SignOutButton } from "./SignOutButton";

const { signOut } = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("./signOut", () => ({ signOut }));

const de = translations.de;
const germanRegistry = () =>
  makeTestAppRegistry({ ports: memoryKvPorts({ "linky.lang": "de" }).ports });

const failures = [
  [new LocalizedError("walletBusy"), de.walletBusy],
  [new LocalizedError("beaconNotStopped"), de.beaconNotStopped],
  [new Error("The operation is insecure."), de.logoutNotStarted],
] as const;

it.each(failures)(
  "the settings explain a logout failing on %s",
  async (error, copy) => {
    signOut.mockRejectedValue(error);
    const registry = germanRegistry();
    const screen = await render(
      <SignOutRow evoluConnected onBackUpKeys={null} />,
      registry,
    );
    await press(byTestId(screen, "logout"));
    await press(byTestId(document.body, "logout-confirm"));
    await settle();
    expect(registry.get(toastsAtom).map((toast) => toast.message)).toEqual([
      copy,
    ]);
  },
);

it.each(failures)(
  "the loading screen explains a logout failing on %s",
  async (error, copy) => {
    signOut.mockRejectedValue(error);
    const screen = await render(<SignOutButton />, germanRegistry());
    await press(buttonNamed(screen, de.logout));
    await settle();
    expect(screen.textContent).toContain(copy);
    expect(screen.textContent).not.toContain(de.errorPrefix);
  },
);
