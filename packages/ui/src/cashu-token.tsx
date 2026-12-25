import { Pressable } from "./controls";
import { Avatar, Pill, type PillProps } from "./display";
import { Row, Stack, Text } from "./layout";

/** The picture a token shows for its mint: its icon, or its host once the icon failed to load. */
export interface CashuTokenMintIcon {
  readonly url: string | null;
  readonly host: string | null;
  /** Every icon candidate failed to load. */
  readonly failed: boolean;
}

export interface CashuTokenProps extends Pick<
  PillProps,
  "label" | "hint" | "tone" | "size" | "onPress" | "accessibilityLabel"
> {
  mintIcon: CashuTokenMintIcon;
  onMintIconError?: ((url: string) => void) | undefined;
}

const fallbackLetterOf = (host: string): string =>
  (host.match(/[a-z]/i)?.[0] ?? "?").toUpperCase();

/** A token inside a message: its amount, with the mint's icon or host. */
export function CashuTokenPill({
  mintIcon,
  onMintIconError,
  ...pill
}: CashuTokenProps) {
  const host = mintIcon.host;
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
}: CashuTokenProps) {
  const host = mintIcon.host;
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
