// React Native runs `setImmediate` callbacks as microtasks, so effect's
// yields there let no timer, render or input through; set that up before
// effect captures it.
vi.hoisted(() => {
  Reflect.set(globalThis, "setImmediate", (callback: () => void) =>
    queueMicrotask(callback),
  );
});

import { AtomRegistry } from "./index";
import { ClientId, RetractionDraft, RumorId } from "@linky-fit/linkstr";
import { recipientOf } from "@linky-fit/linkstr/testing";
import { Exit } from "effect";
import type { Event as NostrToolsEvent } from "nostr-tools";
import { linkstrCommands } from "./commands";
import { linkstrConfigAtom } from "./config";
import { wrapInboxAtom, wrapInboxHandlerAtom } from "./inbox";
import {
  configWith,
  fakeTransportLayer,
  makeIdentity,
  relayA,
} from "./testing";
import type { FakeSubscription, PublishedEvent } from "./testing";

const alice = makeIdentity();
const bob = makeIdentity();

const wrapFromBob = async (reactionId: RumorId): Promise<NostrToolsEvent> => {
  const registry = AtomRegistry.make();
  const published: Array<PublishedEvent> = [];
  registry.set(
    linkstrConfigAtom,
    configWith(bob, fakeTransportLayer(published, []), {
      readRelays: [relayA],
      writeRelays: [relayA],
    }),
  );
  const exit = await linkstrCommands(registry).retractReaction(
    new RetractionDraft({
      to: alice.pubkey,
      reactionIds: [reactionId],
      clientId: ClientId.make("client-yield"),
    }),
  );
  assert(Exit.isSuccess(exit));
  registry.dispose();
  const wrap = published.find(
    (candidate) => recipientOf(candidate) === alice.pubkey,
  );
  assert(wrap !== undefined);
  return wrap;
};

const busyFor = (ms: number) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};

describe("wrapInboxAtom on a runtime whose setImmediate is a microtask", () => {
  it("lets a due timer run between events once handling has kept the thread busy", async () => {
    const wraps = await Promise.all([
      wrapFromBob(RumorId.make("ab".repeat(32))),
      wrapFromBob(RumorId.make("cd".repeat(32))),
    ]);
    const registry = AtomRegistry.make();
    const subscriptions: Array<FakeSubscription> = [];
    const order: Array<string> = [];

    registry.set(
      linkstrConfigAtom,
      configWith(alice, fakeTransportLayer([], subscriptions), {
        readRelays: [relayA],
        writeRelays: [relayA],
      }),
    );
    registry.set(wrapInboxHandlerAtom, {
      onEvent: () => {
        order.push("event");
        busyFor(60);
      },
    });
    const unmount = registry.mount(wrapInboxAtom);
    await expect.poll(() => subscriptions.length).toBe(1);

    setTimeout(() => order.push("timer"), 0);
    for (const wrap of wraps) subscriptions[0]?.onEvent(wrap);

    await expect.poll(() => order.length).toBe(3);
    expect(order).toEqual(["event", "timer", "event"]);

    unmount();
    registry.dispose();
  });
});
