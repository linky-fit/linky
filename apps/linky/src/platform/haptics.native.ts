import { impactAsync, ImpactFeedbackStyle } from "expo-haptics";

/** A firm tap felt as something lifts under the finger, e.g. a long-pressed message. */
export const liftHaptic = (): void => {
  void impactAsync(ImpactFeedbackStyle.Medium);
};
