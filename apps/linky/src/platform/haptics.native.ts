import { impactAsync, ImpactFeedbackStyle, selectionAsync } from "expo-haptics";

/** A firm tap felt as something lifts under the finger, e.g. a long-pressed message. */
export const liftHaptic = (): void => {
  void impactAsync(ImpactFeedbackStyle.Medium);
};

/** A tick felt as a held finger slides onto another choice, e.g. an emoji of a lifted message's menu. */
export const selectionHaptic = (): void => {
  void selectionAsync();
};

/** A light tap felt when a right swipe crosses the threshold that arms a reply on release. */
export const replyArmHaptic = (): void => {
  void impactAsync(ImpactFeedbackStyle.Light);
};
