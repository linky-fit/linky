import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { contactsOnboardingHasBackedUpKeysAtom } from "@linky-fit/linky-core/state/contacts/onboarding";
import * as Session from "@linky-fit/linky-core/state/session/session";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { triggerPasswordManagerSeedSave } from "../../platform/seedPasswordSave";
import * as S from "../shared";

const { Button, EmptyState, Row, Stack, Text, useTourTarget } = S.UI;
const { useAtomSet, useAtomValue } = S.LReact;

export function MasterKeysScreen() {
  const ref = useTourTarget("copy-seed");
  const { t } = S.useTranslation();
  const toast = S.usePushToast();
  const seed = (
    Session.sessionSecrets(useAtomValue(Session.sessionAtom))?.slip39Seed ?? ""
  ).trim();
  const npub = useAtomValue(Session.currentNpubAtom);
  const { effectiveProfileName } = useEffectiveProfile();
  const setBackedUp = useAtomSet(contactsOnboardingHasBackedUpKeysAtom);
  const [vis, setVis] = useState(false);
  const words = seed.split(/\s+/).filter(Boolean);
  const ok = words.length > 0;

  const copySeed = async () => {
    if (!ok) return toast(t("seedMissing"));
    if (!(await Clipboard.setStringAsync(seed).catch(() => false)))
      return toast(t("copyFailed"));
    setBackedUp(true);
    toast(t("seedCopied"));
  };
  const saveSeed = async () => {
    if (!ok) return toast(t("seedMissing"));
    const r = await triggerPasswordManagerSeedSave({
      displayName: effectiveProfileName ?? npub ?? "",
      password: seed,
    });
    toast(
      t(
        r === "saved"
          ? "onboardingBackupSaveRequested"
          : r === "unsupported"
            ? "onboardingBackupSaveUnavailable"
            : "onboardingBackupSaveFailed",
      ),
    );
  };
  const grid = ok ? (
    <Row
      flexWrap="wrap"
      rowGap="$xs"
      columnGap="$lg"
      padding="$lg"
      borderRadius="$card"
      backgroundColor="$surface"
      testID="seed-words"
    >
      {words.map((w, i) => (
        <Row
          key={i}
          flexBasis="40%"
          flexGrow={1}
          paddingVertical="$xs"
          gap="$sm"
        >
          <Text
            variant="caption"
            color="$colorMuted"
            minWidth="$iconLg"
            textAlign="right"
          >
            {i + 1}
          </Text>
          <Text
            mono
            variant="label"
            color={vis ? "$colorStrong" : "$colorMuted"}
          >
            {vis ? w : "****"}
          </Text>
        </Row>
      ))}
    </Row>
  ) : (
    <EmptyState title={t("seedMissing")} />
  );
  return (
    <S.AppScreen route={{ kind: "settingsMasterKeys" }}>
      <Stack gap="$lg">
        {grid}
        <Stack gap="$sm">
          <Button
            icon="ShieldCheck"
            testID="seed-save"
            disabled={!ok}
            onPress={() => void saveSeed()}
          >
            {t("onboardingBackupSave")}
          </Button>
          <Row gap="$sm">
            <Button
              flex={1}
              variant="secondary"
              icon={vis ? "EyeOff" : "Eye"}
              testID="seed-toggle"
              disabled={!ok}
              onPress={() => setVis((v) => !v)}
            >
              {t(vis ? "masterKeysHide" : "masterKeysShow")}
            </Button>
            <Button
              flex={1}
              variant="secondary"
              icon="Copy"
              testID="seed-copy"
              ref={ref}
              disabled={!ok}
              onPress={() => void copySeed()}
            >
              {t("copy")}
            </Button>
          </Row>
        </Stack>
      </Stack>
    </S.AppScreen>
  );
}
