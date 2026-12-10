import { impactAsync, ImpactFeedbackStyle } from "expo-haptics";

/** A firm tap felt as something lifts under the finger, e.g. a long-pressed message. */
export const liftHaptic = (): void => {
  void impactAsync(ImpactFeedbackStyle.Medium);
};

/** A light tap felt when a right swipe crosses the threshold that arms a reply on release. */
export const replyArmHaptic = (): void => {
  void impactAsync(ImpactFeedbackStyle.Light);
};
