import { nip19, nip98 } from "nostr-tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSecretKey } from "../../testing/nostrKeys";
import { openNpubCashPush, type NpubCashPush } from "./npubCashPush";

const SOCKET_URL = "wss://npub.example/api/v2/ws/quote";

class FakeSocket {
  static latest: FakeSocket;
  onmessage: ((event: { readonly data: string }) => void) | null = null;
  readonly sent: string[] = [];
  open = true;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.latest = this;
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.open = false;
  }
}

describe("npub.cash payment push", () => {
  let push: NpubCashPush | undefined;

  const challenge = (url: string): FakeSocket => {
    vi.stubGlobal("WebSocket", FakeSocket);
    push = openNpubCashPush({
      nsec: nip19.nsecEncode(createSecretKey(1)),
      serverUrl: "https://npub.example",
      sweep: async () => true,
    });
    const socket = FakeSocket.latest;
    socket.onmessage?.({
      data: JSON.stringify({
        type: "challenge",
        payload: { url, method: "GET" },
      }),
    });
    return socket;
  };

  afterEach(() => {
    push?.close();
    vi.unstubAllGlobals();
  });

  it("signs in for the address of its own socket", async () => {
    const socket = challenge(SOCKET_URL);
    expect(socket.url).toBe(SOCKET_URL);
    await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
    const { type, payload } = JSON.parse(socket.sent[0] ?? "");
    expect(type).toBe("challenge-response");
    await expect(nip98.validateToken(payload, SOCKET_URL, "GET")).resolves.toBe(
      true,
    );
  });

  it.each([
    "https://npub.example/api/v2/user/mint",
    "wss://other.example/api/v2/ws/quote",
  ])("signs nothing for a challenge that names %s", async (url) => {
    const socket = challenge(url);
    await vi.waitFor(() => expect(socket.open).toBe(false));
    expect(socket.sent).toEqual([]);
  });
});
