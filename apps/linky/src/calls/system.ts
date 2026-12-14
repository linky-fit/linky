import type {
  CallView,
  createVoiceCalls,
} from "@linky-fit/linky-core/lib/voiceCalls";

export type Session = {
  calls: ReturnType<typeof createVoiceCalls>;
  view: CallView;
};
export const showSystemCall: (
  session: Session | null,
  name: string,
) => void = () => {};
export const useBackgroundCall = (): Session | null => null;
export const useCalling = () => false;
export const hasSystemCall = () => false;
export const chooseAudio = () => undefined;
