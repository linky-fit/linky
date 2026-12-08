import type { RevealProps } from "./reveal-props";

// The web lets the children's own enter transitions run and drops them at once.
export function Reveal({ shown, children }: RevealProps) {
  return shown ? children : null;
}
