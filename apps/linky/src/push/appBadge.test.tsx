import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act, useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { setTestRouteFocused } from "../../test/route";
import { useLocalReadCursor } from "../chat/localReadCursor";
import { contactPeers, unreadContacts } from "./unreadBadge";
import { setAppBadge } from "./appBadge";

const me = makeIdentity().pubkey;
const peer = makeIdentity().pubkey;
const other = makeIdentity().pubkey;

afterEach(() => {
  delete window.linkyDesktop;
  vi.unstubAllGlobals();
});

it("counts a peer once through reassignment, skipping deleted, blocked, missing and keyless contacts", () => {
  const saved = { id: "saved", npub: encodeNpub(peer) };
  const unread = new Map([
    ["saved", 4],
    ["unknown", 5],
    ["deleted", 2],
    ["missing", 2],
    ["keyless", 2],
  ]);
  const contacts = [
    saved,
    { ...saved, id: "unknown" },
    { id: "deleted", npub: encodeNpub(other), archivedAtSec: 3 },
    { id: "keyless", npub: null },
  ];
  const peers = (blocked: Pubkey[]) =>
    contactPeers(unreadContacts(contacts, unread, blocked));
  expect(peers([])).toEqual([peer]);
  expect(peers([peer])).toEqual([]);
});

it("advances a device-local cursor only when the latest message is on screen in the focused conversation", async () => {
  let observe: (keys: readonly string[]) => void = () => {};
  let seen = 0;
  function Screen() {
    const cursor = useLocalReadCursor("group", "latest", 23);
    useEffect(() => {
      observe = cursor.observe;
      seen = cursor.seen;
    }, [cursor]);
    return null;
  }
  const registry = makeTestAppRegistry();
  await render(<Screen />, registry);
  await act(async () => observe(["older"]));
  expect(seen).toBe(0);
  await act(async () => setTestRouteFocused(false));
  await act(async () => observe(["latest"]));
  expect(seen).toBe(0);
  await act(async () => setTestRouteFocused(true));
  expect(seen).toBe(23);
});

it("updates the Dock through the preload and tolerates older desktop versions", async () => {
  const setBadge = vi.fn();
  window.linkyDesktop = { notify: vi.fn(), setBadge };
  await setAppBadge({
    recipientPubkey: me,
    peers: [peer, other],
    groups: 1,
    payments: 2,
  });
  await setAppBadge(null);
  expect(setBadge.mock.calls).toEqual([[5], [0]]);
  window.linkyDesktop = { notify: vi.fn() };
  await setAppBadge(null);
});

it("sets and clears an installed web app badge and tolerates denied permissions", async () => {
  const set = vi.fn().mockRejectedValue(new Error("denied"));
  const clear = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { setAppBadge: set, clearAppBadge: clear });
  await setAppBadge({ recipientPubkey: me, peers: [peer], groups: 0 });
  await setAppBadge({ recipientPubkey: me, peers: [], groups: 0 });
  expect(set).toHaveBeenCalledWith(1);
  expect(clear).toHaveBeenCalledOnce();
});
