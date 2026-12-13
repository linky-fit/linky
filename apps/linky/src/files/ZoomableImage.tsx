import { useRef } from "react";
import { useImageZoom } from "../platform/browserMedia.web";
export interface ZoomableImageProps {
  readonly uri: string;
  readonly label: string;
}
const STAGE = {
  flex: 1,
  width: "100%",
  minHeight: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  touchAction: "none",
} as const;
export function ZoomableImage({ uri, label }: ZoomableImageProps) {
  const stage = useRef<HTMLDivElement | null>(null);
  const zoom = useImageZoom(stage, true);
  const { scale, x, y } = zoom.transform;
  const imgStyle = {
    width: "100%",
    height: "100%",
    objectFit: "contain" as const,
    userSelect: "none" as const,
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    transition: zoom.isGesturing ? undefined : "transform 150ms ease",
  };
  return (
    <div ref={stage} {...zoom.handlers} style={STAGE}>
      <img
        src={uri}
        aria-label={label}
        draggable={false}
        onClick={(e) => e.stopPropagation()}
        style={imgStyle}
      />
    </div>
  );
}
