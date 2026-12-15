/** Ms after `PinConversation` mounts, in time order as `useFlow` plays them; the last animation settles by 4.7 s, leaving the pinned list in view until 6 s. */
export const pinConversationCues = {
  touch: 900,
  drag: 1000,
  pull: 1500,
  armed: 1950,
  release: 2400,
  pinned: 2900,
  message: 4300,
};
