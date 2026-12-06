import {
  claimRefusalText,
  useOwnAddressClaimGiveUp,
  useOwnAddressClaimStore,
} from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, Dialog, Stack, Text } from "@linky-fit/ui";
import type { PendingOwnAddressClaim } from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import { useState } from "react";

/** Where the identity's pending address claim stands, and giving it up once nothing else would end it. */
export function OwnAddressClaimNote() {
  const { t } = useTranslation();
  const { claim } = useOwnAddressClaimStore();
  const { available, giveUp } = useOwnAddressClaimGiveUp();
  // The claim the user is asked about; another one may replace it while the dialog is open.
  const [confirming, setConfirming] = useState<PendingOwnAddressClaim | null>(
    null,
  );
  if (claim === null) return null;
  const status =
    claim.phase === "named"
      ? t("claimOwnLightningAddressProfilePending")
      : claim.refusal === undefined
        ? t("claimOwnLightningAddressUnpaid")
        : claimRefusalText(t, claim.refusal);
  return (
    <Stack gap="$xs" alignItems="flex-start">
      <Text
        variant="caption"
        color="$colorMuted"
        testID="profile-own-ln-address-pending"
      >
        {`${claim.lightningAddress}: ${status}`}
      </Text>
      {available ? (
        <Button
          variant="secondary"
          size="sm"
          testID="profile-own-ln-address-give-up"
          onPress={() => setConfirming(claim)}
        >
          {t("claimOwnLightningAddressGiveUp")}
        </Button>
      ) : null}
      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        title={claim.lightningAddress}
        description={t("claimOwnLightningAddressGiveUpBody")}
        actions={
          <>
            <Button
              variant="danger"
              testID="profile-own-ln-address-give-up-confirm"
              onPress={() => {
                if (confirming !== null) void giveUp(confirming);
                setConfirming(null);
              }}
            >
              {t("claimOwnLightningAddressGiveUp")}
            </Button>
            <Button variant="secondary" onPress={() => setConfirming(null)}>
              {t("back")}
            </Button>
          </>
        }
      />
    </Stack>
  );
}
