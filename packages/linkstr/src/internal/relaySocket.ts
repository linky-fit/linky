const KEEPALIVE_MS = 29_000;
const LAST_LOOK_MS = 1_000;
const QUESTION_ID = "linkstr-alive";
const QUESTION = JSON.stringify([
  "REQ",
  QUESTION_ID,
  { ids: ["0".repeat(64)], limit: 1 },
]);
const QUESTION_END = JSON.stringify(["CLOSE", QUESTION_ID]);

/**
 * How long a connection may stay silent. A message is only visible once all of
 * it arrived: 35 s are enough for about 85 kB at 20 kbit/s, and a link that
 * opened slowly gets more.
 */
const patienceMs = (openedInMs: number): number =>
  Math.min(Math.max(20 * openedInMs, 35_000), 60_000);

/**
 * A `WebSocket` class for one relay pool that notices half-open connections, in
 * place of nostr-tools' ping. That ping also gives up when only its own answer is
 * late, so a slow link busy receiving loses the connection and starts over; here
 * any message counts as the answer. `onSilent` gets the url of a silent socket
 * and must close it.
 */
export const makeRelaySockets = (onSilent: (url: string) => void) => {
  const live = new Set<RelaySocket>();

  class RelaySocket extends WebSocket {
    #keepalive: ReturnType<typeof setInterval> | undefined;
    #waiting: ReturnType<typeof setTimeout> | undefined;
    #patienceMs = 0;

    constructor(url: string | URL) {
      super(url);
      const began = Date.now();
      this.addEventListener("open", () => {
        // nostr-tools drops a socket that is slow to connect without closing it,
        // and React Native on Android ignores a close before the open.
        if (!this.onopen) {
          this.close();
          return;
        }
        this.#patienceMs = patienceMs(Date.now() - began);
        live.add(this);
        this.#keepalive = setInterval(() => this.ask(), KEEPALIVE_MS);
      });
      this.addEventListener("message", () => this.#heard());
      this.addEventListener("close", () => this.#forget());
    }

    override close(code?: number, reason?: string): void {
      this.#forget();
      super.close(code, reason);
    }

    ask(): void {
      if (this.#waiting) return;
      this.send(QUESTION);
      // An app that was suspended or busy reads what arrived before the last look.
      this.#waiting = setTimeout(() => {
        this.#waiting = setTimeout(() => {
          this.#forget();
          onSilent(this.url);
        }, LAST_LOOK_MS);
      }, this.#patienceMs - LAST_LOOK_MS);
    }

    #heard(): void {
      if (!this.#waiting) return;
      clearTimeout(this.#waiting);
      this.#waiting = undefined;
      this.send(QUESTION_END);
    }

    #forget(): void {
      clearInterval(this.#keepalive);
      clearTimeout(this.#waiting);
      this.#waiting = undefined;
      live.delete(this);
    }
  }

  return {
    RelaySocket,
    askAll: (): void => live.forEach((socket) => socket.ask()),
  };
};
