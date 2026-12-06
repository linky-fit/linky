import { OwnerId } from "@linky-fit/linksync";
import { OutboxJobId, Pubkey, UnixSeconds } from "@linky-fit/linkstr";
import { encodePaymentTelemetryRumor } from "../../../../packages/linkstr/src/paymentTelemetry/codec";
import {
  useAtomValue,
  type EnqueuePaymentTelemetryParams,
} from "@linky-fit/linkstr-react";
import { useAnonymousPaymentTelemetry } from "@linky-fit/linky-core/react/wallet/useAnonymousPaymentTelemetry";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { appOwnerIdAtom } from "@linky-fit/linky-core/state/session/store";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import type { LocalPaymentTelemetryEvent } from "@linky-fit/linky-core/types/appTypes";
import {
  LOCAL_PENDING_PAYMENT_TELEMETRY_LOCK_STORAGE_KEY_PREFIX,
  LOCAL_PENDING_PAYMENT_TELEMETRY_STORAGE_KEY_PREFIX,
} from "@linky-fit/linky-core/utils/constants";
import { Exit } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { localStorageKv } from "../platform/browserStorage.web";
import { paymentTelemetryLease } from "../platform/paymentTelemetryLease";

type EnqueuePaymentTelemetry = (
  params: EnqueuePaymentTelemetryParams,
) => Promise<Exit.Exit<OutboxJobId, { readonly _tag: string }>>;

const { enqueuePaymentTelemetry } = vi.hoisted(() => ({
  enqueuePaymentTelemetry: vi.fn<EnqueuePaymentTelemetry>(),
}));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ enqueuePaymentTelemetry }),
}));

const APP_OWNER_ID = OwnerId.orThrow("AQEBAQEBAQEBAQEBAQEBAQ");
const storageKey = `${LOCAL_PENDING_PAYMENT_TELEMETRY_STORAGE_KEY_PREFIX}.${APP_OWNER_ID}`;
const lockKey = `${LOCAL_PENDING_PAYMENT_TELEMETRY_LOCK_STORAGE_KEY_PREFIX}.${APP_OWNER_ID}`;
// The collector's key, which the Vite releases sent every report to.
const RECIPIENT =
  "370ccc4f6eab4693b782efd9df98693498e58e4ddb8c47e44ace95c966ad18d8";

const pendingEvent = (id: string): LocalPaymentTelemetryEvent => ({
  id,
  createdAtSec: 1_754_000_000,
  direction: "out",
  status: "ok",
  method: "lightning_invoice",
  phase: "complete",
  mint: null,
  amountBucket: "lte_100",
  feeBucket: null,
  errorCode: null,
  errorDetail: null,
  appHost: null,
  devicePlatform: null,
  appRuntime: null,
  appVersion: "26.9.0",
});

const readBuffer = (): ReadonlyArray<LocalPaymentTelemetryEvent> =>
  JSON.parse(localStorage.getItem(storageKey) ?? "[]");

const onlineAtom = Atom.make(true);

function Flush() {
  const online = useAtomValue(onlineAtom);
  useAnonymousPaymentTelemetry({ online, withLease: paymentTelemetryLease });
  return null;
}

const mount = async (online = true) => {
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts({ kv: localStorageKv })],
      [appOwnerIdAtom, AsyncResult.success(APP_OWNER_ID)],
      [onlineAtom, online],
    ],
  });
  await render(<Flush />, registry);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return registry;
};

const queue = (...events: ReadonlyArray<LocalPaymentTelemetryEvent>) =>
  localStorage.setItem(storageKey, JSON.stringify(events));

beforeEach(() => {
  vi.useFakeTimers();
  enqueuePaymentTelemetry.mockResolvedValue(
    Exit.succeed(OutboxJobId.make("job-1")),
  );
});

afterEach(() => {
  vi.useRealTimers();
  enqueuePaymentTelemetry.mockReset();
  localStorage.clear();
});

