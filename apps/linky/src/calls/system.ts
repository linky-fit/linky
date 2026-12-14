import { useSyncExternalStore } from "react";
import type {
  CallView,
  createVoiceCalls,
} from "@linky-fit/linky-core/lib/voiceCalls";

export type Session = {
  calls: ReturnType<typeof createVoiceCalls>;
  view: CallView;
};
let session: Session | null = null;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const showSystemCall: (session: Session | null, name: string) => void = (
  next,
) => {
  session = next;
  for (const listener of listeners) listener();
};
export const useBackgroundCall = (): Session | null => null;
export const useCallSession = () =>
  useSyncExternalStore(subscribe, () => session);
export const hasSystemCall = () => session !== null;
export const useCalling = () => useSyncExternalStore(subscribe, hasSystemCall);
export const chooseAudio = () => undefined;

export const androidCalls: {
  canShowFullScreen(): Promise<boolean>;
  settings(system: boolean): Promise<void>;
} | null = null;
