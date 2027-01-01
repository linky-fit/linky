import { linkstrConfigAtom, scheduleTask } from "@linky-fit/linkstr-react";
import {
  BASIC_SIGNER_PERMISSIONS,
  NostrTransport,
  parseNostrConnectUri,
  RelayUrl,
} from "@linky-fit/linkstr";
import { linkstrCommands } from "@linky-fit/linkstr-react";
import {
  makeIdentity,
  relayBus,
  RelayBusPool,
} from "@linky-fit/linkstr/testing";
import { createLinkyStore, ShardDbError } from "@linky-fit/linksync";
import { Effect, Layer } from "effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import {
  BunkerSigner,
  createNostrConnectURI,
  parseBunkerInput,
} from "nostr-tools/nip46";
import { afterEach, expect, it, vi } from "vitest";
import { signedInSession, testPlatformPorts } from "../../testing/appRegistry";
import { makeTestLinkyStore } from "../../testing/linkyStore";
import { sleep } from "../../utils/time";
import { platformAtom } from "../platform";
import { externalSignerAtom, sessionAtom } from "../session/session";
import { linkyStoreAtom } from "../session/store";
import {
  answerSignerPrompt,
  authorizeSignerRequest,
  signerPromptsAtom,
} from "./prompts";
import {
  appConnectionRequestAtom,
  connectedAppsServerAtom,
  openPairingAtom,
} from "./server";
import {
  addConnectedApp,
  connectedAppsAtom,
  removeConnectedApp,
} from "./store";

const user = makeIdentity();
const relay = RelayUrl.make("wss://relay.test");
/** By then Linky listens on the fake relay, which like a real one keeps no requests. */
const SUBSCRIBED_MS = 50;
const event = (kind: number, content = "") => ({
  kind,
  content,
  tags: [],
  created_at: Math.floor(Date.now() / 1000),
});

afterEach(() => vi.useRealTimers());

/** What the user's devices share: the synced account and the relay. */
const makeAccount = () => {
  const { appOwner, db, store } = makeTestLinkyStore();
  const slowDb: typeof db = {
    ...db,
    // Evolu answers later too, from a worker.
    mutate: (mutations) => Effect.delay(db.mutate(mutations), "5 millis"),
    readTable: (table) => Effect.delay(db.readTable(table), "5 millis"),
  };
  return { appOwner, bus: relayBus(), db: slowDb, store };
};

/** One device of the account, signed in and serving its connected apps. */
const openLinky = ({ appOwner, bus, db } = makeAccount()) => {
  const registry = AtomRegistry.make({
    scheduleTask,
    defaultIdleTTL: 400,
    initialValues: [
      Atom.initialValue(platformAtom, testPlatformPorts()),
      Atom.initialValue(
        sessionAtom,
        signedInSession({ nsec: nip19.nsecEncode(user.secretKey) }),
      ),
      Atom.initialValue(
        linkyStoreAtom,
        AsyncResult.success(createLinkyStore(db, appOwner)),
      ),
    ],
  });
  registry.mount(connectedAppsServerAtom);
  registry.set(linkstrConfigAtom, {
    secretKey: user.secretKey,
    readRelays: [relay],
    writeRelays: [relay],
    dmRelays: [relay],
    transport: Layer.succeed(NostrTransport, bus),
  });
  return {
    registry,
    bus,
    apps: () => registry.get(connectedAppsAtom),
    prompts: () => registry.get(signerPromptsAtom),
    prompt: () =>
      vi.waitFor(() => {
        const [first] = registry.get(signerPromptsAtom);
        if (first === undefined) throw new Error("nothing to answer");
        return first;
      }),
  };
};
type Linky = ReturnType<typeof openLinky>;

