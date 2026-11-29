import { createIdFromString } from "@linky-fit/linksync";
import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { router } from "expo-router";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, pathOf } from "../navigation/routes";
import { useContactsNavigate } from "./useContactsNavigate";

const edited = createIdFromString<"Contact">("edited");
const duplicate = createIdFromString<"Contact">("duplicate");

const navigateFromEditor = async (to: typeof edited) => {
  vi.mocked(router.back).mockClear();
  vi.mocked(router.replace).mockClear();
  const registry = makeTestAppRegistry();
  const salt = registry.get(deviceSaltAtom);
  const opened: { navigate?: ContactsNavigate } = {};
  function Editor() {
    const navigate = useContactsNavigate({
      kind: "contactEdit",
      id: paramId("contactEdit", "id", edited, salt),
    });
    useEffect(() => {
      opened.navigate = navigate;
    });
    return null;
  }
  await render(<Editor />, registry);
  opened.navigate?.({ kind: "contact", id: to });
  return salt;
};

describe("useContactsNavigate from the contact editor", () => {
  it("returns to the edited contact after a save", async () => {
    await navigateFromEditor(edited);
    expect(router.back).toHaveBeenCalledOnce();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("replaces the editor with the saved duplicate it found", async () => {
    const salt = await navigateFromEditor(duplicate);
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith(
      pathOf({ kind: "contact", id: duplicate }, salt),
    );
  });
});
