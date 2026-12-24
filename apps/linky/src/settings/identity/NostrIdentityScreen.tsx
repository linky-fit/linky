import { useAtomValue, useLinkstrCommands } from "@linky-fit/linkstr-react";
import { getContactPublicProfile } from "@linky-fit/linky-core/lib/contactProfile";
import { deriveDefaultProfile } from "@linky-fit/linky-core/lib/derivedProfile";
import {
  getProfilePictureUrl,
  loadCachedProfile,
} from "@linky-fit/linky-core/lib/profileCache";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { fetchAndCacheProfile } from "@linky-fit/linky-core/react/useLinkstrProfileSync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import {
  formatShortLightningAddress,
  formatShortNpub,
  getBestNostrName,
} from "@linky-fit/linky-core/utils/formatting";
import { Avatar, Button, Card, Pill, Row, Stack, Text } from "@linky-fit/ui";
import * as Clipboard from "expo-clipboard";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useCopyText } from "../../contacts/clipboard";
import { AppScreen } from "../../navigation/AppScreen";
import { IdentityProfileChoiceSheet } from "./IdentityProfileChoiceSheet";
import { supportsAmber } from "../../platform/amber";
import { useIdentitySwitch } from "./useIdentitySwitch";

interface IdentityPreview {
  readonly lnAddress: string;
  readonly name: string;
  readonly npub: string;
  readonly pictureUrl: string | null;
}

