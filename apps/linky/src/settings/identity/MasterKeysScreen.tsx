import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactsOnboardingHasBackedUpKeysAtom } from "@linky-fit/linky-core/state/contacts/onboarding";
import {
  currentNpubAtom,
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import {
  Button,
  EmptyState,
  Row,
  Stack,
  Text,
  useTourTarget,
} from "@linky-fit/ui";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { AppScreen } from "../../navigation/AppScreen";
import { triggerPasswordManagerSeedSave } from "../../platform/seedPasswordSave";

/**
 * The recovery seed, masked until the user shows it; copying it or handing
 * it to the password manager happens only on the user's press. It is read
 * from the session, never from a route.
 */
export function MasterKeysScreen() {
  const copyTarget = useTourTarget("copy-seed");
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const seed = (
    sessionSecrets(useAtomValue(sessionAtom))?.slip39Seed ?? ""
  ).trim();
  const currentNpub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName } = useEffectiveProfile();
  const setBackedUp = useAtomSet(contactsOnboardingHasBackedUpKeysAtom);
  const [visible, setVisible] = useState(false);
  const words = seed.split(/\s+/).filter((word) => word.length > 0);
  const hasSeed = words.length > 0;

  const copySeed = async () => {
    if (!hasSeed) {
      pushToast(t("seedMissing"));
      return;
    }
    if (!(await Clipboard.setStringAsync(seed).catch(() => false))) {
      pushToast(t("copyFailed"));
      return;
    }
    setBackedUp(true);
    pushToast(t("seedCopied"));
  };

  const saveSeed = async () => {
    if (!hasSeed) {
      pushToast(t("seedMissing"));
      return;
    }
    const result = await triggerPasswordManagerSeedSave({
      displayName: effectiveProfileName ?? currentNpub ?? "",
      password: seed,
    });
    pushToast(
      t(
        result === "saved"
          ? "onboardingBackupSaveRequested"
          : result === "unsupported"
            ? "onboardingBackupSaveUnavailable"
            : "onboardingBackupSaveFailed",
      ),
    );
  };

  return (
    <AppScreen route={{ kind: "settingsMasterKeys" }}>
      <Stack gap="$lg">
        {hasSeed ? (
          <Row
            flexWrap="wrap"
            rowGap="$xs"
            columnGap="$lg"
            padding="$lg"
            borderRadius="$card"
            backgroundColor="$surface"
            testID="seed-words"
          >
            {words.map((word, index) => (
              <Row
                key={index}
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
                  {index + 1}
                </Text>
                <Text
                  mono
                  variant="label"
                  color={visible ? "$colorStrong" : "$colorMuted"}
                >
                  {visible ? word : "****"}
                </Text>
              </Row>
            ))}
          </Row>
        ) : (
          <EmptyState title={t("seedMissing")} />
        )}
        <Stack gap="$sm">
          <Button
            icon="ShieldCheck"
            testID="seed-save"
            disabled={!hasSeed}
            onPress={() => void saveSeed()}
          >
            {t("onboardingBackupSave")}
          </Button>
          <Row gap="$sm">
            <Button
              flex={1}
              variant="secondary"
              icon={visible ? "EyeOff" : "Eye"}
              testID="seed-toggle"
              disabled={!hasSeed}
              onPress={() => setVisible((current) => !current)}
            >
              {visible ? t("masterKeysHide") : t("masterKeysShow")}
            </Button>
            <Button
              flex={1}
              variant="secondary"
              icon="Copy"
              testID="seed-copy"
              ref={copyTarget}
              disabled={!hasSeed}
              onPress={() => void copySeed()}
            >
              {t("copy")}
            </Button>
          </Row>
        </Stack>
      </Stack>
    </AppScreen>
  );
}
