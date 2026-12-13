import * as R from "react";
import * as RN from "react-native";
import * as PSh from "../platform/platformShared";
export interface ZoomableImageProps {
  readonly uri: string;
  readonly label: string;
}
export function ZoomableImage({ uri, label }: ZoomableImageProps) {
  const stage = R.useRef<R.ComponentRef<typeof RN.View>>(null);
  const geom = R.useRef<PSh.StageGeometry>({
    center: { x: 0, y: 0 },
    half: { x: 0, y: 0 },
  });
  const [tr, setTr] = R.useState<PSh.ImageZoomTransform>(PSh.IDENTITY);
  const latest = R.useRef(PSh.IDENTITY);
  const gesture = R.useRef<PSh.GestureStart | null>(null);
  const fingers = R.useRef(0);
  const moved = R.useRef(false);
  const lastTapAt = R.useRef(0);
  const responder = R.useMemo(() => {
    const show = (next: PSh.ImageZoomTransform) => {
      latest.current = next;
      setTr(next);
    };
    const pts = (e: RN.GestureResponderEvent) =>
      e.nativeEvent.touches.map((t) =>
        PSh.relativeTo({ x: t.pageX, y: t.pageY }, geom.current.center),
      );
    const begin = (e: RN.GestureResponderEvent) => {
      fingers.current = e.nativeEvent.touches.length;
      gesture.current = {
        ...PSh.summarizePointers(pts(e)),
        transform: latest.current,
      };
    };
    return RN.PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        moved.current = false;
        begin(e);
      },
      onPanResponderMove: (e, { dx, dy }) => {
        if (e.nativeEvent.touches.length !== fingers.current) begin(e);
        const s = gesture.current;
        if (!s) return;
        if (Math.hypot(dx, dy) > PSh.TAP_MOVE_THRESHOLD_PX)
          moved.current = true;
        const { center, distance } = PSh.summarizePointers(pts(e));
        const scale =
          s.distance > 0 && distance > 0
            ? PSh.clamp(
                (s.transform.scale * distance) / s.distance,
                PSh.MIN_SCALE,
                PSh.MAX_SCALE,
              )
            : s.transform.scale;
        show(PSh.transformAround(s, center, scale, geom.current.half));
      },
      onPanResponderRelease: () => {
        gesture.current = null;
        if (moved.current) return;

        const now = Date.now();
        if (now - lastTapAt.current > PSh.DOUBLE_TAP_MS) {
          lastTapAt.current = now;
          return;
        }
        lastTapAt.current = 0;
        show(
          latest.current.scale > PSh.MIN_SCALE
            ? PSh.IDENTITY
            : { scale: PSh.DOUBLE_TAP_SCALE, x: 0, y: 0 },
        );
      },
    });
  }, []);
  const onLayout = () =>
    stage.current?.measureInWindow((x, y, w, h) => {
      geom.current = {
        center: { x: x + w / 2, y: y + h / 2 },
        half: { x: w / 2, y: h / 2 },
      };
    });
  return (
    <RN.View
      ref={stage}
      style={{ flex: 1, width: "100%", overflow: "hidden" }}
      onLayout={onLayout}
      {...responder.panHandlers}
    >
      <RN.Image
        source={{ uri }}
        accessibilityLabel={label}
        resizeMode="contain"
        style={{
          flex: 1,
          width: "100%",
          transform: [
            { translateX: tr.x },
            { translateY: tr.y },
            { scale: tr.scale },
          ],
        }}
      />
    </RN.View>
  );
}
