// The web pads the edges `SafeAreaEdges` marks in CSS, so it has no numbers to give.
export const useScreenInsets = (): { top: number; bottom: number } => ({
  top: 0,
  bottom: 0,
});
