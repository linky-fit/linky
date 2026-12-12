import { useState, type ReactNode } from "react";
import { Anchor, Image, ScrollView, useMedia, View } from "tamagui";
import {
  IconButton,
  Pressable,
  type LabeledAction,
  type PressableProps,
} from "./controls";
import { TextField } from "./fields";
import { Icon, type IconName } from "./icons";
import { Caption, Center, Circle, Row, Stack, Text } from "./layout";
import { Reveal } from "./reveal";
import type { RevealProgress, RevealSunk } from "./reveal-props";
import { busyControlLabel, keepInputFocus, toneColors } from "./styles";
import { border, space, type Tone } from "./tokens";

export const DaySeparator = ({ label }: { label: string }) => (
  <Caption
    bold
    alignSelf="center"
    flexShrink={0}
    marginVertical="$sm"
    paddingHorizontal="$md"
    paddingVertical="$xs"
    borderRadius="$pill"
    overflow="hidden"
    backgroundColor="$surface"
  >
    {label}
  </Caption>
);

export interface ReplyPreviewProps {
  author: string;
  body: string;
  onPress?: (() => void) | undefined;
  dismiss?: LabeledAction | undefined;
}
export function ReplyPreview(p: ReplyPreviewProps) {
  const Quote = p.onPress ? Pressable : Stack;
  return (
    <Row
      gap="$sm"
      padding="$sm"
      borderRadius="$control"
      backgroundColor="$neutralSoft"
    >
      <Quote
        onPress={p.onPress}
        flex={1}
        alignItems="stretch"
        flexDirection="row"
        gap="$sm"
      >
        <View
          width={border.emphasis}
          alignSelf="stretch"
          borderRadius="$pill"
          backgroundColor="$accent"
        />
        <Stack flex={1} gap="$xxs">
          <Text variant="caption" bold color="$accentText" numberOfLines={1}>
            {p.author}
          </Text>
          <Text variant="caption" color="$colorSubtle" numberOfLines={2}>
            {p.body}
          </Text>
        </Stack>
      </Quote>
      {p.dismiss ? (
        <IconButton
          icon="X"
          accessibilityLabel={p.dismiss.label}
          size="sm"
          onMouseDown={keepInputFocus}
          onPress={p.dismiss.onPress}
        />
      ) : null}
    </Row>
  );
}

export interface MessageComposerMenu {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: ReactNode;
}
export interface MessageComposerFrameProps {
  children: ReactNode;
  header?: ReactNode;
  headerOpenProgress?: RevealProgress | undefined;
  actions?: ReactNode;
  actionsShown?: boolean | undefined;
  actionsSunk?: RevealSunk | undefined;
  menu?: MessageComposerMenu | undefined;
}
export function MessageComposerFrame(p: MessageComposerFrameProps) {
  const { wide } = useMedia();
  const { menu } = p;
  return (
    <Stack
      gap="$none"
      paddingHorizontal="$lg"
      paddingBottom="$md"
      backgroundColor="$background"
    >
      <Reveal
        shown={Boolean(p.header)}
        axis="y"
        openProgress={p.headerOpenProgress}
      >
        {p.header ? (
          <Stack gap="$sm" paddingBottom="$sm">
            {p.header}
          </Stack>
        ) : null}
      </Reveal>
      <Stack flexDirection="column-reverse" gap="$sm">
        <Stack
          gap="$none"
          $wide={{ flexDirection: "row", alignItems: "flex-end" }}
        >
          <Row
            gap="$none"
            alignItems="flex-end"
            minWidth={0}
            $wide={{ flex: 1 }}
          >
            <Reveal shown={menu !== undefined} axis="x">
              {menu ? (
                <Stack paddingRight="$sm">
                  <IconButton
                    icon="Plus"
                    variant="secondary"
                    accessibilityLabel={menu.label}
                    aria-expanded={menu.open}
                    rotate={menu.open ? "45deg" : "0deg"}
                    transition="base"
                    onMouseDown={keepInputFocus}
                    onPress={() => menu.onOpenChange(!menu.open)}
                  />
                </Stack>
              ) : null}
            </Reveal>
            <Stack flex={1} minWidth={0}>
              {p.children}
            </Stack>
          </Row>
          <Reveal
            key={wide ? "beside" : "below"}
            shown={Boolean(p.actions) && (p.actionsShown ?? true)}
            axis={wide ? "x" : "y"}
            sunk={wide ? undefined : p.actionsSunk}
          >
            {p.actions ? (
              <Row
                gap="$sm"
                paddingTop="$sm"
                $wide={{ paddingTop: "$none", paddingLeft: "$sm" }}
              >
                {p.actions}
              </Row>
            ) : null}
          </Reveal>
        </Stack>
        {menu?.open ? (
          <Row
            role="group"
            aria-label={menu.label}
            gap="$sm"
            padding="$sm"
            borderRadius="$card"
            backgroundColor="$surface"
            transition="base"
            enterStyle={{ opacity: 0, y: space.md }}
            onMouseDown={keepInputFocus}
          >
            {menu.items}
          </Row>
        ) : null}
      </Stack>
    </Stack>
  );
}

