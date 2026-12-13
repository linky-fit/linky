import {
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from "react";
import { Keyboard, Platform, TextInput } from "react-native";
import {
  getVariableValue,
  Input,
  isWeb,
  Label,
  useTheme,
  View,
  type InputProps,
} from "tamagui";
import { Pressable } from "./controls";
import { Icon } from "./icons";
import { Caption, Row, Stack, Text } from "./layout";
import { ListRow } from "./lists";
import { Sheet } from "./overlays";
import {
  fieldStyle,
  fieldTrailing,
  keepInputFocus,
  textVariant,
} from "./styles";
import {
  border,
  duration,
  easing,
  fontFamily,
  opacity,
  radius,
  size,
  space,
  typography,
} from "./tokens";

export function FieldFrame(p: {
  id: string;
  label: string;
  hideLabel?: boolean | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  disabled?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <Stack gap="$xs" opacity={p.disabled ? opacity.disabled : 1}>
      {p.hideLabel ? null : (
        <Label
          unstyled
          htmlFor={p.id}
          fontFamily="$body"
          {...textVariant("label")}
          color="$colorSubtle"
        >
          {p.label}
        </Label>
      )}
      {p.children}
      {p.error || p.hint ? (
        <Text
          id={`${p.id}-description`}
          variant="caption"
          color={p.error ? "$dangerText" : "$colorMuted"}
          role={p.error ? "alert" : undefined}
        >
          {p.error || p.hint}
        </Text>
      ) : null}
    </Stack>
  );
}

export interface TextFieldProps extends Omit<InputProps, "size"> {
  label: string;
  hideLabel?: boolean | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  invalid?: boolean | undefined;
  trailing?: ReactNode;
  ref?: Ref<ComponentRef<typeof Input>> | undefined;
}
export function TextField({
  label,
  hideLabel,
  hint,
  error,
  invalid = false,
  trailing,
  id,
  disabled,
  multiline = false,
  ...rest
}: TextFieldProps) {
  const genId = useId();
  const fieldId = id ?? genId;
  const [tw, setTw] = useState<number>(size.controlSm);
  const bad = Boolean(error) || invalid;
  return (
    <FieldFrame
      id={fieldId}
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      disabled={disabled}
    >
      <Stack position="relative">
        <Input
          unstyled
          {...fieldStyle}
          id={fieldId}
          aria-label={label}
          aria-invalid={bad}
          aria-describedby={
            error || hint ? `${fieldId}-description` : undefined
          }
          backgroundColor={bad ? "$dangerSoft" : "$neutralSoft"}
          disabled={disabled}
          multiline={multiline}
          {...(multiline
            ? { rows: 4, whiteSpace: "pre-wrap" }
            : { textOverflow: "ellipsis" })}
          paddingRight={trailing ? fieldTrailing.textPadding(tw) : "$md"}
          render={
            multiline ? (
              <textarea
                spellCheck={rest.spellCheck}
                style={{ resize: "none" }}
              />
            ) : (
              <input spellCheck={rest.spellCheck} />
            )
          }
          {...rest}
        />
        {trailing ? (
          <Row
            position="absolute"
            right={fieldTrailing.inset}
            {...(multiline
              ? { bottom: fieldTrailing.inset }
              : { top: 0, bottom: 0 })}
            maxWidth="50%"
            onLayout={(e) => setTw(e.nativeEvent.layout.width)}
          >
            {typeof trailing === "string" ? (
              <Caption numberOfLines={1} flexShrink={1}>
                {trailing}
              </Caption>
            ) : (
              trailing
            )}
          </Row>
        ) : null}
      </Stack>
    </FieldFrame>
  );
}

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean | undefined;
}
export interface SelectFieldProps<T extends string = string> {
  label: string;
  hideLabel?: boolean | undefined;
  value: T;
  options: readonly SelectOption<T>[];
  onValueChange: (value: T) => void;
  disabled?: boolean | undefined;
}
export function SelectField<T extends string>(p: SelectFieldProps<T>) {
  const id = useId();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <FieldFrame
      id={id}
      label={p.label}
      hideLabel={p.hideLabel}
      disabled={p.disabled}
    >
      {isWeb ? (
        <div style={{ position: "relative" }}>
          <select
            id={id}
            aria-label={p.label}
            value={p.value}
            disabled={p.disabled}
            onChange={(e) => {
              const next = p.options.find((o) => o.value === e.target.value);
              if (next) p.onValueChange(next.value);
            }}
            style={{
              minHeight: size.control,
              width: "100%",
              padding: space.md,
              paddingRight: space.md + size.icon + space.sm,
              appearance: "none",
              borderRadius: radius.control,
              border: `${border.hairline}px solid transparent`,
              background: getVariableValue(theme.neutralSoft),
              color: getVariableValue(theme.color),
              fontFamily: fontFamily.body,
              fontSize: typography.size.body,
              lineHeight: `${typography.lineHeight.body}px`,
              cursor: p.disabled ? "default" : "pointer",
            }}
          >
            {p.options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </select>
          <div
            style={{
              position: "absolute",
              right: space.md,
              top: 0,
              bottom: 0,
              display: "flex",
              alignItems: "center",
              pointerEvents: "none",
            }}
          >
            <Icon name="ChevronDown" color="$colorMuted" />
          </div>
        </div>
      ) : (
        <>
          <Pressable
            id={id}
            aria-label={p.label}
            aria-haspopup="listbox"
            disabled={p.disabled}
            onPress={() => setOpen(true)}
            {...fieldStyle}
            justifyContent="space-between"
          >
            <Text numberOfLines={1}>
              {p.options.find((o) => o.value === p.value)?.label ?? ""}
            </Text>
            <Icon name="ChevronDown" color="$colorMuted" />
          </Pressable>
          <Sheet open={open} onOpenChange={setOpen} title={p.label}>
            {p.options.map((o) => (
              <ListRow
                key={o.value}
                title={o.label}
                selected={o.value === p.value}
                disabled={o.disabled}
                chevron={false}
                onPress={() => {
                  p.onValueChange(o.value);
                  setOpen(false);
                }}
              />
            ))}
          </Sheet>
        </>
      )}
    </FieldFrame>
  );
}

