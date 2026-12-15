import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vitest";
import { makeDefaultMintCommands } from "./defaultMint";

it("keeps a device default that appeared while the first token was being approved", async () => {
  const set = vi.fn(() => Effect.void);
  const setItem = vi.fn();
  const registry = AtomRegistry.make();
  const commands = makeDefaultMintCommands({
    ownerId: "test",
    registry,
    kv: {
      getItem: () => "https://existing.example",
      setItem,
      removeItem: vi.fn(),
    },
    settings: { get: () => Effect.succeed(null), set },
  });
  await commands.setDefaultMint("https://incoming.example", {
    onlyIfUnset: true,
  });
  expect(set).not.toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();
  registry.dispose();
});