/** The user approves the `nostrconnect://` link nostr-tools' client shows. */
const connectApp = async ({ registry, bus }: Linky, id = "app") => {
  const clientKey = generateSecretKey();
  const uri = createNostrConnectURI({
    clientPubkey: getPublicKey(clientKey),
    relays: [relay],
    secret: "s3cret",
    name: "Client",
  });
  const link = parseNostrConnectUri(uri);
  if (link === null) throw new Error("fixture URI did not parse");
  const opening = BunkerSigner.fromURI(clientKey, uri, {
    pool: new RelayBusPool(bus),
  });
  registry.set(appConnectionRequestAtom, {
    id,
    link,
    relays: link.relays,
    phase: "sending",
  });
  return opening;
};

it("signs basic events for an approved link at once and asks about the rest", async () => {
  const linky = openLinky();
  const app = await connectApp(linky);
  expect(linky.registry.get(appConnectionRequestAtom)?.phase).toBe("connected");
  expect(await app.getPublicKey()).toBe(user.pubkey);
  expect((await app.signEvent(event(1, "hi"))).pubkey).toBe(user.pubkey);

  const once = app.signEvent(event(30023));
  await answerSignerPrompt(linky.registry, await linky.prompt(), "once");
  expect((await once).kind).toBe(30023);

  const rejected = app.signEvent(event(30023));
  await answerSignerPrompt(linky.registry, await linky.prompt(), "reject");
  await expect(rejected).rejects.toBeDefined();
  expect(linky.apps()?.[0]?.permissions).toEqual(BASIC_SIGNER_PERMISSIONS);
});

it("answers an app on every device of the user until it logs out", async () => {
  const account = makeAccount();
  const phone = openLinky(account);
  const desktop = openLinky(account);
  const app = await connectApp(phone);
  await sleep(SUBSCRIBED_MS);

  const signed = app.signEvent(event(30023));
  await phone.prompt();
  await answerSignerPrompt(desktop.registry, await desktop.prompt(), "once");
  expect((await signed).pubkey).toBe(user.pubkey);
  await vi.waitFor(() => expect(phone.prompts()).toEqual([]));

  const rejected = app.signEvent(event(30023));
  await desktop.prompt();
  await answerSignerPrompt(phone.registry, await phone.prompt(), "reject");
  await expect(rejected).rejects.toBe("rejected by the user");
  await vi.waitFor(() => expect(desktop.prompts()).toEqual([]));

  phone.registry.dispose();
  await app.ping();
  const stored = await Effect.runPromise(account.store.rows("meta", "setting"));
  expect(JSON.stringify(stored)).not.toContain("s3cret");
  await app.logout();
  await vi.waitFor(() => expect(desktop.apps()).toEqual([]));
});

it("connects the app a bunker:// link is pasted into and stops answering it once any device disconnects it", async () => {
  const account = makeAccount();
  const linky = openLinky(account);
  const other = openLinky(account);
  const pairing = await linkstrCommands(linky.registry).createSignerPairing([
    relay,
  ]);
  if (pairing._tag === "Failure") throw new Error("no pairing");
  linky.registry.set(openPairingAtom, pairing.value);
  await sleep(SUBSCRIBED_MS);
  const pointer = await parseBunkerInput(pairing.value.uri);
  if (pointer === null) throw new Error("bunker URI did not parse");
  const app = BunkerSigner.fromBunker(generateSecretKey(), pointer, {
    pool: new RelayBusPool(linky.bus),
  });
  await app.connect();
  expect(await app.getPublicKey()).toBe(user.pubkey);
  expect(linky.registry.get(openPairingAtom)).toBeNull();

  const waiting = vi.fn();
  app.signEvent(event(30023)).then(waiting, waiting);
  const { appId } = await linky.prompt();
  await removeConnectedApp(other.registry, appId, "user");
  await vi.waitFor(() => expect(linky.prompts()).toEqual([]));
  expect(linky.apps()).toEqual([]);
  const answered = vi.fn();
  app.ping().then(answered, answered);
  await sleep(SUBSCRIBED_MS);
  expect(answered).not.toHaveBeenCalled();
  expect(waiting).not.toHaveBeenCalled();
});

