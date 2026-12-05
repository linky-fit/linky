import { createSlip39Seed } from "@linky-fit/linky-core/utils/slip39Nostr";
import * as Clipboard from "expo-clipboard";
import { expect, it, vi } from "vitest";
import Restore from "../../app/(onboarding)/restore";
import { buttonNamed, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { OnboardingContext, type Onboarding } from "./onboarding";

const renderRestore = (restore: Onboarding["restore"]) =>
  render(
    <OnboardingContext.Provider
      value={{
        busy: false,
        draft: null,
        createAccount: async () => false,
        setName: () => undefined,
        shuffleAvatar: () => undefined,
        setPhoto: () => undefined,
        photoFailed: () => undefined,
        confirmProfile: async () => undefined,
        restore,
      }}
    >
      <Restore />
    </OnboardingContext.Provider>,
  );

it("submits a pasted backup without focusing a field, which the restart would unmount focused", async () => {
  const seed = await createSlip39Seed();
  if (seed === null) throw new Error("No seed");
  vi.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(seed);
  const restore = vi.fn(async () => "restored" as const);
  const container = await renderRestore(restore);

  await press(buttonNamed(container, "Paste from clipboard"));

  await vi.waitFor(() => expect(restore).toHaveBeenCalledWith(seed));
  expect(document.activeElement?.tagName).not.toBe("INPUT");
});

it("moves to the next field once a typed word ends", async () => {
  const container = await renderRestore(vi.fn());
  const fields = container.querySelectorAll("input");

  await typeInto(fields[0] ?? null, "academic ");

  expect(document.activeElement).toBe(fields[1]);
});
