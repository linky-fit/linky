import { deriveDefaultProfile } from "@linky-fit/linky-core/lib/contacts";
import * as LWal from "@linky-fit/linky-core/lib/wallet";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/misc";
import * as U from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import type { ReactNode } from "react";

export interface NpubMessageContactInfo {
  displayName: string;
  isSaved: boolean;
  npub: string;
  pictureUrl: string | null;
}
export type GetMintIcon = (mint: string | null | undefined) => U.MintIcon;
export type GetTokenInfo = (text: string) => LWal.CashuTokenMessageInfo | null;
export type GetContactInfo = (npub: string) => NpubMessageContactInfo | null;
type CashuPillProps = Pick<
  UI.PillProps,
  "label" | "hint" | "tone" | "size" | "onPress" | "accessibilityLabel"
> & {
  mintIcon: U.MintIcon;
  onMintIconError?: ((url: string) => void) | undefined;
};

const MintAvatar = (p: {
  mintIcon: U.MintIcon;
  name: string;
  onError?: ((url: string) => void) | undefined;
}) =>
  p.mintIcon.url ? (
    <UI.Avatar
      name={p.mintIcon.host ?? p.name}
      uri={p.mintIcon.url}
      size="xs"
      fallback={
        p.mintIcon.host ? U.fallbackLetterOf(p.mintIcon.host) : undefined
      }
      onError={p.onError}
    />
  ) : null;

export function CashuTokenPill({
  mintIcon,
  onMintIconError,
  ...pill
}: CashuPillProps) {
  const host = mintIcon.host ?? null;
  return (
    <UI.Pill
      testID="cashu-token-pill"
      {...pill}
      leading={
        <>
          <MintAvatar
            mintIcon={mintIcon}
            name={pill.label}
            onError={onMintIconError}
          />
          {(mintIcon.failed || !mintIcon.url) && host ? (
            <UI.Text variant="caption" color="$colorMuted">
              {host}
            </UI.Text>
          ) : null}
        </>
      }
    />
  );
}

export function CashuTokenAmount(p: CashuPillProps) {
  const host = p.mintIcon.host ?? null;
  // Without a unit to switch to there is nothing to press, and a disabled button would fade.
  const Frame = p.onPress ? UI.Pressable : UI.Stack;
  return (
    <Frame
      testID="cashu-token-pill"
      aria-label={p.accessibilityLabel}
      onPress={p.onPress}
      flexDirection="column"
      alignItems="flex-start"
      gap="$xxs"
    >
      <UI.Text
        variant="heading"
        color={p.tone === "danger" ? "$dangerText" : "$colorStrong"}
        fontVariant={["tabular-nums"]}
      >
        {p.label}
      </UI.Text>
      {(host || p.hint) && (
        <UI.Row gap="$xs">
          {!p.mintIcon.failed && (
            <MintAvatar
              mintIcon={p.mintIcon}
              name={p.label}
              onError={p.onMintIconError}
            />
          )}
          <UI.Text variant="caption" color="$colorMuted" numberOfLines={1}>
            {[host, p.hint].filter(Boolean).join(" · ")}
          </UI.Text>
        </UI.Row>
      )}
    </Frame>
  );
}

export function ContactPill(p: {
  readonly info: NpubMessageContactInfo;
  readonly onOpen?: ((npub: string) => void) | undefined;
  readonly showAdd?: boolean;
  readonly size?: "sm" | "md";
}) {
  const { info, onOpen, showAdd = false, size = "md" } = p;
  return (
    <UI.Pill
      label={info.displayName}
      size={size}
      accessibilityLabel={info.displayName}
      onPress={onOpen ? () => onOpen(info.npub) : undefined}
      leading={
        <UI.Row gap="$xxs">
          {showAdd && <UI.Icon name="Plus" size="sm" color="$accentText" />}
          <UI.Avatar
            name={deriveDefaultProfile(info.npub).name}
            uri={info.pictureUrl ?? undefined}
            size="xs"
          />
        </UI.Row>
      }
    />
  );
}

const ENTITY_RE =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?|cashu[0-9A-Za-z_-]+={0,2}/gi;

export function MessageEntityPreview(p: {
  readonly content: string;
  readonly direction: "in" | "out" | null;
  readonly getCashuTokenMessageInfo: GetTokenInfo;
  readonly getMintIconUrl: GetMintIcon;
  readonly getNpubMessageContactInfo: GetContactInfo;
}) {
  const { formatDisplayedAmountText: fmt } = useDisplayAmounts();
  const pill = (info: LWal.CashuTokenMessageInfo, key: string) => (
    <CashuTokenPill
      size="sm"
      key={key}
      mintIcon={p.getMintIconUrl(info.mintUrl)}
      label={fmt(info.amount ?? 0)}
      tone={!info.isValid || info.isHiddenTestMint ? "neutral" : "accent"}
    />
  );
  const standalone = LWal.isStandaloneCashuTokenMessage(p.content)
    ? p.getCashuTokenMessageInfo(p.content)
    : null;
  const segs: ReactNode[] = [];
  if (standalone) segs.push(pill(standalone, "standalone-cashu"));
  else {
    let cur = 0;
    for (const m of p.content.matchAll(ENTITY_RE)) {
      const txt = m[0];
      if (m.index > cur) segs.push(p.content.slice(cur, m.index));
      const isTok = txt.toLowerCase().startsWith("cashu");
      const npub = isTok ? null : U.normalizeNpubIdentifier(txt);
      const contact = npub ? p.getNpubMessageContactInfo(npub) : null;
      const token = isTok ? p.getCashuTokenMessageInfo(txt) : null;
      segs.push(
        contact ? (
          <ContactPill key={`${m.index}-npub`} info={contact} size="sm" />
        ) : token ? (
          pill(token, `${m.index}-cashu`)
        ) : (
          txt
        ),
      );
      cur = m.index + txt.length;
    }
    if (cur < p.content.length) segs.push(p.content.slice(cur));
  }
  return (
    <UI.Row gap="$xs">
      {p.direction && (
        <UI.Icon
          name={p.direction === "out" ? "ArrowUpRight" : "ArrowDownRight"}
          size="sm"
          color="$colorMuted"
        />
      )}
      <UI.Text
        variant="caption"
        color="$colorMuted"
        numberOfLines={1}
        flexShrink={1}
      >
        {segs}
      </UI.Text>
    </UI.Row>
  );
}
