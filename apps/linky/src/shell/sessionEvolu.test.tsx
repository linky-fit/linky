import { createEvoluDeps, createRun } from "@evolu/web";
import { RumorId } from "@linky-fit/linkstr";
import {
  makeUnknownSendersRepository,
  ShardDbError,
} from "@linky-fit/linksync";
import {
  overlayRowsToImport,
  unknownSenderOverlayKey,
} from "@linky-fit/linky-core/lib/unknownSenderOverlayMigration";
import { useOfflinePaymentQueueDrain } from "@linky-fit/linky-core/react/migrations/useOfflinePaymentQueueDrain";
import { useUnknownSenderOverlayMigration } from "@linky-fit/linky-core/react/migrations/useUnknownSenderOverlayMigration";
import {
  AppMnemonicUnreadable,
  evoluAtom,
  openSessionEvolu,
} from "@linky-fit/linky-core/state/session/evolu";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import type { UpdateLocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import {
  LOCAL_PENDING_PAYMENTS_STORAGE_KEY_PREFIX,
  UNKNOWN_CONTACT_ID_PREFIX,
} from "@linky-fit/linky-core/utils/constants";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import {
  makeTestAppRegistry,
  signedInSession,
} from "../../test/webAppRegistry";
import { localStorageKv, withTabLock } from "../platform/browserStorage.web";
import { makePlatformPorts } from "../platform/ports";

const openLinkyEvolu = vi.hoisted(() => vi.fn(() => Promise.resolve({})));
const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu,
  openLinkyStore,
}));

const run = createRun(createEvoluDeps());
const OWNER = "owner-1";
const UNKNOWN_SENDER = "a1".repeat(32);
const overlayMsg = (n: number) => {
  const rumorId = RumorId.make(n.toString(16).padStart(64, "0"));
  return {
    id: `local-${n}`,
    contactId: `${UNKNOWN_CONTACT_ID_PREFIX}${UNKNOWN_SENDER}`,
    direction: "in",
    content: `hello ${n}`,
    wrapId: rumorId,
    rumorId,
    pubkey: UNKNOWN_SENDER,
    createdAtSec: 100 + n,
  };
};

beforeEach(() => {
  vi.stubGlobal("__APP_VERSION__", "test");
  localStorage.clear();
  openLinkyEvolu.mockClear();
  openLinkyStore.mockReset();
});
afterEach(() => localStorage.clear());

