import { linkstrConfigAtom } from "@linky-fit/linkstr-react";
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
import { Layer } from "effect";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import {
  BunkerSigner,
  createNostrConnectURI,
  parseBunkerInput,
} from "nostr-tools/nip46";
import { afterEach, expect, it, vi } from "vitest";
import { connectedAppsKey } from "../../lib/connectedApps";
import {
  makeTestAppRegistry,
  memoryKvPorts,
  signedInSession,
} from "../../testing/appRegistry";
import { sleep } from "../../utils/time";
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

/** A signed-in Linky serving its connected apps over a relay it shares with them. */
const openLinky = (items: Record<string, string> = {}, bus = relayBus()) => {
  const memory = memoryKvPorts(items);
  const registry = makeTestAppRegistry({
    ports: memory.ports,
    session: signedInSession({ nsec: nip19.nsecEncode(user.secretKey) }),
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
    refuseWrites: () =>
      vi.spyOn(memory.ports.kv, "trySetItem").mockReturnValue(false),
    stored: () => Object.fromEntries(memory.items),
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
  answerSignerPrompt(linky.registry, await linky.prompt(), "once");
  expect((await once).kind).toBe(30023);

  const rejected = app.signEvent(event(30023));
  answerSignerPrompt(linky.registry, await linky.prompt(), "reject");
  await expect(rejected).rejects.toBeDefined();
  expect(linky.registry.get(connectedAppsAtom)[0]?.permissions).toEqual(
    BASIC_SIGNER_PERMISSIONS,
  );
});

it("keeps an app connected after a restart until it logs out", async () => {
  const before = openLinky();
  const app = await connectApp(before);
  const stored = before.stored();
  before.registry.dispose();

  const after = openLinky(stored, before.bus);
  await sleep(SUBSCRIBED_MS);
  await app.ping();
  expect(JSON.stringify(stored)).not.toContain("s3cret");
  await app.logout();
  await vi.waitFor(() =>
    expect(after.registry.get(connectedAppsAtom)).toEqual([]),
  );
});

it("connects the app a bunker:// link is pasted into and stops answering it once disconnected", async () => {
  const linky = openLinky();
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
  removeConnectedApp(linky.registry, appId, "user");
  await vi.waitFor(() => expect(linky.prompts()).toEqual([]));
  const answered = vi.fn();
  app.ping().then(answered, answered);
  await sleep(SUBSCRIBED_MS);
  expect(answered).not.toHaveBeenCalled();
});

it("connects and allows nothing the device could not store", async () => {
  const linky = openLinky();
  await connectApp(linky);
  const before = linky.registry.get(connectedAppsAtom);
  linky.refuseWrites();

  void authorizeSignerRequest(linky.registry, "app", {
    method: "nip44_decrypt",
    peer: makeIdentity().pubkey,
    text: "",
  });
  expect(
    answerSignerPrompt(linky.registry, await linky.prompt(), "always"),
  ).toBe(false);
  expect(linky.registry.get(connectedAppsAtom)).toEqual(before);

  void connectApp(linky, "second").catch(() => {});
  await vi.waitFor(() =>
    expect(linky.registry.get(appConnectionRequestAtom)?.phase).toBe(
      "notSaved",
    ),
  );
  expect(linky.registry.get(connectedAppsAtom)).toEqual(before);
});

it("applies an answer to the waiting requests it covers and to no other app", async () => {
  const { items, ports } = memoryKvPorts();
  const registry = makeTestAppRegistry({
    ports,
    session: signedInSession({ nsec: nip19.nsecEncode(user.secretKey) }),
  });
  for (const id of ["a", "b"])
    addConnectedApp(registry, {
      id,
      clientPubkey: makeIdentity().pubkey,
      relays: [relay],
      name: id,
      url: null,
      permissions: [],
      connectedAtSec: 0,
    });
  const ask = (id: string, kind: number) =>
    authorizeSignerRequest(registry, id, {
      method: "sign_event",
      template: { ...event(kind), created_at: Object(0) },
    });
  const answerFirst = (answer: "always" | "reject" | "disconnect") => {
    const [first] = registry.get(signerPromptsAtom);
    if (first) answerSignerPrompt(registry, first, answer);
  };

  const requests = [ask("a", 1), ask("a", 1), ask("a", 3), ask("b", 1)];
  answerFirst("always");
  expect(await Promise.all(requests.slice(0, 2))).toEqual([true, true]);
  expect(await ask("a", 1)).toBe(true);
  expect(items.get(connectedAppsKey(user.pubkey))).toContain("sign_event:1");
  answerFirst("disconnect");
  expect(await requests[2]).toBe(false);
  expect(await ask("a", 1)).toBe(false);
  answerFirst("reject");
  expect(await requests[3]).toBe(false);

  vi.useFakeTimers();
  const unanswered = ask("b", 1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await unanswered).toBe(false);
  expect(registry.get(signerPromptsAtom)).toEqual([]);
});
