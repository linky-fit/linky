/**
 * iOS 26 blurs the top of an installed web app unless a fixed, full-width box
 * at the top edge declares a background colour, which WebKit then fills the
 * status bar with. `background-clip: text` keeps this box from painting.
 */
export function TopEdgeColor({ color }: { readonly color: string }) {
  return (
    <div
      aria-hidden
      data-testid="top-edge-color"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        height: 12,
        // Above the Tamagui portal host, which WebKit would sample instead.
        zIndex: 2147483647,
        pointerEvents: "none",
        backgroundColor: color,
        backgroundClip: "text",
        WebkitBackgroundClip: "text",
      }}
    />
  );
}
