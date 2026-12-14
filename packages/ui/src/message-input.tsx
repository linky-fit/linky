import { useImperativeHandle, useRef } from "react";
import type { ComponentRef } from "react";
import type { ReactNode, Ref } from "react";
import { Keyboard, Platform, TextInput } from "react-native";
import { getVariableValue, useTheme, View } from "tamagui";
import { opacity, radius, size, space, typography } from "./tokens";

export interface MessageInputHandle {
  focus: () => void;
}

export interface MessageInputProps {
  value: string;
  onChangeText: (text: string) => void;
  /** The caret's offset as the user moves it, e.g. to suggest a mention there. */
  onCaretChange?: ((caret: number) => void) | undefined;
  /** Enter without Shift from a mouse-and-keyboard browser; elsewhere Enter breaks the line. */
  onSubmit?: (() => void) | undefined;
  /** Arrow up in the empty field on the web, e.g. editing the user's last message. */
  onEditLast?: (() => void) | undefined;
  /** Escape in the field on the web, e.g. dropping a reply; the key then goes no further. */
  onEscape?: (() => void) | undefined;
  /** Images pasted into the field on the web, which then inserts no text. */
  onPasteImages?: ((files: File[]) => void) | undefined;
  /** Also its accessibility label. */
  placeholder: string;
  disabled?: boolean | undefined;
  /** A small control in the bottom trailing corner, e.g. send; sized for an `sm` IconButton with `fullTouchTarget`. Pressing it keeps the field focused. */
  trailing?: ReactNode;
  ref?: Ref<MessageInputHandle> | undefined;
  testID?: string | undefined;
}

// Centers an `sm` control in a one-line field.
const trailingInset = (size.control - size.controlSm) / 2;

/** A message being written: one line that grows with its text up to a few, then scrolls. */
export function MessageInput({
  value,
  onChangeText,
  onCaretChange,
  placeholder,
  disabled = false,
  trailing,
  ref,
  testID,
}: MessageInputProps) {
  const theme = useTheme();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        const node = input.current;
        if (!node) return;
        // On Android, dismissing the IME with Back leaves the EditText focused; blurring first lets focus() re-open it.
        if (
          Platform.OS === "android" &&
          node.isFocused() &&
          !Keyboard.isVisible()
        ) {
          node.blur();
          requestAnimationFrame(() => input.current?.focus());
          return;
        }
        node.focus();
      },
    }),
    [],
  );
  const paddingVertical = (size.control - typography.lineHeight.body) / 2;
  return (
    <View position="relative" opacity={disabled ? opacity.disabled : 1}>
      <TextInput
        ref={input}
        testID={testID}
        multiline
        value={value}
        onChangeText={onChangeText}
        onSelectionChange={(event) =>
          onCaretChange?.(event.nativeEvent.selection.end)
        }
        placeholder={placeholder}
        placeholderTextColor={getVariableValue(theme.placeholderColor)}
        selectionColor={getVariableValue(theme.selectionColor)}
        accessibilityLabel={placeholder}
        editable={!disabled}
        textAlignVertical="center"
        style={{
          minHeight: size.control,
          maxHeight: size.column,
          paddingTop: paddingVertical,
          paddingBottom: paddingVertical,
          paddingLeft: space.lg,
          paddingRight: trailing
            ? size.controlSm + 2 * trailingInset
            : space.lg,
          borderRadius: radius.sheet,
          backgroundColor: getVariableValue(theme.surface),
          color: getVariableValue(theme.color),
          fontFamily: "Manrope_400Regular",
          fontSize: typography.size.body,
          lineHeight: typography.lineHeight.body,
        }}
      />
      {trailing ? (
        <View position="absolute" right={trailingInset} bottom={trailingInset}>
          {trailing}
        </View>
      ) : null}
    </View>
  );
}