describe("session Evolu & startup migrations", () => {
  it("upgrades untouched relay defaults, propagates memoryOnly, and blocks unreadable appMnemonic", async () => {
    const ports = makePlatformPorts();
    await openSessionEvolu(
      makeTestAppRegistry({
        ports: {
          ...ports,
          config: { ...ports.config, evoluRelayDefaults: [] },
        },
        session: signedInSession({ appMnemonic: "seed" }),
      }),
      run,
      { memoryOnly: false },
    );
    expect(localStorage.getItem("linky.evoluServers.user.v1")).toBe(
      JSON.stringify(["wss://free.evoluhq.com"]),
    );
    expect(openLinkyEvolu).toHaveBeenCalledWith(
      run,
      expect.objectContaining({
        relayUrls: [
          "wss://evolu.eu.freedomrelay.dev",
          "wss://evolu.linky.fit",
          "wss://free.evoluhq.com",
        ],
      }),
    );

    localStorage.clear();
    const { store } = makeTestLinkyStore();
    openLinkyStore.mockResolvedValue(store);
    const memReg = makeTestAppRegistry({
      ports: {
        ...ports,
        config: { ...ports.config, evoluRelayDefaults: ["not-a-ws-url"] },
      },
      session: signedInSession(),
    });
    const opened = await openSessionEvolu(memReg, run, { memoryOnly: true });
    expect(opened.hasEvoluRelay).toBe(false);
    expect(opened.memoryOnly).toBe(true);
    await Effect.runPromise(AtomRegistry.getResult(memReg, linkyStoreAtom));
    expect(openLinkyStore).toHaveBeenCalledWith(
      opened.evolu,
      expect.objectContaining({ hasEvoluRelay: false, memoryOnly: true }),
    );

    openLinkyEvolu.mockClear();
    const badReg = makeTestAppRegistry({
      session: {
        _tag: "SignedIn",
        secrets: signedInSession().secrets,
        degraded: true,
        cause: "timed out",
        unreadable: new Set(["appMnemonic"]),
      },
    });
    await expect(
      openSessionEvolu(badReg, run, { memoryOnly: false }),
    ).rejects.toBeInstanceOf(AppMnemonicUnreadable);
    expect(openLinkyEvolu).not.toHaveBeenCalled();
    expect(badReg.get(evoluAtom)).toBeNull();
  });

  it("imports unknown-sender overlay once hydrated without overwriting existing rows and keeps it on failure", async () => {
    localStorage.clear();
    const { store } = makeTestLinkyStore();
    const unknownSenders = makeUnknownSendersRepository(store);
    const key = unknownSenderOverlayKey(OWNER);
    localStorage.setItem(key, JSON.stringify([overlayMsg(1), overlayMsg(2)]));
    const Probe = ({ hydrated }: { hydrated: boolean }) => {
      useUnknownSenderOverlayMigration({
        appOwnerId: OWNER,
        hydrated,
        kv: localStorageKv,
        unknownSenders,
      });
      return null;
    };
    const view = await renderIntoDocument(<Probe hydrated={false} />);
    await act(async () => {});
    expect(await Effect.runPromise(unknownSenders.all)).toEqual([]);
    expect(localStorage.getItem(key)).not.toBeNull();

    const [first] = overlayRowsToImport([overlayMsg(1)], () => false);
    if (!first) throw new Error("overlay row expected");
    await Effect.runPromise(
      unknownSenders.insert({ ...first, content: "hello 1, edited" }),
    );
    await view.rerender(<Probe hydrated />);
    await act(async () => {});
    expect(
      (await Effect.runPromise(unknownSenders.all))
        .map((r) => r.content)
        .sort(),
    ).toEqual(["hello 1, edited", "hello 2"]);
    expect(localStorage.getItem(key)).toBeNull();
    await view.unmount();

    localStorage.setItem(key, JSON.stringify([overlayMsg(1)]));
    const FailProbe = () => {
      useUnknownSenderOverlayMigration({
        appOwnerId: OWNER,
        hydrated: true,
        kv: localStorageKv,
        unknownSenders: {
          insertIfAbsent: () =>
            Effect.fail(
              new ShardDbError({
                table: "unknownSenderMessage",
                message: "write failed",
              }),
            ),
        },
      });
      return null;
    };
    const failView = await renderIntoDocument(<FailProbe />);
    await act(async () => {});
    expect(localStorage.getItem(key)).not.toBeNull();
    await failView.unmount();
  });

  it("drains offline payment queue once hydrated and marks placeholders failed", async () => {
    const key = `${LOCAL_PENDING_PAYMENTS_STORAGE_KEY_PREFIX}.${OWNER}`;
    localStorage.setItem(
      key,
      JSON.stringify([
        {
          id: "a",
          contactId: "contact-1",
          amountSat: 600,
          createdAtSec: 1,
          messageId: "message-a",
        },
        { id: "b", contactId: "contact-1", amountSat: 600, createdAtSec: 1 },
      ]),
    );
    const update = vi.fn<UpdateLocalNostrMessage>(async () => ({ ok: true }));
    const Probe = ({ hydrated }: { hydrated: boolean }) => {
      useOfflinePaymentQueueDrain({
        appOwnerId: OWNER,
        failedNotice: "payment failed",
        hydrated,
        kv: localStorageKv,
        updateLocalNostrMessage: update,
        withTabLock,
      });
      return null;
    };
    const view = await renderIntoDocument(<Probe hydrated={false} />);
    await act(async () => {});
    expect(update).not.toHaveBeenCalled();
    await view.rerender(<Probe hydrated />);
    await act(async () => {});
    expect(update.mock.calls).toEqual([
      [
        "message-a",
        { content: "payment failed", status: "sent", localOnly: true },
      ],
    ]);
    expect(localStorage.getItem(key)).toBeNull();
    await view.unmount();
  });
});
