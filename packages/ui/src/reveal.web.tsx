import { useState } from "react";
import { useLastShown, type RevealProps } from "./reveal-props";
import { duration, easing, enterScale, space } from "./tokens";

const TRACK = {
  x: {
    style: "gridTemplateColumns",
    css: "grid-template-columns",
    hidden: `scale(${enterScale.pop})`,
  },
  y: {
    style: "gridTemplateRows",
    css: "grid-template-rows",
    hidden: `translateY(${space.xs}px)`,
  },
} as const;

export function Reveal({ shown, axis, children }: RevealProps) {
  const drawn = useLastShown(shown, children);
  const [left, setLeft] = useState(false);
  const track = TRACK[axis];
  const ms = shown && axis === "y" ? duration.base : duration.fast;
  return (
    <div
      inert={!shown}
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget) setLeft(!shown);
      }}
      style={{
        display: "grid",
        flexShrink: 0,
        [track.style]: shown ? "1fr" : "0fr",
        opacity: shown ? 1 : 0,
        transform: shown ? "none" : track.hidden,
        clipPath: `inset(-${space.sm}px)`,
        transition: [track.css, "opacity", "transform"]
          .map((prop) => `${prop} ${ms}ms ${easing.standard}`)
          .join(", "),
      }}
    >
      <div style={{ minWidth: 0, minHeight: 0 }}>
        {shown || !left ? drawn : null}
      </div>
    </div>
  );
}
