// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import { ReceiveReceipt } from "@linky-fit/linkshu";
import type { ReceiveCashuToken } from "@linky-fit/linky-core/state/linkshu/commands";
import {
  makeTestAppRegistry,
  memoryKvPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { Result, Schema } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import { useLegacyAcceptedTokenDrain } from "./useLegacyAcceptedTokenDrain";

const { receiveCashuToken } = vi.hoisted(() => ({
  receiveCashuToken: vi.fn<ReceiveCashuToken>(),
}));
vi.mock("./useLinkshuCommands", () => ({
  useLinkshuCommands: () => ({ receiveCashuToken }),
}));

const LEGACY_KEY = "linky.lastAcceptedCashuToken.v1";

const receipt = Schema.decodeUnknownSync(ReceiveReceipt)({
  amount: 21,
  mint: "https://mint.example",
  operationId: "op-1",
  tokenText: "cashuBremembered",
  unit: "sat",
});

function Drain() {
  useLegacyAcceptedTokenDrain();
  return null;
}

/** Starts the wallet on a device whose storage holds `items`, as each launch does. */
const startOn = async (items: Record<string, string>) => {
  const device = memoryKvPorts(items);
  const start = async () => {
    await render(<Drain />, makeTestAppRegistry({ ports: device.ports }));
    await settle();
  };
  await start();
  return { items: device.items, start };
};

describe("useLegacyAcceptedTokenDrain", () => {
  beforeEach(() => {
    receiveCashuToken.mockReset();
    receiveCashuToken.mockResolvedValue(Result.succeed(receipt));
  });

  it("receives the remembered token once through the wallet and clears the key", async () => {
    const device = await startOn({ [LEGACY_KEY]: "cashuBremembered" });

    expect(receiveCashuToken).toHaveBeenCalledExactlyOnceWith(
      "cashuBremembered",
    );
    expect(device.items.has(LEGACY_KEY)).toBe(false);

    await device.start();
    expect(receiveCashuToken).toHaveBeenCalledOnce();
  });

  it("clears an empty leftover without receiving anything", async () => {
    const device = await startOn({ [LEGACY_KEY]: "" });

    expect(receiveCashuToken).not.toHaveBeenCalled();
    expect(device.items.has(LEGACY_KEY)).toBe(false);
  });
});
