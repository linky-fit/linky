import { useEffect, useRef } from "react";
import type { ComponentRef } from "react";
import { View } from "react-native";
import type { CellProps } from "./list-cell";

/**
 * Reports a row's layout again each time the rows' container resizes:
 * react-native-web reports it only when the row itself resizes, so a row
 * moved by another added, removed or resized row keeps a stale position.
 */
export function MeasuredCell({
  style,
  onFocusCapture,
  onLayout,
  children,
}: CellProps) {
  // On the web a host view is its DOM element.
  const cell = useRef<HTMLElement & ComponentRef<typeof View>>(null);
  useEffect(() => {
    const node = cell.current;
    const rows = node?.parentElement;
    if (!node || !rows || !onLayout) return;
    const observer = new ResizeObserver(() =>
      node.measure((x, y, width, height) =>
        onLayout({ nativeEvent: { layout: { x, y, width, height } } }),
      ),
    );
    observer.observe(rows);
    return () => observer.disconnect();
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
