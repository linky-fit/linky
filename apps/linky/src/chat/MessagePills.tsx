import { deriveDefaultProfile } from "@linky-fit/linky-core/lib/derivedProfile";
import type { CashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { isStandaloneCashuTokenMessage } from "@linky-fit/linky-core/lib/tokenText";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import {
  fallbackLetterOf,
  type MintIcon,
} from "@linky-fit/linky-core/utils/mint";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import {
  Avatar,
  Icon,
  Pill,
  Pressable,
  Row,
  Stack,
  Text,
  type PillProps,
} from "@linky-fit/ui";
import type { ReactNode } from "react";

/** How a message names a contact: the shown name, whether it is saved, and its picture. */
export interface NpubMessageContactInfo {
  displayName: string;
  isSaved: boolean;
  npub: string;
  pictureUrl: string | null;
}

export type GetMintIcon = (mint: string | null | undefined) => MintIcon;
export type GetTokenInfo = (text: string) => CashuTokenMessageInfo | null;
export type GetContactInfo = (npub: string) => NpubMessageContactInfo | null;

interface CashuTokenPillProps extends Pick<
  PillProps,
  "label" | "hint" | "tone" | "size" | "onPress" | "accessibilityLabel"
> {
  mintIcon: MintIcon;
  onMintIconError?: ((url: string) => void) | undefined;
}

/** A token inside a message: its amount, with the mint's icon or host. */
export function CashuTokenPill({
  mintIcon,
  onMintIconError,
  ...pill
}: CashuTokenPillProps) {
  const host = mintIcon.host ?? null;
  return (
    <Pill
      testID="cashu-token-pill"
      {...pill}
      leading={
        <>
          {mintIcon.url ? (
            <Avatar
              name={host ?? pill.label}
              uri={mintIcon.url}
              size="xs"
              fallback={host ? fallbackLetterOf(host) : undefined}
              onError={onMintIconError}
            />
          ) : null}
          {(mintIcon.failed || !mintIcon.url) && host ? (
            <Text variant="caption" color="$colorMuted">
              {host}
            </Text>
          ) : null}
        </>
      }
    />
  );
}

/** A message that is only a token: its amount fills the bubble and the mint is a caption under it. */
export function CashuTokenAmount({
  mintIcon,
  onMintIconError,
  label,
  hint,
  tone,
  onPress,
  accessibilityLabel,
}: CashuTokenPillProps) {
  const host = mintIcon.host ?? null;
  // Without a unit to switch to there is nothing to press, and a disabled button would fade.
  const Frame = onPress ? Pressable : Stack;
  return (
    <Frame
      testID="cashu-token-pill"
      aria-label={accessibilityLabel}
      onPress={onPress}
      flexDirection="column"
      alignItems="flex-start"
      gap="$xxs"
    >
      <Text
        variant="heading"
        color={tone === "danger" ? "$dangerText" : "$colorStrong"}
        fontVariant={["tabular-nums"]}
      >
        {label}
      </Text>
      {host || hint ? (
        <Row gap="$xs">
          {mintIcon.url && !mintIcon.failed ? (
            <Avatar
              name={host ?? label}
              uri={mintIcon.url}
              size="xs"
              fallback={host ? fallbackLetterOf(host) : undefined}
              onError={onMintIconError}
            />
          ) : null}
          <Text variant="caption" color="$colorMuted" numberOfLines={1}>
            {[host, hint].filter(Boolean).join(" · ")}
          </Text>
        </Row>
      ) : null}
    </Frame>
  );
}

/** A contact mentioned in a message: avatar and name, optionally opening the contact. */
export function ContactPill({
  info,
  onOpen,
  showAdd = false,
  size = "md",
}: {
  readonly info: NpubMessageContactInfo;
  readonly onOpen?: ((npub: string) => void) | undefined;
  /** Marks a contact that is not saved yet. */
  readonly showAdd?: boolean;
  readonly size?: "sm" | "md";
}) {
  return (
    <Pill
      label={info.displayName}
      size={size}
      accessibilityLabel={info.displayName}
      onPress={onOpen ? () => onOpen(info.npub) : undefined}
      leading={
        <Row gap="$xxs">
          {showAdd ? <Icon name="Plus" size="sm" color="$accentText" /> : null}
          <Avatar
            name={deriveDefaultProfile(info.npub).name}
            uri={info.pictureUrl ?? undefined}
            size="xs"
          />
        </Row>
      }
    />
  );
}

const ENTITY_PATTERN =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?|cashu[0-9A-Za-z_-]+={0,2}/gi;

/** One line of a message with its contacts and tokens shown as pills inline, cut off at its end. */
export function MessageEntityPreview({
  content,
  direction,
  getCashuTokenMessageInfo,
  getMintIconUrl,
  getNpubMessageContactInfo,
}: {
  readonly content: string;
  readonly direction: "in" | "out" | null;
  readonly getCashuTokenMessageInfo: GetTokenInfo;
  readonly getMintIconUrl: GetMintIcon;
  readonly getNpubMessageContactInfo: GetContactInfo;
}) {
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const tokenPill = (info: CashuTokenMessageInfo, key: string) => (
    <CashuTokenPill
      size="sm"
      key={key}
      mintIcon={getMintIconUrl(info.mintUrl)}
      label={formatDisplayedAmountText(info.amount ?? 0)}
      tone={!info.isValid || info.isHiddenTestMint ? "neutral" : "accent"}
    />
  );
  const standalone = isStandaloneCashuTokenMessage(content)
    ? getCashuTokenMessageInfo(content)
    : null;
  const segments: ReactNode[] = [];
  if (standalone) {
    segments.push(tokenPill(standalone, "standalone-cashu"));
  } else {
    let cursor = 0;
    for (const match of content.matchAll(ENTITY_PATTERN)) {
      const text = match[0];
      const start = match.index;
      if (start > cursor) segments.push(content.slice(cursor, start));
      const isToken = text.toLowerCase().startsWith("cashu");
      const npub = isToken ? null : normalizeNpubIdentifier(text);
      const contact = npub ? getNpubMessageContactInfo(npub) : null;
      const token = isToken ? getCashuTokenMessageInfo(text) : null;
      if (contact)
        segments.push(
          <ContactPill key={`${start}-npub`} info={contact} size="sm" />,
        );
      else if (token) segments.push(tokenPill(token, `${start}-cashu`));
      else segments.push(text);
      cursor = start + text.length;
    }
    if (cursor < content.length) segments.push(content.slice(cursor));
  }
  return (
    <Row gap="$xs">
      {direction ? (
        <Icon
          name={direction === "out" ? "ArrowUpRight" : "ArrowDownRight"}
          size="sm"
          color="$colorMuted"
        />
      ) : null}
      <Text
        variant="caption"
        color="$colorMuted"
        numberOfLines={1}
        flexShrink={1}
      >
        {segments}
      </Text>
    </Row>
  );
}
