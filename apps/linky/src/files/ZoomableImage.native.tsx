import { useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Image,
  PanResponder,
  View,
  type GestureResponderEvent,
} from "react-native";
import {
  clamp,
  DOUBLE_TAP_MS,
  DOUBLE_TAP_SCALE,
  IDENTITY,
  MAX_SCALE,
  MIN_SCALE,
  relativeTo,
  summarizePointers,
  TAP_MOVE_THRESHOLD_PX,
  transformAround,
  type GestureStart,
  type ImageZoomTransform,
  type StageGeometry,
} from "../platform/imageZoomMath";

export interface ZoomableImageProps {
  readonly uri: string;
  readonly label: string;
}

/**
 * The viewer's image, zoomed with two fingers around the point between them,
 * dragged while zoomed, and toggled by a double tap, with the web viewer's
 * limits and math.
 */
export function ZoomableImage({ uri, label }: ZoomableImageProps) {
  const stage = useRef<ComponentRef<typeof View>>(null);
  const geometry = useRef<StageGeometry>({
    center: { x: 0, y: 0 },
    half: { x: 0, y: 0 },
  });
  const [transform, setTransform] = useState<ImageZoomTransform>(IDENTITY);
  const latest = useRef(IDENTITY);
  const gesture = useRef<GestureStart | null>(null);
  const fingers = useRef(0);
  const moved = useRef(false);
  const lastTapAt = useRef(0);

  const responder = useMemo(() => {
    const show = (next: ImageZoomTransform) => {
      latest.current = next;
      setTransform(next);
    };
    const pointsOf = (event: GestureResponderEvent) =>
      event.nativeEvent.touches.map((touch) =>
        relativeTo({ x: touch.pageX, y: touch.pageY }, geometry.current.center),
      );
    const begin = (event: GestureResponderEvent) => {
      fingers.current = event.nativeEvent.touches.length;
      gesture.current = {
        ...summarizePointers(pointsOf(event)),
        transform: latest.current,
      };
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        moved.current = false;
        begin(event);
      },
      onPanResponderMove: (event, { dx, dy }) => {
        if (event.nativeEvent.touches.length !== fingers.current) begin(event);
        const start = gesture.current;
        if (start === null) return;
        if (Math.hypot(dx, dy) > TAP_MOVE_THRESHOLD_PX) moved.current = true;
        const { center, distance } = summarizePointers(pointsOf(event));
        const scale =
          start.distance > 0 && distance > 0
            ? clamp(
                (start.transform.scale * distance) / start.distance,
                MIN_SCALE,
                MAX_SCALE,
              )
            : start.transform.scale;
        show(transformAround(start, center, scale, geometry.current.half));
      },
      onPanResponderRelease: () => {
        gesture.current = null;
        if (moved.current) return;
        // PanResponder stores these callbacks; it does not call them during render.
        // eslint-disable-next-line react-hooks/purity
        const now = Date.now();
        if (now - lastTapAt.current > DOUBLE_TAP_MS) {
          lastTapAt.current = now;
          return;
        }
        lastTapAt.current = 0;
        show(
          latest.current.scale > MIN_SCALE
            ? IDENTITY
            : { scale: DOUBLE_TAP_SCALE, x: 0, y: 0 },
        );
      },
    });
  }, []);

  return (
    <View
      ref={stage}
      style={{ flex: 1, width: "100%", overflow: "hidden" }}
      onLayout={() =>
        stage.current?.measureInWindow((x, y, width, height) => {
          geometry.current = {
            center: { x: x + width / 2, y: y + height / 2 },
            half: { x: width / 2, y: height / 2 },
          };
        })
      }
      {...responder.panHandlers}
    >
      <Image
        source={{ uri }}
        accessibilityLabel={label}
        resizeMode="contain"
        style={{
          flex: 1,
          width: "100%",
          transform: [
            { translateX: transform.x },
            { translateY: transform.y },
            { scale: transform.scale },
          ],
        }}
      />
    </View>
  );
}
