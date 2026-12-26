import {
  getMintInfoName,
  getMintProfile,
} from "@linky-fit/linky-core/lib/mintInfoHelpers";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import {
  useMintInfoByUrl,
  useRefreshMintInfo,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { isPublicMint } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { isTestMintUrl } from "@linky-fit/linky-core/utils/mint";
import {
  Pill,
  Pressable,
  Icon,
  ListRow,
  Notice,
  Row,
  Stack,
  Text,
  typography,
} from "@linky-fit/ui";
import { useEffect, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { useCopyText } from "../../contacts/clipboard";
import { MintIcon, MintIdentity, PublishedMintIcon } from "./MintParts";
import { MintRatings, MintSignals } from "./MintRatings";
import type { MintSignal } from "@linky-fit/linky-core/state/wallet/mintRatings";

function MintDescription({
  short,
  long,
}: {
  readonly short: string | null;
  readonly long: string | null;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [height, setHeight] = useState(0);
  const { fontScale } = useWindowDimensions();
  if (!short && !long) return null;
  const intro =
    short && long && !long.startsWith(short) && !short.startsWith(long)
      ? short
      : null;
  const body =
    long && (!short || !short.startsWith(long)) ? long : (short ?? "");
  const lineHeight = typography.lineHeight.label * fontScale;
  const previewLines = intro ? 4 : 3;
  const canExpand = Math.round(height / lineHeight) > previewLines;
  return (
    <Stack gap="$xxs">
      <Stack
        // Yoga measures the full text inside scroll overflow even when the preview is capped.
        overflow="scroll"
        $platform-web={{ overflow: "hidden" }}
        maxHeight={expanded ? undefined : previewLines * lineHeight}
      >
        <View
          onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
        >
          <Text
            variant="label"
            fontWeight="$regular"
            color="$colorMuted"
            $platform-web={{ wordBreak: "break-word", whiteSpace: "pre-wrap" }}
          >
            {intro ? intro + "\n" + body : body}
          </Text>
        </View>
      </Stack>
      {canExpand && (
        <Pressable
          alignSelf="flex-start"
          gap="$xs"
          minHeight="$controlSm"
          aria-expanded={expanded}
          onPress={() => setExpanded(!expanded)}
        >
          <Text variant="label" color="$accentText">
            {t(expanded ? "mintShowLess" : "mintShowMore")}
          </Text>
          <Icon
            name={expanded ? "ChevronUp" : "ChevronDown"}
            size="sm"
            color="$accentText"
          />
        </Pressable>
      )}
    </Stack>
  );
}

export function MintInformation({ mint }: { readonly mint: string }) {
  const { t } = useTranslation();
  const copy = useCopyText();
  const [showNuts, setShowNuts] = useState(false);
  const profile = getMintProfile(useMintInfoByUrl().get(mint)?.infoJson);
  const refresh = useRefreshMintInfo();
  const [loading, setLoading] = useState(!profile);
  const missing = !profile;
  useEffect(() => {
    if (!missing) return;
    void refresh(mint).finally(() => setLoading(false));
  }, [mint, missing, refresh]);

  if (!profile)
    return loading ? (
      <Text variant="caption" color="$colorMuted">
        {t("loading")}
      </Text>
    ) : (
      <ListRow
        title={t("mintInfoOffline")}
        value={t("mintRefresh")}
        chevron={false}
        onPress={() => {
          setLoading(true);
          void refresh(mint).finally(() => setLoading(false));
        }}
      />
    );

  const { message, description, longDescription, version, units, nuts } =
    profile;
  const contacts = profile.contacts
    .filter(({ info }) => !/^npub(?:\.\.\.|…)$/iu.test(info))
    .map(({ method, info }) => ({
      method: /^(twitter|x)$/i.test(method) ? "X" : method,
      info,
    }));
  return (
    <Stack gap="$md" testID="mint-published-info">
      {message && (
        <Notice
          title={t("mintMessage")}
          description={
            <Text $platform-web={{ wordBreak: "break-word" }}>{message}</Text>
          }
        />
      )}
      <MintDescription short={description} long={longDescription} />
      <Stack gap="$sm">
        <Row gap="$sm" flexWrap="wrap">
          {units.map((unit) => (
            <Pill
              key={unit}
              tone="neutral"
              label={unit}
              accessibilityLabel={t("mintCurrency") + " " + unit}
            />
          ))}
          {version && (
            <Pill
              tone="neutral"
              label={version.replace("/", " ")}
              accessibilityLabel={t("mintVersion") + " " + version}
            />
          )}
          {nuts.length > 0 && (
            <Pressable
              testID="mint-nuts"
              alignItems="center"
              minHeight="$controlSm"
              paddingHorizontal="$md"
              backgroundColor="$accentSoft"
              borderRadius="$pill"
              gap="$xs"
              aria-expanded={showNuts}
              aria-label={t("mintSupportedNuts") + " (" + nuts.length + ")"}
              onPress={() => setShowNuts(!showNuts)}
            >
              <Text variant="label" color="$accentText">
                {nuts.length} {nuts.length === 1 ? "NUT" : "NUTs"}
              </Text>
              <Icon
                name={showNuts ? "ChevronUp" : "ChevronDown"}
                size="sm"
                color="$accentText"
              />
            </Pressable>
          )}
        </Row>
        {showNuts && (
          <Text variant="caption" color="$colorMuted">
            {nuts.map((n) => String(n).padStart(2, "0")).join(" · ")}
          </Text>
        )}
      </Stack>
      {contacts.length > 0 && (
        <Stack gap="$none">
          {contacts.map(({ method, info }, index) => (
            <Pressable
              key={index}
              minHeight="$control"
              gap="$sm"
              aria-label={t("copy") + " · " + method + " · " + info}
              tooltip={t("copy") + " · " + info}
              onPress={() => void copy(info)}
            >
              {method.toLowerCase() === "nostr" ? (
                <Icon name="Nostr" size="sm" color="$colorMuted" />
              ) : (
                <Text
                  variant="label"
                  color="$colorMuted"
                  numberOfLines={1}
                  maxWidth="30%"
                >
                  {method.toLowerCase() === "email" ? "@" : method}
                </Text>
              )}
              <Text
                variant="label"
                fontWeight="$regular"
                flex={1}
                minWidth={0}
                numberOfLines={1}
                color="$colorSubtle"
              >
                {info}
              </Text>
              <Icon name="Copy" size="sm" color="$colorMuted" />
            </Pressable>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

export function MintInfoDisclosure({
  mint,
  preview,
  row,
}: {
  readonly mint: string;
  readonly preview?: "editing" | "selected";
  readonly row?: MintSignal | undefined;
}) {
  const [expanded, setExpanded] = useState(preview === "selected");
  const { allowTestMints } = useAllowTestMints();
  const info = useMintInfoByUrl().get(mint)?.infoJson;
  const name = getMintInfoName(info);
  const canInspect =
    !preview || (isTestMintUrl(mint) ? allowTestMints : isPublicMint(mint));
  const compact = preview && (!expanded || !canInspect);
  const url = (
    <Text
      variant={name ? "caption" : "label"}
      color={name ? "$colorMuted" : "$color"}
      $platform-web={{ wordBreak: "break-word" }}
    >
      {mint}
    </Text>
  );
  return (
    <Stack gap="$md">
      <ListRow
        testID="mint-review-details"
        leading={
          compact ? undefined : row && !info ? (
            <PublishedMintIcon mint={mint} />
          ) : (
            <MintIcon mint={mint} size="md" />
          )
        }
        title={
          compact ? (
            <MintIdentity mint={mint} listed={!!row} />
          ) : name ? (
            <Text
              variant="label"
              numberOfLines={expanded ? 0 : 1}
              $platform-web={{ wordBreak: "break-word" }}
            >
              {name}
            </Text>
          ) : (
            url
          )
        }
        description={
          compact ? <MintSignals row={row} /> : name ? url : undefined
        }
        expanded={canInspect ? expanded : undefined}
        chevron={false}
        trailing={
          canInspect ? (
            <Icon
              name={expanded ? "ChevronUp" : "ChevronDown"}
              size="sm"
              color="$colorMuted"
            />
          ) : undefined
        }
        onPress={canInspect ? () => setExpanded(!expanded) : undefined}
      />
      {expanded && canInspect && (
        <>
          <MintRatings mint={mint} />
          <MintInformation mint={mint} />
        </>
      )}
    </Stack>
  );
}
