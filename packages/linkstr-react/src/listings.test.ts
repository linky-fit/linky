import { NostrTransport } from "@linky-fit/linkstr";
import { Effect, Layer } from "effect";
import { linkstrConfigAtom } from "./config";
import {
  AtomRegistry,
  listingsWatchAtom,
  listingsWatchHandlerAtom,
  watchedListingsAtom,
} from "./index";
import { configWith, fakeTransport, makeIdentity } from "./testing";

const alice = makeIdentity().pubkey;
const bob = makeIdentity().pubkey;

it("subscribes again for another watched list, not for an equal one", async () => {
  const askedAuthors: Array<ReadonlyArray<string> | undefined> = [];
  const transport = Layer.succeed(NostrTransport, {
    ...fakeTransport([], []),
    subscribe: (_relay, filters) => {
      askedAuthors.push(filters[0]?.authors);
      return Effect.never;
    },
  });
  const registry = AtomRegistry.make();
  registry.set(linkstrConfigAtom, configWith(makeIdentity(), transport));
  registry.set(listingsWatchHandlerAtom, { onEvent: () => {} });
  registry.mount(listingsWatchAtom);

  registry.set(watchedListingsAtom, [alice]);
  await expect.poll(() => askedAuthors).toEqual([[alice]]);
  registry.set(watchedListingsAtom, [alice]);
  registry.set(watchedListingsAtom, [alice, bob]);
  await expect.poll(() => askedAuthors).toContainEqual([alice, bob]);
  expect(askedAuthors).toEqual([[alice], [alice, bob]]);
});
