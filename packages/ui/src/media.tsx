import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import {
  PanResponder,
  StyleSheet,
  View as NativeView,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from "react-native";
import { Image, isWeb, ScrollView, View, type GetProps } from "tamagui";
import { Stack } from "./layout";
import { border, radius, shadow, size, space } from "./tokens";

export interface MediaFrameProps {
  accessibilityLabel: string;
  aspectRatio?: number | undefined;
  fill?: boolean | undefined;
  children: ReactNode;
}
export const MediaFrame = (p: MediaFrameProps) => (
  <Stack
    aria-label={p.accessibilityLabel}
    position="relative"
    width="100%"
    maxWidth="$sheetWidth"
    {...(p.fill
      ? { flex: 1, minHeight: 0 }
      : { aspectRatio: p.aspectRatio ?? 1 })}
    alignSelf="center"
    overflow="hidden"
    borderRadius="$card"
    backgroundColor="$neutralSoft"
  >
    {p.children}
  </Stack>
);

export type DeviceFrameProps = GetProps<typeof Stack> & { children: ReactNode };
export const DeviceFrame = ({ children, ...rest }: DeviceFrameProps) => (
  <Stack
    width="$device"
    padding="$sm"
    borderRadius="$device"
    backgroundColor="$bezel"
    boxShadow={shadow.floating}
    {...rest}
  >
    <Stack
      position="relative"
      aspectRatio={390 / 844}
      overflow="hidden"
      borderRadius={radius.device - space.sm}
      backgroundColor="$background"
    >
      {children}
    </Stack>
  </Stack>
);

export interface CameraPreviewProps {
  videoRef?: Ref<HTMLVideoElement> | undefined;
  mirrored?: boolean | undefined;
}
export const CameraPreview = ({ videoRef, mirrored }: CameraPreviewProps) =>
  isWeb ? (
    <video
      ref={videoRef}
      autoPlay
      muted
      playsInline
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        objectFit: "cover",
        borderRadius: "inherit",
        transform: mirrored ? "scaleX(-1)" : undefined,
      }}
    />
  ) : null;

export interface VideoEmbedProps {
  src: string;
  title: string;
}
export const VideoEmbed = (p: VideoEmbedProps) =>
  isWeb ? (
    <Stack
      width="100%"
      aspectRatio={16 / 9}
      overflow="hidden"
      borderRadius="$card"
      backgroundColor="$neutralSoft"
    >
      <iframe
        src={p.src}
        title={p.title}
        allow="encrypted-media; fullscreen; picture-in-picture"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        style={{ width: "100%", height: "100%", border: 0 }}
      />
    </Stack>
  ) : null;

export interface ImageCropCenter {
  x: number;
  y: number;
}
export interface ImageCropPreviewProps {
  uri: string;
  accessibilityLabel: string;
  imageWidth: number;
  imageHeight: number;
  center: ImageCropCenter;
  zoom: number;
  onCenterChange: (center: ImageCropCenter) => void;
  disabled?: boolean | undefined;
}
export function ImageCropPreview(p: ImageCropPreviewProps) {
  const { imageWidth, imageHeight, zoom, onCenterChange, disabled } = p;
  const [viewport, setViewport] = useState(size.qr);
  const dragStart = useRef(p.center);
  const latest = useRef(p.center);
  useLayoutEffect(() => {
    latest.current = p.center;
  }, [p.center]);
  const scale = Math.max(viewport / imageWidth, viewport / imageHeight) * zoom;
  const moveDrag = useCallback(
    (_e: GestureResponderEvent, g: PanResponderGestureState) => {
      if (scale <= 0) return;
      const half = Math.min(imageWidth, imageHeight) / zoom / 2;
      const clamp = (v: number, max: number) =>
        Math.min(max - half, Math.max(half, v));
      onCenterChange({
        x: clamp(dragStart.current.x - g.dx / scale, imageWidth),
        y: clamp(dragStart.current.y - g.dy / scale, imageHeight),
      });
    },
    [imageWidth, imageHeight, onCenterChange, scale, zoom],
  );
  const responder = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabled,
        onMoveShouldSetPanResponder: () => !disabled,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          dragStart.current = latest.current;
        },
        onPanResponderMove: moveDrag,
      }),
    [disabled, moveDrag],
  );
  return (
    <View
      aria-label={p.accessibilityLabel}
      position="relative"
      width="100%"
      maxWidth="$qr"
      height={viewport}
      alignSelf="center"
      overflow="hidden"
      borderRadius="$card"
      backgroundColor="$neutralSoft"
      onLayout={(e) => {
        if (e.nativeEvent.layout.width > 0)
          setViewport(e.nativeEvent.layout.width);
      }}
    >
      <Image
        src={p.uri}
        pointerEvents="none"
        position="absolute"
        width={imageWidth * scale}
        height={imageHeight * scale}
        left={viewport / 2 - p.center.x * scale}
        top={viewport / 2 - p.center.y * scale}
        aria-hidden
      />
      <View
        position="absolute"
        inset={0}
        borderRadius="$pill"
        borderWidth={border.emphasis}
        borderColor="$accent"
        pointerEvents="none"
      />
      <NativeView {...responder.panHandlers} style={StyleSheet.absoluteFill} />
    </View>
  );
}

export interface DocumentPage {
  uri: string;
  accessibilityLabel: string;
  width: number;
  height: number;
}
export const DocumentPages = ({
  pages,
}: {
  pages: readonly DocumentPage[];
}) => (
  <ScrollView
    width="100%"
    maxWidth="$contentWidth"
    alignSelf="center"
    contentContainerStyle={{
      gap: space.md,
      flexGrow: 1,
      justifyContent: "center",
    }}
  >
    {pages.map((p) => (
      <Image
        key={p.uri}
        src={p.uri}
        aria-label={p.accessibilityLabel}
        width="100%"
        aspectRatio={p.width / p.height}
        objectFit="contain"
        borderRadius="$sm"
      />
    ))}
  </ScrollView>
);
