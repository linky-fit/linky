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
    const pointsOf = (e: GestureResponderEvent) =>
      e.nativeEvent.touches.map((t) =>
        relativeTo({ x: t.pageX, y: t.pageY }, geometry.current.center),
      );
    const begin = (e: GestureResponderEvent) => {
      fingers.current = e.nativeEvent.touches.length;
      gesture.current = {
        ...summarizePointers(pointsOf(e)),
        transform: latest.current,
      };
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        moved.current = false;
        begin(e);
      },
      onPanResponderMove: (e, { dx, dy }) => {
        if (e.nativeEvent.touches.length !== fingers.current) begin(e);
        const start = gesture.current;
        if (!start) return;
        if (Math.hypot(dx, dy) > TAP_MOVE_THRESHOLD_PX) moved.current = true;
        const { center, distance } = summarizePointers(pointsOf(e));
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
        stage.current?.measureInWindow((x, y, w, h) => {
          geometry.current = {
            center: { x: x + w / 2, y: y + h / 2 },
            half: { x: w / 2, y: h / 2 },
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