/** Avatar, name, the lightning address and npub (each copies itself when tapped) and the identity's actions under them. */
function IdentityHeader({
  preview: { lnAddress, name, npub, pictureUrl },
  actions,
}: {
  readonly preview: IdentityPreview;
  readonly actions?: ReactNode;
}) {
  const copyText = useCopyText();
  const { t } = useTranslation();
  return (
    <Row gap="$md" alignItems="flex-start">
      <Avatar name={name} uri={pictureUrl ?? undefined} />
      <Stack flex={1} minWidth={0} gap="$xs" alignItems="flex-start">
        <Text variant="heading" numberOfLines={1}>
          {name}
        </Text>
        {lnAddress ? (
          <Button
            variant="ghost"
            size="sm"
            icon="Copy"
            maxWidth="100%"
            accessibilityLabel={t("lightningAddress")}
            onPress={() => void copyText(lnAddress)}
          >
            {formatShortLightningAddress(lnAddress)}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          icon="Copy"
          maxWidth="100%"
          accessibilityLabel={`${t("copy")} ${t("npub")}`}
          onPress={() => void copyText(npub)}
        >
          {formatShortNpub(npub)}
        </Button>
        {actions}
      </Stack>
    </Row>
  );
}

/**
 * An identity that is not in use: what relays hold for it, else what the
 * device cached, else the Linky defaults it would start with.
 */
const useIdentityPreview = (npub: string | null): IdentityPreview | null => {
  const { lang } = useTranslation();
  const { kv } = useAtomValue(platformAtom);
  const { fetchProfile } = useLinkstrCommands();
  const [fetched, setFetched] = useState<{
    readonly npub: string;
    readonly lnAddress: string;
    readonly name: string | null;
    readonly pictureUrl: string | null;
  } | null>(null);
  useEffect(() => {
    if (!npub) return;
    let cancelled = false;
    void fetchAndCacheProfile(kv, fetchProfile, npub).then((metadata) => {
      if (cancelled || !metadata) return;
      setFetched({
        npub,
        lnAddress: getContactPublicProfile(npub, metadata).lnAddress,
        name: getBestNostrName(metadata),
        pictureUrl: getProfilePictureUrl(metadata),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [fetchProfile, kv, npub]);
  return useMemo(() => {
    if (!npub) return null;
    const defaults = deriveDefaultProfile(npub, lang);
    const cached = loadCachedProfile(kv, npub)?.metadata;
    const known =
      fetched?.npub === npub
        ? fetched
        : cached
          ? {
              lnAddress: getContactPublicProfile(npub, cached).lnAddress,
              name: getBestNostrName(cached),
              pictureUrl: getProfilePictureUrl(cached),
            }
          : null;
    return {
      lnAddress: known?.lnAddress || defaults.lnAddress,
      name: known?.name ?? defaults.name,
      npub,
      pictureUrl: known?.pictureUrl ?? defaults.pictureUrl,
    };
  }, [fetched, kv, lang, npub]);
};

/** The identity in use and the other one, with switching between them; keys show only as short npubs. */
export function NostrIdentityScreen() {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const npub = useAtomValue(currentNpubAtom) ?? "";
  const profile = useEffectiveProfile();
  const identity = useIdentitySwitch();
  const amber = identity.signer !== null;
  const isCustom = identity.source === "custom";
  const nsecAction = useArmedAction(t("sensitiveActionArmedHint"));
  const derivedAction = useArmedAction(t("defaultIdentityArmedHint"));
  const removeAction = useArmedAction(t("deleteArmedHint"));
  const other = isCustom ? identity.derived : identity.attached;
  const otherPreview = useIdentityPreview(amber ? null : (other?.npub ?? null));
  const copyNsec = async () => {
    if (!identity.currentNsec) return;
    const copied = await Clipboard.setStringAsync(identity.currentNsec).catch(
      () => false,
    );
    pushToast(t(copied ? "nostrKeysCopied" : "copyFailed"));
  };
  return (
    <AppScreen route={{ kind: "settingsNostrIdentity" }}>
      <Stack gap="$lg">
        <Text color="$colorSubtle">
          {t(
            amber
              ? "amberActive"
              : isCustom
                ? "nostrIdentityUsingCustom"
                : "nostrIdentityUsingDerived",
          )}
        </Text>
        <Card
          gap="$md"
          padding="$md"
          backgroundColor="$accentSoft"
          testID="nostr-identity-current"
        >
          <Row gap="$sm" alignItems="center">
            <Text variant="label" color="$colorMuted" flex={1}>
              {t(
                amber
                  ? "amberTitle"
                  : isCustom
                    ? "nostrIdentityCustomTitle"
                    : "nostrIdentityDerivedTitle",
              )}
            </Text>
            <Pill size="sm" tone="accent" label={t("nostrIdentityInUse")} />
          </Row>
          <IdentityHeader
            preview={{
              lnAddress: profile.effectiveMyLightningAddress ?? "",
              name: profile.effectiveProfileName || formatShortNpub(npub),
              npub,
              pictureUrl: profile.effectiveProfilePicture,
            }}
            actions={
              amber ? null : (
                <Button
                  size="sm"
                  variant={nsecAction.armed ? "danger" : "ghost"}
                  icon="KeyRound"
                  testID="copy-nostr-keys"
                  disabled={!identity.currentNsec}
                  onPress={() => nsecAction.confirm(() => void copyNsec())}
                >
                  {t("copyNsec")}
                </Button>
              )
            }
          />
        </Card>

        {supportsAmber || amber ? (
          <Card gap="$md" padding="$md">
            <Text variant="caption" color="$colorMuted">
              {t("amberLimitations")}
            </Text>
            <Text variant="caption" color="$colorMuted">
              {t("amberPermissions")}
            </Text>
            <Button
              variant="secondary"
              disabled={identity.busy || !identity.hasSeed}
              onPress={() => void identity.changeAmber(false)}
            >
              {t(amber ? "amberReconnect" : "amberConnect")}
            </Button>
            {amber ? (
              <Button
                variant="ghost"
                disabled={identity.busy}
                onPress={() => void identity.changeAmber(true)}
              >
                {t("amberDisconnect")}
              </Button>
            ) : null}
          </Card>
        ) : null}
        {amber ? null : (
          <Card gap="$md" padding="$md" testID="nostr-identity-other">
            <Text variant="label" color="$colorMuted">
              {t(
                isCustom
                  ? "nostrIdentityDerivedTitle"
                  : "nostrIdentityCustomTitle",
              )}
            </Text>
            {isCustom && otherPreview ? (
              <IdentityHeader
                preview={otherPreview}
                actions={
                  <Button
                    size="sm"
                    variant={derivedAction.armed ? "danger" : "secondary"}
                    icon="Repeat"
                    testID="switch-to-derived-identity"
                    disabled={
                      identity.busy ||
                      identity.derived === null ||
                      identity.derived.nsec === identity.currentNsec
                    }
                    onPress={() =>
                      derivedAction.confirm(
                        () => void identity.switchToDerived(),
                      )
                    }
                  >
                    {t("switchToDefaultIdentity")}
                  </Button>
                }
              />
            ) : otherPreview ? (
              <IdentityHeader
                preview={otherPreview}
                actions={
                  <Row gap="$sm" flexWrap="wrap">
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="Repeat"
                      testID="switch-to-attached-identity"
                      disabled={identity.busy}
                      onPress={() => void identity.switchToAttached()}
                    >
                      {t("nostrIdentitySwitchTo")}
                    </Button>
                    <Button
                      size="sm"
                      variant={removeAction.armed ? "danger" : "ghost"}
                      icon="Trash2"
                      testID="remove-attached-identity"
                      onPress={() =>
                        removeAction.confirm(
                          () => void identity.removeAttached(),
                        )
                      }
                    >
                      {t("nostrIdentityRemove")}
                    </Button>
                  </Row>
                }
              />
            ) : (
              <>
                <Text variant="caption" color="$colorMuted">
                  {t("nostrIdentityCustomHint")}
                </Text>
                <Button
                  variant="secondary"
                  icon="ClipboardPaste"
                  testID="paste-nostr-keys"
                  disabled={
                    identity.busy || !identity.currentNsec || !identity.hasSeed
                  }
                  onPress={() => void identity.pasteCustomIdentity()}
                >
                  {t("pasteCustomNostrKeys")}
                </Button>
              </>
            )}
          </Card>
        )}
        {identity.pending ? (
          <IdentityProfileChoiceSheet
            pending={identity.pending}
            onAnswer={identity.answerPendingSwitch}
          />
        ) : null}
      </Stack>
    </AppScreen>
  );
}