const insetSm = (size.control - size.controlSm) / 2;
const finePointer = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(hover: hover) and (pointer: fine)").matches;

function WebComposerBox(p: {
  placeholder: string;
  empty: boolean;
  disabled: boolean;
  trailing: ReactNode;
  children: (ctx: {
    style: CSSProperties;
    setFocused: (v: boolean) => void;
  }) => ReactNode;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const text: CSSProperties = {
    paddingBlock: (size.control - typography.lineHeight.body) / 2,
    paddingInline: space.lg,
    paddingRight: p.trailing ? size.controlSm + 2 * insetSm : space.lg,
    fontFamily: fontFamily.body,
    fontSize: typography.size.body,
    lineHeight: `${typography.lineHeight.body}px`,
  };
  const style: CSSProperties = {
    ...text,
    minHeight: size.control,
    maxHeight: size.column,
    overflowY: "auto",
    overflowWrap: "anywhere",
    borderRadius: radius.sheet,
    border: "none",
    boxSizing: "border-box",
    background: getVariableValue(focused ? theme.surfaceRaised : theme.surface),
    transition: `background ${duration.fast}ms ${easing.standard}`,
    color: getVariableValue(theme.color),
    outline: "none",
    cursor: p.disabled ? "not-allowed" : "text",
    opacity: p.disabled ? opacity.disabled : 1,
  };
  return (
    <div style={{ position: "relative", minWidth: 0 }}>
      {p.children({ style, setFocused })}
      {p.empty ? (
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
          {p.placeholder}
        </span>
      ) : null}
      {p.trailing ? (
        <div
          onMouseDown={keepInputFocus}
          style={{ position: "absolute", right: insetSm, bottom: insetSm }}
        >
          {p.trailing}
        </div>
      ) : null}
    </div>
  );
}

export interface MessageInputHandle {
  focus: () => void;
}
export interface MessageInputProps {
  value: string;
  onChangeText: (text: string) => void;
  onCaretChange?: ((caret: number) => void) | undefined;
  onSubmit?: (() => void) | undefined;
  onPasteImages?: ((files: File[]) => void) | undefined;
  placeholder: string;
  disabled?: boolean | undefined;
  trailing?: ReactNode;
  ref?: Ref<MessageInputHandle> | undefined;
  testID?: string | undefined;
}
export function MessageInput({ ref, ...p }: MessageInputProps) {
  const theme = useTheme();
  const area = useRef<HTMLTextAreaElement>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const disabled = Boolean(p.disabled);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        if (isWeb) return area.current?.focus();
        const node = input.current;
        if (!node) return;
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
  useLayoutEffect(() => {
    const el = area.current;
    if (!isWeb || !el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, size.column)}px`;
  }, [p.value]);

  if (isWeb) {
    return (
      <WebComposerBox
        placeholder={p.placeholder}
        empty={p.value === ""}
        disabled={disabled}
        trailing={p.trailing}
      >
        {({ style, setFocused }) => (
          <textarea
            ref={area}
            data-testid={p.testID}
            rows={1}
            value={p.value}
            aria-label={p.placeholder}
            disabled={disabled}
            onChange={(e) => {
              p.onChangeText(e.target.value);
              p.onCaretChange?.(e.target.selectionEnd);
            }}
            onSelect={() =>
              p.onCaretChange?.(area.current?.selectionEnd ?? p.value.length)
            }
            onKeyDown={(e) => {
              if (
                e.key !== "Enter" ||
                e.shiftKey ||
                e.nativeEvent.isComposing ||
                !p.onSubmit ||
                !finePointer()
              )
                return;
              e.preventDefault();
              p.onSubmit();
            }}
            onPaste={(e) => {
              if (!p.onPasteImages || disabled) return;
              const imgs = Array.from(e.clipboardData.files).filter((f) =>
                f.type.startsWith("image/"),
              );
              if (!imgs.length) return;
              e.preventDefault();
              p.onPasteImages(imgs);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={{
              ...style,
              display: "block",
              width: "100%",
              resize: "none",
            }}
          />
        )}
      </WebComposerBox>
    );
  }
  const padY = (size.control - typography.lineHeight.body) / 2;
  return (
    <View position="relative" opacity={disabled ? opacity.disabled : 1}>
      <TextInput
        ref={input}
        testID={p.testID}
        multiline
        value={p.value}
        onChangeText={p.onChangeText}
        onSelectionChange={(e) =>
          p.onCaretChange?.(e.nativeEvent.selection.end)
        }
        placeholder={p.placeholder}
        placeholderTextColor={getVariableValue(theme.placeholderColor)}
        selectionColor={getVariableValue(theme.selectionColor)}
        accessibilityLabel={p.placeholder}
        editable={!disabled}
        textAlignVertical="center"
        style={{
          minHeight: size.control,
          maxHeight: size.column,
          paddingTop: padY,
          paddingBottom: padY,
          paddingLeft: space.lg,
          paddingRight: p.trailing ? size.controlSm + 2 * insetSm : space.lg,
          borderRadius: radius.sheet,
          backgroundColor: getVariableValue(theme.surface),
          color: getVariableValue(theme.color),
          fontFamily: "Manrope_400Regular",
          fontSize: typography.size.body,
          lineHeight: typography.lineHeight.body,
        }}
      />
      {p.trailing ? (
        <View position="absolute" right={insetSm} bottom={insetSm}>
          {p.trailing}
        </View>
      ) : null}
    </View>
  );
}

export interface RichTextInputProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "children" | "className" | "contentEditable" | "placeholder" | "style"
> {
  placeholder: string;
  empty: boolean;
  disabled?: boolean | undefined;
  trailing?: ReactNode;
  ref?: Ref<HTMLDivElement> | undefined;
}
export function RichTextInput({
  placeholder,
  empty,
  disabled = false,
  trailing,
  ref,
  onFocus,
  onBlur,
  ...rest
}: RichTextInputProps) {
  if (!isWeb) {
    return (
      <View position="relative">
        <Input
          unstyled
          {...fieldStyle}
          multiline
          minHeight="$controlLg"
          maxHeight="$column"
          paddingRight={
            trailing ? fieldTrailing.textPadding(size.controlSm) : "$md"
          }
          placeholder={placeholder}
          aria-label={placeholder}
          disabled={disabled}
        />
        {trailing ? (
          <View
            position="absolute"
            right={fieldTrailing.inset}
            bottom={fieldTrailing.inset}
          >
            {trailing}
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <WebComposerBox
      placeholder={placeholder}
      empty={empty}
      disabled={disabled}
      trailing={trailing}
    >
      {({ style, setFocused }) => (
        <div
          {...rest}
          ref={ref}
          role="textbox"
          aria-multiline
          aria-label={placeholder}
          aria-disabled={disabled}
          contentEditable={!disabled}
          suppressContentEditableWarning
          tabIndex={disabled ? -1 : 0}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={{ ...style, whiteSpace: "pre-wrap" }}
        />
      )}
    </WebComposerBox>
  );
}
