import { createIdFromString } from "@linky-fit/linksync";
import type {
  ContactsDestination,
  ContactsNavigate,
} from "@linky-fit/linky-core/react/contacts/contactsDestination";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { router } from "expo-router";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId, pathOf, type Route } from "../navigation/routes";
import { useContactsNavigate } from "./useContactsNavigate";

const edited = createIdFromString<"Contact">("edited");
const duplicate = createIdFromString<"Contact">("duplicate");

/** Navigates to `to` from the screen `fromOf` builds, with the editor of `edited` on top of the stack. */
const navigate = async (
  fromOf: (salt: string) => Route,
  to: ContactsDestination,
) => {
  vi.mocked(router.back).mockClear();
  vi.mocked(router.push).mockClear();
  vi.mocked(router.replace).mockClear();
  const registry = makeTestAppRegistry();
  const salt = registry.get(deviceSaltAtom);
  testRoute.pathname = pathOf({ kind: "contactEdit", id: edited }, salt);
  const opened: { navigate?: ContactsNavigate } = {};
  function Screen() {
    const navigate = useContactsNavigate(fromOf(salt));
    useEffect(() => {
      opened.navigate = navigate;
    });
    return null;
  }
  await render(<Screen />, registry);
  opened.navigate?.(to);
  return salt;
};

const editor = (salt: string): Route => ({
  kind: "contactEdit",
  id: paramId("contactEdit", "id", edited, salt),
});

afterEach(() => {
  testRoute.pathname = "/contacts";
});

describe("useContactsNavigate from the contact editor", () => {
  it("returns to the edited contact after a save", async () => {
    await navigate(editor, { kind: "contact", id: edited });
    expect(router.back).toHaveBeenCalledOnce();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("replaces the editor with the saved duplicate it found", async () => {
    const salt = await navigate(editor, { kind: "contact", id: duplicate });
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith(
      pathOf({ kind: "contact", id: duplicate }, salt),
    );
  });
});

describe("useContactsNavigate from the contacts list beside the stack", () => {
  it("replaces an open contact form instead of stacking another over it", async () => {
    await navigate(() => ({ kind: "contacts" }), { kind: "contactNew" });
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/contact/new");
  });

  it("replaces an open contact form with the contact picked from the list", async () => {
    const salt = await navigate(() => ({ kind: "contacts" }), {
      kind: "contact",
      id: duplicate,
    });
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith(
      pathOf({ kind: "contact", id: duplicate }, salt),
    );
  });
});
