import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import { lastVisibleMessageByContactIdAtom } from "@linky-fit/linky-core/state/contacts/displayContacts";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import {
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import {
  formatContactMessageTimestamp,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vitest";
import { byTestId } from "../../test/dom";
import { render } from "../../test/render";
import { ContactsList } from "./ContactsList";

it.each(["Dejv", null])(
  "marks an unknown sender with only a badge beside the name (profile %s)",
  async (profileName) => {
    const peer = makeIdentity().pubkey;
    const npub = encodeNpub(peer);
    const registry = AtomRegistry.make({
      initialValues: [
        [platformAtom, testPlatformPorts()],
        [sessionAtom, signedInSession()],
        [linkyStoreAtom, AsyncResult.success(makeTestLinkyStore().store)],
        [unknownNamesAtom, { [npub]: profileName }],
        [
          lastVisibleMessageByContactIdAtom,
          new Map([[`unknown:${peer}`, { createdAtSec: 200, pubkey: peer }]]),
        ],
      ],
    });
    const screen = await render(<ContactsList inPane={false} />, registry);
    const row = byTestId(screen, "contact-row-unknown");
    const name = profileName ?? formatShortNpub(npub);
    expect(row?.querySelector("button")?.getAttribute("aria-label")).toBe(
      `${name}, ${formatContactMessageTimestamp(200)}`,
    );
    expect(row?.textContent).toContain(`${name}?`);
  },
);
