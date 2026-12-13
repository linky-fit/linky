import { linkstrConfigAtom } from "@linky-fit/linkstr-react";
import {
  configWith,
  fakeTransportLayer,
  makeIdentity,
  relayA,
} from "@linky-fit/linkstr-react/testing";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { finalizeEvent } from "nostr-tools";
import { act, useState } from "react";
import { expect, it } from "vitest";
import { render, settle } from "../../test/render";
import { setTestRouteFocused } from "../../test/route";
import { ChatComposerSlot } from "./ChatComposerSlot";

const bob = makeIdentity();
const alice = makeIdentity();
const inbox = finalizeEvent(
  { kind: 10050, content: "", created_at: 1, tags: [["relay", relayA]] },
  bob.secretKey,
);

it("checks only the open conversation and restores the composer for a peer with an inbox", async () => {
  const registry = makeTestAppRegistry();
  registry.set(
    linkstrConfigAtom,
    configWith(alice, fakeTransportLayer([], [], [inbox])),
  );
  setTestRouteFocused(false);
  function Conversation() {
    const [peer, setPeer] = useState(makeIdentity().pubkey);
    return (
      <>
        <button onClick={() => setPeer(bob.pubkey)}>Switch</button>
        <ChatComposerSlot peer={peer}>Compose</ChatComposerSlot>
      </>
    );
  }
  const view = await render(<Conversation />, registry);
  expect(view.textContent).toContain("Compose");
  await act(async () => setTestRouteFocused(true));
  await settle();
  expect(view.textContent).toContain("This profile does not accept messages.");
  expect(view.textContent).not.toContain("Compose");
  await act(async () => view.querySelector("button")!.click());
  await settle();
  expect(view.textContent).toContain("Compose");
});

it("keeps the composer available when discovery fails and rechecks after relay changes", async () => {
  const registry = makeTestAppRegistry();
  const config = configWith(alice, fakeTransportLayer([], []));
  registry.set(linkstrConfigAtom, { ...config, readRelays: [] });
  const view = await render(
    <ChatComposerSlot peer={bob.pubkey}>Compose</ChatComposerSlot>,
    registry,
  );
  await settle();
  expect(view.textContent).toBe("Compose");
  await act(async () => registry.set(linkstrConfigAtom, config));
  await settle();
  expect(view.textContent).toContain("This profile does not accept messages.");
  await act(async () =>
    registry.set(
      linkstrConfigAtom,
      configWith(alice, fakeTransportLayer([], [], [inbox])),
    ),
  );
  await settle();
  expect(view.textContent).toBe("Compose");
});
