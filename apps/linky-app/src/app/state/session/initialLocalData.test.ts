// @vitest-environment jsdom
import { NewProof } from "@linky-fit/linkshu";
import {
  createId,
  makeContactsRepository,
  makeSettingsRepository,
  makeWalletRepository,
} from "@linky-fit/linksync";
import { Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signedInSession } from "@linky-fit/linky-core/testing/appRegistry";
import {
  makeTestAppRegistry,
  openTestEvolu,
} from "../../../testUtils/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { walletReadModelAtom } from "@linky-fit/linky-core/state/linkshu/readModel";
import { primeInitialLocalData } from "@linky-fit/linky-core/state/session/initialLocalData";
import { allowTestMintsAtom } from "@linky-fit/linky-core/state/session/settings";

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));

const APP_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

describe("primeInitialLocalData", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("populates local contacts, wallet balance, and settings without waiting for the Evolu relay", async () => {
    const { store } = makeTestLinkyStore(1, { holdSync: true });
    await Effect.runPromise(
      makeContactsRepository(store).insert({
        id: createId<"Contact">(),
        name: "Alice",
      }),
    );
    await Effect.runPromise(
      makeWalletRepository(store).proofs.write({
        insert: [
          Schema.decodeUnknownSync(NewProof)({
            mint: "https://mint.example",
            unit: "sat",
            keysetId: "00112233",
            amount: 42,
            secret: "proof-secret",
            C: `02${"ab".repeat(32)}`,
            dleq: null,
            state: "available",
            operationId: null,
          }),
        ],
      }),
    );
    await Effect.runPromise(
      makeSettingsRepository(store).set("allowTestMints", true),
    );
    openLinkyStore.mockResolvedValue(store);

    const registry = makeTestAppRegistry({
      session: signedInSession({ appMnemonic: APP_MNEMONIC }),
    });
    await openTestEvolu(registry);
    await primeInitialLocalData(registry);

    expect(await Effect.runPromise(store.hydrated)).toBe(false);
    expect(registry.get(contactsAtom).map((contact) => contact.name)).toEqual([
      "Alice",
    ]);
    const wallet = Option.getOrNull(
      AsyncResult.value(registry.get(walletReadModelAtom)),
    );
    expect(wallet?.balances.total).toBe(42);
    expect(registry.get(allowTestMintsAtom)).toBe(true);
  });

  it("resolves cleanly when the wallet seed cannot be read", async () => {
    const { store } = makeTestLinkyStore(1, { holdSync: true });
    await Effect.runPromise(
      makeContactsRepository(store).insert({
        id: createId<"Contact">(),
        name: "Bob",
      }),
    );
    openLinkyStore.mockResolvedValue(store);

    const base = signedInSession({ appMnemonic: APP_MNEMONIC });
    const registry = makeTestAppRegistry({
      session: {
        ...base,
        degraded: true,
        cause: "keystore locked",
        unreadable: new Set(["cashuMnemonic"]),
      },
    });
    await openTestEvolu(registry);
    await expect(primeInitialLocalData(registry)).resolves.toBeUndefined();

    expect(registry.get(contactsAtom).map((contact) => contact.name)).toEqual([
      "Bob",
    ]);
  });
});
