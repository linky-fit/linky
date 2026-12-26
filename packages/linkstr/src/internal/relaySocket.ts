const KEEPALIVE_MS = 29_000;
const ANSWER_WITHIN_MS = 20_000;
const ANSWER_AFTER_WAKEUP_WITHIN_MS = 10_000;
const LAST_LOOK_MS = 1_000;
const PATIENT_FOR_MS = 5 * 60_000;
const QUESTION_ID = "linkstr-alive";
const QUESTION = JSON.stringify([
  "REQ",
  QUESTION_ID,
  { ids: ["0".repeat(64)], limit: 1 },
]);
const QUESTION_END = JSON.stringify(["CLOSE", QUESTION_ID]);

/**
 * A `WebSocket` class for one relay pool that notices half-open connections, in
 * place of nostr-tools' ping. That one gives up when its own answer takes 20 s,
 * so a slow link that is busy receiving loses the connection and starts over,
 * forever. Here any message counts as the answer. `onSilent` gets the url of a
 * silent socket and must close it.
 *
 * After a wakeup the relay gets only half the time. A slow link can need more,
 * so a relay closed that fast has the usual time at the next wakeups.
 */
export const makeRelaySockets = (onSilent: (url: string) => void) => {
  const live = new Set<RelaySocket>();
  const closedFastAt = new Map<string, number>();

  class RelaySocket extends WebSocket {
    #keepalive: ReturnType<typeof setInterval> | undefined;
    #waiting: ReturnType<typeof setTimeout> | undefined;

    constructor(url: string | URL) {
      super(url);
      this.addEventListener("open", () => {
        live.add(this);
        this.#keepalive = setInterval(() => {
          if (!this.#waiting) this.ask(ANSWER_WITHIN_MS);
        }, KEEPALIVE_MS);
      });
      this.addEventListener("message", () => this.#heard());
      this.addEventListener("close", () => this.#forget());
    }

    override close(code?: number, reason?: string): void {
      this.#forget();
      super.close(code, reason);
    }

    ask(withinMs: number): void {
      clearTimeout(this.#waiting);
      this.send(QUESTION);
      // An app that was suspended or busy reads what arrived before the last look.
      this.#waiting = setTimeout(() => {
        this.#waiting = setTimeout(() => {
          this.#forget();
          if (withinMs < ANSWER_WITHIN_MS)
            closedFastAt.set(this.url, Date.now());
          onSilent(this.url);
        }, LAST_LOOK_MS);
      }, withinMs - LAST_LOOK_MS);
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
    checkAfterWakeup: (): void =>
      live.forEach((socket) => {
        const closedFast = closedFastAt.get(socket.url) ?? -Infinity;
        socket.ask(
          Date.now() - closedFast < PATIENT_FOR_MS
            ? ANSWER_WITHIN_MS
            : ANSWER_AFTER_WAKEUP_WITHIN_MS,
        );
      }),
  };
};
