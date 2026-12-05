import { useRef } from "react";
import { useImageZoom } from "../platform/useImageZoom.web";

export interface ZoomableImageProps {
  readonly uri: string;
  readonly label: string;
}

/** The viewer's image with the Vite app's zoom: pinch, wheel, double tap and drag. */
export function ZoomableImage({ uri, label }: ZoomableImageProps) {
  const stage = useRef<HTMLDivElement | null>(null);
  const zoom = useImageZoom(stage, true);
  const { scale, x, y } = zoom.transform;
  return (
    <div
      ref={stage}
      {...zoom.handlers}
      style={{
        flex: 1,
        width: "100%",
        minHeight: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        touchAction: "none",
      }}
    >
      <img
        src={uri}
        aria-label={label}
        draggable={false}
        onClick={(event) => event.stopPropagation()}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
          userSelect: "none",
          transform: `translate(${x}px, ${y}px) scale(${scale})`,
          transition: zoom.isGesturing ? undefined : "transform 150ms ease",
        }}
      />
    </div>
  );
}
