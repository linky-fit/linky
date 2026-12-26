import type { Event, Filter } from "nostr-tools";
import { SimplePool } from "nostr-tools/pool";
import recommendedRelays from "../public/recommended-relays.json" with { type: "json" };

const RELAY_TIMEOUT_MS = 2500;
const LAST_RELAY_GRACE_MS = 500;

/**
 * The newest event for each filter on Linky's default relays. Once all but one
 * relay have answered and `isEnough` accepts what they sent, the last one gets
 * only a short grace. An answer without it is not `complete`: that relay may hold
 * newer events, so don't cache it for long.
 */
export const fetchNewestEvents = async (
  filters: Filter[],
  isEnough: (events: (Event | null)[]) => boolean,
): Promise<{ events: (Event | null)[]; complete: boolean }> => {
  const relays = recommendedRelays.nostr;
  const events = filters.map((): Event | null => null);
  const pool = new SimplePool();
  let answered = 0;
  let grace: ReturnType<typeof setTimeout> | undefined;

  const askRelay = (relay: string) =>
    Promise.all(
      filters.map(async (filter, index) => {
        const event = await pool.get(
          [relay],
          { ...filter },
          { maxWait: RELAY_TIMEOUT_MS },
        );
        const newest = events[index];
        if (event && (!newest || event.created_at > newest.created_at)) {
          events[index] = event;
        }
      }),
    );

  try {
    await new Promise<void>((resolve, reject) => {
      for (const relay of relays) {
        askRelay(relay).then(() => {
          answered += 1;
          if (answered === relays.length) resolve();
          else if (answered === relays.length - 1 && isEnough(events)) {
            grace = setTimeout(resolve, LAST_RELAY_GRACE_MS);
          }
        }, reject);
      }
    });
    return { events: [...events], complete: answered === relays.length };
  } finally {
    clearTimeout(grace);
    pool.destroy();
  }
};
