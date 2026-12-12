import { useEffect, useRef, type ComponentRef } from "react";
import { View } from "react-native";
import type { CellProps } from "./list-cell";

export function MeasuredCell({
  style,
  onFocusCapture,
  onLayout,
  children,
}: CellProps) {
  const cell = useRef<HTMLElement & ComponentRef<typeof View>>(null);
  useEffect(() => {
    const node = cell.current;
    const rows = node?.parentElement;
    if (!node || !rows || !onLayout) return;
    const obs = new ResizeObserver(() =>
      node.measure((x, y, width, height) =>
        onLayout({ nativeEvent: { layout: { x, y, width, height } } }),
      ),
    );
    obs.observe(rows);
    return () => obs.disconnect();
  }, [onLayout]);
  return (
    <View
      ref={cell}
      style={style}
      onFocusCapture={onFocusCapture}
      onLayout={onLayout}
    >
      {children}
    </View>
  );
}
