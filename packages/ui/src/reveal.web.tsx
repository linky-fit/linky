import { useLastShown, type RevealProps } from "./reveal-props";
import { duration, enterScale, easing, space } from "./tokens";

const TRACK = {
  x: { style: "gridTemplateColumns", css: "grid-template-columns" },
  y: { style: "gridTemplateRows", css: "grid-template-rows" },
} as const;
const HIDDEN_TRANSFORM = {
  x: `scale(${enterScale.pop})`,
  y: `translateY(${space.xs}px)`,
};

/** Grows its children into their place and shrinks them out of it by moving a grid track between `0fr` and `1fr`. */
export function Reveal({ shown, axis, children }: RevealProps) {
  const drawn = useLastShown(shown, children);
  const track = TRACK[axis];
  const ms = shown && axis === "y" ? duration.base : duration.fast;
  return (
    <div
      inert={!shown}
      style={{
        display: "grid",
        flexShrink: 0,
        [track.style]: shown ? "1fr" : "0fr",
        opacity: shown ? 1 : 0,
        transform: shown ? "none" : HIDDEN_TRANSFORM[axis],
        // Clips what overflows the shrinking track, leaving room for focus rings.
        clipPath: `inset(-${space.sm}px)`,
        transition: [track.css, "opacity", "transform"]
          .map((property) => `${property} ${ms}ms ${easing.standard}`)
          .join(", "),
      }}
    >
      <div style={{ minWidth: 0, minHeight: 0 }}>{drawn}</div>
    </div>
  );
}