it("finishes connecting when the relays change before the app is greeted", async () => {
  const account = makeAccount();
  const linky = openLinky(account);
  vi.spyOn(account.bus, "publish").mockImplementationOnce(() => {
    linky.registry.update(
      linkstrConfigAtom,
      (config) => config && { ...config },
    );
    return Effect.never;
  });
  const app = await connectApp(linky);
  expect(await app.getPublicKey()).toBe(user.pubkey);
  expect(linky.registry.get(appConnectionRequestAtom)?.phase).toBe("connected");
  expect(linky.apps()).toHaveLength(1);
});

it("keeps no app the user gave up on while it was being stored", async () => {
  const account = makeAccount();
  const linky = openLinky(account);
  const { mutate } = account.db;
  const write = vi.spyOn(account.db, "mutate").mockImplementation((change) => {
    linky.registry.set(appConnectionRequestAtom, null);
    return mutate(change);
  });
  void connectApp(linky).catch(() => {});
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(linky.apps()).toEqual([]));
});

it("serves nothing for an identity whose key an external signer holds", async () => {
  const account = makeAccount();
  await connectApp(openLinky(account));
  const external = openLinky(account);
  await vi.waitFor(() => expect(external.apps()).toHaveLength(1));
  external.registry.set(externalSignerAtom, {
    signEvent: vi.fn(),
    encrypt: vi.fn(),
    decrypt: vi.fn(),
    pubkey: user.pubkey,
    connectedAtSec: 0,
  });
  expect(external.apps()).toEqual([]);
});

it("connects and allows nothing the device could not store", async () => {
  const account = makeAccount();
  const linky = openLinky(account);
  await connectApp(linky);
  const before = linky.apps();
  vi.spyOn(account.db, "mutate").mockReturnValue(
    Effect.fail(new ShardDbError({ table: "setting", message: "full" })),
  );

  const decision = authorizeSignerRequest(
    linky.registry,
    "app",
    { method: "nip44_decrypt", peer: makeIdentity().pubkey, text: "" },
    new AbortController().signal,
  );
  expect(
    await answerSignerPrompt(linky.registry, await linky.prompt(), "always"),
  ).toBe(false);
  expect(await decision).toBe("allow");
  expect(linky.apps()).toEqual(before);

  void connectApp(linky, "second").catch(() => {});
  await vi.waitFor(() =>
    expect(linky.registry.get(appConnectionRequestAtom)?.phase).toBe(
      "notSaved",
    ),
  );
  expect(linky.apps()).toEqual(before);
});

it("applies an answer to the waiting requests it covers and to no other app", async () => {
  const { apps, prompts, registry } = openLinky();
  for (const id of ["a", "b"])
    await addConnectedApp(registry, {
      id,
      clientPubkey: makeIdentity().pubkey,
      relays: [relay],
      name: id,
      url: null,
      permissions: [],
      connectedAtSec: 0,
    });
  const ask = (id: string, kind: number) =>
    authorizeSignerRequest(
      registry,
      id,
      {
        method: "sign_event",
        template: { ...event(kind), created_at: Object(0) },
      },
      new AbortController().signal,
    );
  const answerFirst = async (answer: "always" | "reject" | "disconnect") => {
    const [first] = prompts();
    if (first)
      await answerSignerPrompt(registry, first, answer, [
        "sign_event:1",
        "sign_event:6",
      ]);
  };

  const requests = [ask("a", 1), ask("a", 6), ask("a", 3), ask("b", 1)];
  await answerFirst("always");
  expect(await Promise.all(requests.slice(0, 2))).toEqual(["allow", "allow"]);
  expect(await ask("a", 1)).toBe("allow");
  expect(apps()?.[0]?.permissions).toEqual(["sign_event:1", "sign_event:6"]);
  await answerFirst("disconnect");
  expect(await requests[2]).toBe("refuse");
  expect(await ask("a", 1)).toBe("ignore");
  await answerFirst("reject");
  expect(await requests[3]).toBe("refuse");

  vi.useFakeTimers();
  const unanswered = ask("b", 1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await unanswered).toBe("ignore");
  expect(prompts()).toEqual([]);
});