describe("useAnonymousPaymentTelemetry", () => {
  it("enqueues each pending event once, to the collector, and clears the queue", async () => {
    queue(pendingEvent("event-1"), pendingEvent("event-2"));
    await mount();

    expect(enqueuePaymentTelemetry).toHaveBeenCalledTimes(2);
    const [first, second] = enqueuePaymentTelemetry.mock.calls;
    expect(first?.[0].draft.id).toBe("event-1");
    expect(first?.[0].ref).toBe("telemetry:event-1");
    expect(first?.[0].recipient).toBe(RECIPIENT);
    expect(second?.[0].draft.id).toBe("event-2");
    expect(readBuffer()).toEqual([]);
  });

  it("keeps events the outbox did not accept", async () => {
    queue(pendingEvent("event-1"));
    enqueuePaymentTelemetry.mockResolvedValue(
      Exit.fail({ _tag: "RuntimeNotReady" }),
    );
    await mount();

    expect(enqueuePaymentTelemetry).toHaveBeenCalledTimes(1);
    expect(readBuffer().map((event) => event.id)).toEqual(["event-1"]);
  });

  it("hands ten events over per flush and the rest on the next one, 45 seconds later", async () => {
    queue(
      ...Array.from({ length: 12 }, (_, index) =>
        pendingEvent(`event-${index}`),
      ),
    );
    await mount();
    expect(enqueuePaymentTelemetry).toHaveBeenCalledTimes(10);
    expect(readBuffer()).toHaveLength(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(44_000);
    });
    expect(enqueuePaymentTelemetry).toHaveBeenCalledTimes(10);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(enqueuePaymentTelemetry).toHaveBeenCalledTimes(12);
    expect(readBuffer()).toEqual([]);
  });

  it("keeps an event a payment queued while the flush awaited the outbox", async () => {
    queue(pendingEvent("event-1"));
    enqueuePaymentTelemetry.mockImplementation(async () => {
      queue(pendingEvent("event-2"), ...readBuffer());
      return Exit.succeed(OutboxJobId.make("job-1"));
    });
    await mount();
    expect(readBuffer().map((event) => event.id)).toEqual(["event-2"]);
  });

  it("drops an event that can never be encoded", async () => {
    queue({ ...pendingEvent("event-1"), createdAtSec: -1 });
    await mount();
    expect(enqueuePaymentTelemetry).not.toHaveBeenCalled();
    expect(readBuffer()).toEqual([]);
  });

  it("flushes again when the device comes online", async () => {
    const registry = await mount(false);
    queue(pendingEvent("event-1"));
    await act(async () => {
      registry.set(onlineAtom, true);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(enqueuePaymentTelemetry).toHaveBeenCalledTimes(1);
  });

  it("leaves the queue alone while another tab holds its lease", async () => {
    queue(pendingEvent("event-1"));
    localStorage.setItem(
      lockKey,
      JSON.stringify({ owner: "other-tab", expiresAtMs: Date.now() + 60_000 }),
    );
    await mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000);
    });
    expect(enqueuePaymentTelemetry).not.toHaveBeenCalled();
    expect(readBuffer().map((event) => event.id)).toEqual(["event-1"]);
  });

  it("sends byte for byte what the Vite releases sent for the same queued event", async () => {
    queue(
      {
        id: "tel-0001-abcd",
        createdAtSec: 1_754_000_000,
        direction: "out",
        status: "error",
        method: "lightning_invoice",
        phase: "melt",
        paymentType: "lightning",
        mint: "https://mint.example",
        amountBucket: "lte_100",
        feeBucket: "lte_10",
        errorCode: "network",
        errorDetail: "fetch failed",
        appHost: "linky.fit",
        devicePlatform: "iphone",
        appRuntime: "pwa",
        appVersion: "26.12.1",
      },
      {
        id: "tel-0002",
        createdAtSec: 1_754_000_001,
        direction: "in",
        status: "ok",
        method: "cashu_receive",
        phase: "receive",
        mint: null,
        amountBucket: "lte_1000",
        feeBucket: null,
        errorCode: null,
        errorDetail: null,
        appVersion: "26.9.0",
      },
    );
    await mount();
    const rumors = enqueuePaymentTelemetry.mock.calls.map(([{ draft }]) => {
      const rumor = encodePaymentTelemetryRumor(
        draft,
        Pubkey.make("a".repeat(64)),
        Pubkey.make(RECIPIENT),
        UnixSeconds.make(1_754_000_100),
      );
      return { tags: rumor.tags, content: rumor.content, kind: rumor.kind };
    });
    // Recorded from the Vite release's useAnonymousPaymentTelemetry (080227f6c) for the same two events.
    expect(rumors.map((rumor) => JSON.stringify(rumor))).toEqual([
      '{"tags":[["p","370ccc4f6eab4693b782efd9df98693498e58e4ddb8c47e44ace95c966ad18d8"],["client","tel-0001-abcd"],["linky","payment_telemetry"]],"content":"{\\"v\\":1,\\"id\\":\\"tel-0001-abcd\\",\\"createdAtSec\\":1754000000,\\"direction\\":\\"out\\",\\"status\\":\\"error\\",\\"method\\":\\"lightning_invoice\\",\\"phase\\":\\"melt\\",\\"paymentType\\":\\"lightning\\",\\"mint\\":\\"https://mint.example\\",\\"amountBucket\\":\\"lte_100\\",\\"feeBucket\\":\\"lte_10\\",\\"errorCode\\":\\"network\\",\\"errorDetail\\":\\"fetch failed\\",\\"appHost\\":\\"linky.fit\\",\\"devicePlatform\\":\\"iphone\\",\\"appRuntime\\":\\"pwa\\",\\"appVersion\\":\\"26.12.1\\"}","kind":24134}',
      '{"tags":[["p","370ccc4f6eab4693b782efd9df98693498e58e4ddb8c47e44ace95c966ad18d8"],["client","tel-0002"],["linky","payment_telemetry"]],"content":"{\\"v\\":1,\\"id\\":\\"tel-0002\\",\\"createdAtSec\\":1754000001,\\"direction\\":\\"in\\",\\"status\\":\\"ok\\",\\"method\\":\\"cashu_receive\\",\\"phase\\":\\"receive\\",\\"paymentType\\":null,\\"mint\\":null,\\"amountBucket\\":\\"lte_1000\\",\\"feeBucket\\":null,\\"errorCode\\":null,\\"errorDetail\\":null,\\"appHost\\":null,\\"devicePlatform\\":null,\\"appRuntime\\":null,\\"appVersion\\":\\"26.9.0\\"}","kind":24134}',
    ]);
  });
});