export interface ComposerMenuItemProps extends Omit<
  PressableProps,
  "children" | "icon"
> {
  label: string;
  icon: IconName;
  tone?: Tone | undefined;
}
export function ComposerMenuItem({
  label,
  icon,
  tone = "accent",
  ...rest
}: ComposerMenuItemProps) {
  const c = toneColors[tone];
  return (
    <Pressable
      flex={1}
      maxWidth="$hero"
      flexDirection="column"
      gap="$xs"
      paddingVertical="$sm"
      borderRadius="$control"
      hoverStyle={{ backgroundColor: "$surfaceRaised" }}
      pressStyle={{ backgroundColor: "$backgroundPress" }}
      {...rest}
    >
      <Circle size="$controlLg" backgroundColor={c.background}>
        <Icon name={icon} size="lg" color={c.color} />
      </Circle>
      <Text variant="caption" textAlign="center" numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export interface LinkPreviewProps {
  title: string;
  site: string;
  description?: string | undefined;
  imageUri?: string | undefined;
  faviconUri?: string | undefined;
  href: string;
}
export const LinkPreview = (p: LinkPreviewProps) => (
  <Anchor
    href={p.href}
    target="_blank"
    rel="noopener noreferrer"
    textDecorationLine="none"
  >
    <Row
      alignItems="flex-start"
      gap="$sm"
      padding="$sm"
      borderRadius="$control"
      backgroundColor="$surface"
    >
      {p.imageUri ? (
        <Image
          src={p.imageUri}
          width="$avatar"
          height="$avatar"
          borderRadius="$sm"
          objectFit="cover"
          aria-hidden
        />
      ) : null}
      <Stack flex={1} gap="$xxs">
        <Row gap="$xs">
          {p.faviconUri ? (
            <Image
              src={p.faviconUri}
              width="$iconSm"
              height="$iconSm"
              borderRadius="$sm"
              aria-hidden
            />
          ) : null}
          <Text
            variant="caption"
            color="$accentText"
            numberOfLines={1}
            flexShrink={1}
          >
            {p.site}
          </Text>
        </Row>
        <Text variant="label" numberOfLines={2}>
          {p.title}
        </Text>
        {p.description ? (
          <Caption numberOfLines={2}>{p.description}</Caption>
        ) : null}
      </Stack>
    </Row>
  </Anchor>
);

export interface FileAttachmentProps {
  name: string;
  meta?: string | undefined;
  icon?: IconName | undefined;
  onPress?: (() => void) | undefined;
  loading?: boolean | undefined;
}
export const FileAttachment = (p: FileAttachmentProps) => (
  <Pressable
    gap="$sm"
    padding="$sm"
    borderRadius="$control"
    backgroundColor="$surface"
    disabled={!p.onPress || Boolean(p.loading)}
    aria-busy={Boolean(p.loading)}
    {...busyControlLabel(p.name)}
    onPress={p.onPress}
  >
    <View padding="$sm" borderRadius="$sm" backgroundColor="$accentSoft">
      <Icon name={p.icon ?? "FileText"} color="$accentText" />
    </View>
    <Stack flex={1} gap="$xxs">
      <Text variant="label" numberOfLines={1}>
        {p.name}
      </Text>
      {p.meta ? <Caption>{p.meta}</Caption> : null}
    </Stack>
  </Pressable>
);

export interface ImageAttachmentProps {
  uri: string;
  accessibilityLabel: string;
  errorLabel: string;
  aspectRatio?: number | undefined;
  onPress?: (() => void) | undefined;
}
export function ImageAttachment(p: ImageAttachmentProps) {
  const [res, setRes] = useState<{
    uri: string;
    state: "loaded" | "failed";
  } | null>(null);
  const state = res?.uri === p.uri ? res.state : "loading";
  return (
    <Pressable
      width="100%"
      aspectRatio={p.aspectRatio ?? 4 / 3}
      justifyContent="center"
      overflow="hidden"
      borderRadius="$control"
      backgroundColor="$neutralSoft"
      aria-label={p.accessibilityLabel}
      aria-busy={state === "loading"}
      disabled={!p.onPress || state !== "loaded"}
      onPress={p.onPress}
    >
      {state === "failed" ? (
        <Stack alignItems="center" gap="$xs" padding="$lg">
          <Icon name="FileText" color="$colorMuted" />
          <Caption>{p.errorLabel}</Caption>
        </Stack>
      ) : (
        <Image
          src={p.uri}
          width="100%"
          height="100%"
          objectFit="cover"
          aria-hidden
          onLoad={() => setRes({ uri: p.uri, state: "loaded" })}
          onError={() => setRes({ uri: p.uri, state: "failed" })}
        />
      )}
    </Pressable>
  );
}

export interface AttachmentDraft {
  id: string;
  name: string;
  previewUri?: string | undefined;
}
export interface AttachmentTrayProps {
  accessibilityLabel: string;
  items: readonly AttachmentDraft[];
  removeLabel: (item: AttachmentDraft) => string;
  onRemove: (id: string) => void;
  add?: LabeledAction | undefined;
  disabled?: boolean | undefined;
}
export const AttachmentTray = (p: AttachmentTrayProps) => (
  <ScrollView
    horizontal
    role="group"
    aria-label={p.accessibilityLabel}
    contentContainerStyle={{ gap: space.sm }}
    flexGrow={0}
  >
    {p.items.map((item) => (
      <Center
        key={item.id}
        position="relative"
        width="$row"
        height="$row"
        borderRadius="$control"
        overflow="hidden"
        backgroundColor="$neutralSoft"
      >
        {item.previewUri ? (
          <Image
            src={item.previewUri}
            width="100%"
            height="100%"
            objectFit="cover"
            aria-label={item.name}
          />
        ) : (
          <Stack alignItems="center" gap="$xxs" paddingHorizontal="$xs">
            <Icon name="FileText" color="$colorMuted" />
            <Text variant="caption" color="$colorSubtle" numberOfLines={1}>
              {item.name}
            </Text>
          </Stack>
        )}
        <View position="absolute" top="$xxs" right="$xxs">
          <IconButton
            icon="X"
            accessibilityLabel={p.removeLabel(item)}
            size="sm"
            variant="secondary"
            disabled={p.disabled}
            onPress={() => p.onRemove(item.id)}
          />
        </View>
      </Center>
    ))}
    {p.add ? (
      <Pressable
        width="$row"
        height="$row"
        justifyContent="center"
        borderRadius="$control"
        borderWidth={border.hairline}
        borderStyle="dashed"
        borderColor="$borderColorHover"
        aria-label={p.add.label}
        disabled={p.disabled}
        onPress={p.add.onPress}
      >
        <Icon name="Plus" color="$colorMuted" />
      </Pressable>
    ) : null}
  </ScrollView>
);

export interface EmojiPickerProps {
  accessibilityLabel: string;
  emojis: readonly string[];
  onSelect: (emoji: string) => void;
  more?: LabeledAction | undefined;
}
const emojiTile = {
  width: "$control",
  height: "$control",
  justifyContent: "center",
  borderRadius: "$pill",
  hoverStyle: { backgroundColor: "$neutralSoft" },
} as const;
export const EmojiPicker = (p: EmojiPickerProps) => (
  <Row role="group" aria-label={p.accessibilityLabel} flexWrap="wrap" gap="$xs">
    {p.emojis.map((emoji) => (
      <Pressable
        key={emoji}
        aria-label={emoji}
        {...emojiTile}
        onPress={() => p.onSelect(emoji)}
      >
        <Text variant="heading">{emoji}</Text>
      </Pressable>
    ))}
    {p.more ? (
      <Pressable
        aria-label={p.more.label}
        {...emojiTile}
        onPress={p.more.onPress}
      >
        <Icon name="Plus" color="$colorMuted" />
      </Pressable>
    ) : null}
  </Row>
);

export interface EmojiCatalogGroup {
  key: string;
  label: string;
  icon: IconName;
  emojis: readonly string[];
}
export interface EmojiCatalogSearch {
  label: string;
  clearLabel: string;
  emptyLabel: string;
  results: (query: string) => readonly string[];
}
export interface EmojiCatalogProps {
  accessibilityLabel: string;
  groups: readonly EmojiCatalogGroup[];
  onSelect: (emoji: string) => void;
  search?: EmojiCatalogSearch | undefined;
}
export function EmojiCatalog(p: EmojiCatalogProps) {
  const { search } = p;
  const [activeKey, setActiveKey] = useState(p.groups[0]?.key ?? "");
  const [query, setQuery] = useState("");
  const active = p.groups.find((g) => g.key === activeKey) ?? p.groups[0];
  const searching = search !== undefined && query.trim() !== "";
  const shown = searching
    ? { key: "search", label: search.label, emojis: search.results(query) }
    : active;
  return (
    <Stack gap="$sm">
      {search ? (
        <TextField
          label={search.label}
          hideLabel
          placeholder={search.label}
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
          trailing={
            query ? (
              <IconButton
                icon="X"
                accessibilityLabel={search.clearLabel}
                size="sm"
                variant="ghost"
                onPress={() => setQuery("")}
              />
            ) : undefined
          }
        />
      ) : null}
      {searching ? null : (
        <Row role="tablist" gap="$xxs" justifyContent="space-between">
          {p.groups.map((g) => (
            <IconButton
              key={g.key}
              icon={g.icon}
              accessibilityLabel={g.label}
              size="sm"
              variant={g.key === active?.key ? "secondary" : "ghost"}
              role="tab"
              aria-selected={g.key === active?.key}
              onPress={() => setActiveKey(g.key)}
            />
          ))}
        </Row>
      )}
      {shown && shown.emojis.length > 0 ? (
        <ScrollView key={shown.key} maxHeight="$qr" flexGrow={0}>
          <EmojiPicker
            accessibilityLabel={`${p.accessibilityLabel}: ${shown.label}`}
            emojis={shown.emojis}
            onSelect={p.onSelect}
          />
        </ScrollView>
      ) : searching ? (
        <Text color="$colorMuted" paddingVertical="$sm" textAlign="center">
          {search.emptyLabel}
        </Text>
      ) : null}
    </Stack>
  );
}
