import { afterEach, beforeEach, expect, it } from "bun:test";
import { derivePubkey, NostrSecretKey } from "@linky-fit/linkstr";

import {
  MAX_CONCURRENT_REMINDERS,
  ReminderDispatcher,
} from "./reminderDispatcher";
import { PushStorage } from "./storage";
import { createStoragePath, removeStoragePath } from "./testSupport";

const nowMs = 1_700_000_000_000;
const people = Array.from({ length: 30 }, (_, index) => {
  const pubkey = derivePubkey(
    NostrSecretKey.make(new Uint8Array(32).fill(index + 1)),
  );
  return { pubkey, token: `token-${index}` };
});
const tokens = people.map(({ token }) => token);

let storagePath: string;
let storage: PushStorage;

beforeEach(() => {
  storagePath = createStoragePath("linky-push-reminders-");
  storage = new PushStorage(storagePath);
  people.forEach(({ pubkey, token }, index) => {
    storage.registerNativeSubscription({
      cleanupLegacySubscriptions: false,
      installationId: null,
      device: { platform: "expo", token, dataOnly: false },
      recipientPubkeys: [pubkey],
      consumedChallengeNonces: [],
      maxPubkeysPerSubscription: 8,
      maxSubscriptionsPerPubkey: 16,
      nowMs,
    });
    replaceReminders(pubkey, [nowMs / 1000 + index + 1]);
  });
});

afterEach(() => {
  storage.close();
  removeStoragePath(storagePath);
});

function replaceReminders(pubkey: string, notifyAtSecs: number[]): void {
  storage.replaceReminders({
    pubkey,
    notifyAtSecs,
    consumedChallengeNonces: [],
    maxRemindersPerPubkey: 32,
    nowMs,
  });
}

/** A push service that answers each device with `answer` and records who was sent to. */
function startDispatch(
  pushStorage: PushStorage,
  answer: (token: string) => Promise<void>,
) {
  const sentTo: string[] = [];
  let inFlight = 0;
  const load = { max: 0 };
  const dispatcher = new ReminderDispatcher({
    storage: pushStorage,
    pushDelivery: {
      deliverWeb: () => Promise.reject(new Error("no web devices here")),
      deliverNative: async ({ token }) => {
        sentTo.push(token);
        inFlight += 1;
        load.max = Math.max(load.max, inFlight);
        await answer(token).finally(() => {
          inFlight -= 1;
        });
      },
    },
  });
  const pass = dispatcher.dispatch(nowMs + 60_000);
  return { dispatcher, load, pass, sentTo };
}

it("sends every reminder once while one device hangs and others are refused", async () => {
  const hanging = Promise.withResolvers<void>();
  const { dispatcher, load, pass, sentTo } = startDispatch(
    storage,
    async (token) => {
      if (token === "token-0") return hanging.promise;
      if (token === "token-1") throw new Error("Expo push failed: http_429");
      if (token === "token-2") throw new Error("Expo push failed: http_503");
    },
  );
  await Bun.sleep(0);
  expect(sentTo.toSorted()).toEqual(tokens.toSorted());
  const later = people[3]!;
  replaceReminders(later.pubkey, [nowMs / 1000 + 75]);
  await dispatcher.dispatch(nowMs + 75_000);
  expect(sentTo.slice(people.length)).toEqual([later.token]);
  hanging.resolve();

  expect(await pass).toBe(people.length);
  expect(await dispatcher.dispatch(nowMs + 90_000)).toBe(0);
  expect(load.max).toBe(MAX_CONCURRENT_REMINDERS);
});

it("leaves reminders not yet sent to the next start when the server dies in the middle", async () => {
  const beforeCrash = startDispatch(storage, () => new Promise(() => {}));
  expect(beforeCrash.sentTo).toHaveLength(MAX_CONCURRENT_REMINDERS);

  const restarted = new PushStorage(storagePath);
  try {
    const afterCrash = startDispatch(restarted, () => Promise.resolve());
    await afterCrash.pass;
    expect([...beforeCrash.sentTo, ...afterCrash.sentTo].toSorted()).toEqual(
      tokens.toSorted(),
    );
  } finally {
    restarted.close();
  }
});

it("skips devices and reminders removed while others are being sent", async () => {
  const answers = Promise.withResolvers<void>();
  const { pass, sentTo } = startDispatch(storage, () => answers.promise);
  const [unregistered, rescheduled] = people.slice(-2);
  if (!unregistered || !rescheduled) throw new Error("not enough people");
  storage.unregisterNativeSubscriptionPubkeys({
    token: unregistered.token,
    recipientPubkeys: [unregistered.pubkey],
    consumedChallengeNonces: [],
    nowMs,
  });
  replaceReminders(rescheduled.pubkey, [nowMs / 1000 + 3600]);
  answers.resolve();
  await pass;

  expect(sentTo.toSorted()).toEqual(tokens.slice(0, -2).toSorted());
  expect(storage.getReminders(rescheduled.pubkey)).toEqual([
    nowMs / 1000 + 3600,
  ]);
});
