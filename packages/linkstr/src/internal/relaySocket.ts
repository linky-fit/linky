const TICK_MS = 1_000;
const PROBE_AFTER_MS = 2_000;
// A message shows only once it is complete, and 20 kbit/s take 10 s for 25 kB.
const ALLOWED_SILENCE_MS = 10_000;
const GIVE_UP_MEMORY_MS = 5 * 60_000;
const PROBE_ID = "linkstr-probe";
const PROBE = JSON.stringify([
  "REQ",
  PROBE_ID,
  { ids: ["0".repeat(64)], limit: 1 },
]);
const PROBE_END = JSON.stringify(["CLOSE", PROBE_ID]);

/**
 * A `WebSocket` class for one relay pool that notices a half-open connection:
 * every Nostr frame but CLOSE gets an answer, so a socket on which nothing at
 * all arrives after a send, nor after the probe that follows, is dead.
 * `onSilent` gets its url and must close it. Each time a relay is given up its
 * next socket may stay silent twice as long, so a message too large for a slow
 * link still gets through; a wakeup means another network and starts over.
 */
export const makeRelaySockets = (onSilent: (url: string) => void) => {
  const live = new Set<RelaySocket>();
  const givenUp = new Map<string, { times: number; at: number }>();
  const timesGivenUp = (url: string): number => {
    const last = givenUp.get(url);
    return last && Date.now() - last.at < GIVE_UP_MEMORY_MS ? last.times : 0;
  };

  class RelaySocket extends WebSocket {
    #silentMs = 0;
    #probing = false;
    #timer: ReturnType<typeof setInterval> | undefined;

    constructor(url: string | URL) {
      super(url);
      live.add(this);
      this.addEventListener("message", () => this.#heard());
      this.addEventListener("close", () => this.#forget());
    }

    override send(data: Parameters<WebSocket["send"]>[0]): void {
      super.send(data);
      const needsAnswer =
        typeof data !== "string" || !data.startsWith('["CLOSE"');
      if (needsAnswer) this.#listen();
    }

    override close(code?: number, reason?: string): void {
      this.#forget();
      super.close(code, reason);
    }

    probe(): void {
      if (this.#probing || this.readyState !== WebSocket.OPEN) return;
      this.#probing = true;
      this.send(PROBE);
    }

    #listen(): void {
      // nostr-tools may still send on a closed socket, whose url a new one has by then.
      if (!live.has(this)) return;
      this.#timer ??= setInterval(() => {
        // Counted in ticks because a suspended app or a busy thread runs none.
        this.#silentMs += TICK_MS;
        if (this.#silentMs >= PROBE_AFTER_MS) this.probe();
        const times = timesGivenUp(this.url);
        if (this.#silentMs < ALLOWED_SILENCE_MS * 2 ** times) return;
        givenUp.set(this.url, { times: times + 1, at: Date.now() });
        onSilent(this.url);
      }, TICK_MS);
    }

    #heard(): void {
      this.#stopListening();
      if (!this.#probing) return;
      this.#probing = false;
      if (this.readyState === WebSocket.OPEN) this.send(PROBE_END);
    }

    #stopListening(): void {
      clearInterval(this.#timer);
      this.#timer = undefined;
      this.#silentMs = 0;
    }

    #forget(): void {
      this.#stopListening();
      live.delete(this);
    }
  }

  return {
    RelaySocket,
    checkAfterWakeup: (): void => {
      givenUp.clear();
      live.forEach((socket) => socket.probe());
    },
  };
};
