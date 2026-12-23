import { act } from "react";
import { expect, it, vi } from "vitest";
import { byTestId } from "../../test/dom";
import { render } from "../../test/render";

vi.mock("react-native", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-native")>();
  return { ...actual, Platform: { ...actual.Platform, OS: "ios" } };
});

import { ContactFields } from "./ContactFields";

it("leaves the group field's Enter alone, as a native key event has no default to prevent", async () => {
  const view = await render(
    <ContactFields
      form={{ groupInput: "", groups: [], lnAddress: "", name: "", npub: "" }}
      groupNames={[]}
      setForm={() => {}}
    />,
  );
  const enter = new KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    byTestId(view, "contact-group")?.dispatchEvent(enter);
  });
  expect(enter.defaultPrevented).toBe(false);
});
