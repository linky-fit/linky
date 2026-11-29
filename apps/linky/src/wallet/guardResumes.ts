import type {
  CashuTopupHandle,
  LinkshuCommands,
} from "@linky-fit/linky-core/state/linkshu/commands";
import { Result } from "effect";

export type GuardedCommands = Pick<
  LinkshuCommands,
  | "resumePendingCashuAutoswapClaims"
  | "resumePendingCashuTopups"
  | "startCashuTopup"
>;

export interface ResumeGuard {
  readonly commands: GuardedCommands;
  /** Follow-up resumes run only while ready; the owner sets false when it leaves. */
  readonly setReady: (ready: boolean) => void;
}

/**
 * `run` while nothing tracked is in flight. Requests made while something is
 * in flight share one follow-up `run`, started once all of it has ended.
 */
const makeLane = <A>(
  run: () => Promise<ReadonlyArray<A>>,
  isReady: () => boolean,
) => {
  let inFlight = 0;
  let followUp: {
    readonly promise: Promise<ReadonlyArray<A>>;
    readonly start: () => void;
  } | null = null;
  const track = <T>(work: Promise<T>): Promise<T> => {
    inFlight += 1;
    const release = () => {
      inFlight -= 1;
      if (inFlight > 0 || followUp === null) return;
      const { start } = followUp;
      followUp = null;
      start();
    };
    work.then(release, release);
    return work;
  };
  const request = (): Promise<ReadonlyArray<A>> => {
    if (inFlight === 0) return track(run());
    if (followUp !== null) return followUp.promise;
    let start = () => {};
    const promise = new Promise<ReadonlyArray<A>>((resolve, reject) => {
      start = () => {
        if (isReady()) track(run()).then(resolve, reject);
        else resolve([]);
      };
    });
    followUp = { promise, start };
    return promise;
  };
  return { track, request };
};

/**
 * The resumes the app runs each time it comes back to the foreground, made
 * safe to run while earlier work still goes on. linkshu starts a watcher for
 * every pending topup on each resume, and two watchers of one quote race to
 * mint it, so a topup resume waits until every start, resume and watcher
 * before it has ended. One autoswap resume runs at a time.
 */
export const guardResumes = ({
  resumePendingCashuAutoswapClaims,
  resumePendingCashuTopups,
  startCashuTopup,
}: GuardedCommands): ResumeGuard => {
  let ready = false;
  const isReady = () => ready;
  const watch = (handle: CashuTopupHandle) => {
    topups.track(handle.completion);
    return handle;
  };
  const topups = makeLane(
    () => resumePendingCashuTopups().then((handles) => handles.map(watch)),
    isReady,
  );
  const autoswaps = makeLane(resumePendingCashuAutoswapClaims, isReady);

  return {
    setReady: (next) => {
      ready = next;
    },
    commands: {
      startCashuTopup: (args) =>
        topups.track(
          startCashuTopup(args).then((outcome) => {
            if (Result.isSuccess(outcome)) watch(outcome.success);
            return outcome;
          }),
        ),
      resumePendingCashuTopups: topups.request,
      resumePendingCashuAutoswapClaims: autoswaps.request,
    },
  };
};
