import { createId, makeContactsRepository } from "@linky-fit/linksync";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import { act, useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  openTestEvolu,
} from "../../../testUtils/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { renderIntoDocument } from "../../../testUtils/renderIntoDocument";
import { useDedupeContacts } from "@linky-fit/linky-core/react/contacts/useDedupeContacts";

const pushToast = vi.hoisted(() => vi.fn<(message: string) => void>());
vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../../../testUtils/shellHooks")).shellHooksMock({
    pushToast: (message) => pushToast(message),
  }),
);

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));

const SHARED_ADDRESS = "shared@pay.test";
const CAROL_NPUB =
  "npub1sg6plzptd64u62a878hep2kev88swjh3tw00gjsfl8f237lmu63q0uf63m";

describe("useDedupeContacts", () => {
  it("merges contacts by npub and never by a shared lightning address", async () => {
    const { store } = makeTestLinkyStore();
    openLinkyStore.mockResolvedValue(store);
    const contacts = makeContactsRepository(store);
    const bob = createId<"Contact">();
    const bobby = createId<"Contact">();
    const carol = createId<"Contact">();
    const carolAgain = createId<"Contact">();
    for (const row of [
      { id: bob, name: "Bob", lnAddress: SHARED_ADDRESS },
      { id: bobby, name: "Bobby", lnAddress: SHARED_ADDRESS },
      {
        id: carol,
        name: "Carol",
        npub: CAROL_NPUB,
        lnAddress: SHARED_ADDRESS,
      },
      { id: carolAgain, npub: CAROL_NPUB },
    ])
      await Effect.runPromise(contacts.insert(row));

    const dedupe: { current: (() => Promise<void>) | null } = { current: null };
    const Probe = () => {
      const { dedupeContacts } = useDedupeContacts();
      useEffect(() => {
        dedupe.current = dedupeContacts;
      }, [dedupeContacts]);
      return null;
    };
    const registry = makeTestAppRegistry();
    await openTestEvolu(registry);
    const view = await renderIntoDocument(
      <RegistryContext.Provider value={registry}>
        <Probe />
      </RegistryContext.Provider>,
    );
    await act(() => dedupe.current?.());

    const remaining = await Effect.runPromise(contacts.all);
    expect(remaining.map((row) => row.id).sort()).toEqual(
      [bob, bobby, carol].sort(),
    );
    expect(pushToast).toHaveBeenCalledWith("dedupeContactsResult");
    await view.unmount();
  });
});
