import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { keepInputFocus } from "./focus";
import { getVariableValue, useTheme } from "tamagui";
import type { MessageInputProps } from "./message-input";
import {
  duration,
  easing,
  fontFamily,
  opacity,
  radius,
  size,
  space,
  typography,
} from "./tokens";

export type { MessageInputHandle, MessageInputProps } from "./message-input";

// Centers an `sm` control in a one-line field.
const trailingInset = (size.control - size.controlSm) / 2;

const hasFinePointer = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(hover: hover) and (pointer: fine)").matches;

/** A textarea that grows with its text up to `column`, then scrolls. */
export function MessageInput({
  value,
  onChangeText,
  onCaretChange,
  onSubmit,
  onEditLast,
  onEscape,
  onPasteImages,
  placeholder,
  disabled = false,
  trailing,
  ref,
  testID,
}: MessageInputProps) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => area.current?.focus() }), []);

  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, size.column)}px`;
  }, [value]);

  const text = {
    paddingBlock: (size.control - typography.lineHeight.body) / 2,
    paddingInline: space.lg,
    paddingRight: trailing ? size.controlSm + 2 * trailingInset : space.lg,
    fontFamily: fontFamily.body,
    fontSize: typography.size.body,
    lineHeight: `${typography.lineHeight.body}px`,
  };
  const reportCaret = () =>
    onCaretChange?.(area.current?.selectionEnd ?? value.length);
  return (
    <div style={{ position: "relative", minWidth: 0 }}>
      <textarea
        ref={area}
        data-testid={testID}
        rows={1}
        value={value}
        aria-label={placeholder}
        disabled={disabled}
        onChange={(event) => {
          onChangeText(event.target.value);
          onCaretChange?.(event.target.selectionEnd);
        }}
        onSelect={reportCaret}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const plain =
            !event.shiftKey &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey;
          if (event.key === "Escape" && onEscape) {
            event.preventDefault();
            onEscape();
            return;
          }
          if (event.key === "ArrowUp" && plain && value === "" && onEditLast) {
            event.preventDefault();
            onEditLast();
            return;
          }
          if (
            event.key !== "Enter" ||
            event.shiftKey ||
            !onSubmit ||
            !hasFinePointer()
          )
            return;
          event.preventDefault();
          onSubmit();
        }}
        onPaste={(event) => {
          if (!onPasteImages || disabled) return;
          const images = Array.from(event.clipboardData.files).filter((file) =>
            file.type.startsWith("image/"),
          );
          if (images.length === 0) return;
          event.preventDefault();
          onPasteImages(images);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          ...text,
          display: "block",
          width: "100%",
          minHeight: size.control,
          maxHeight: size.column,
          overflowY: "auto",
          overflowWrap: "anywhere",
          resize: "none",
          borderRadius: radius.sheet,
          border: "none",
          boxSizing: "border-box",
          // Focus shows as a lighter fill, never as an outline around the filled field.
          background: getVariableValue(
            focused ? theme.surfaceRaised : theme.surface,
          ),
          transition: `background ${duration.fast}ms ${easing.standard}`,
          color: getVariableValue(theme.color),
          outline: "none",
          cursor: disabled ? "not-allowed" : "text",
          opacity: disabled ? opacity.disabled : 1,
        }}
      />
      {value === "" ? (
        <span
          aria-hidden
          style={{
            ...text,
            position: "absolute",
            inset: 0,
            color: getVariableValue(theme.placeholderColor),
            pointerEvents: "none",
          }}
        >
          {placeholder}
        </span>
      ) : null}
      {trailing ? (
        <div
          onMouseDown={keepInputFocus}
          style={{
            position: "absolute",
            right: trailingInset,
            bottom: trailingInset,
          }}
        >
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
