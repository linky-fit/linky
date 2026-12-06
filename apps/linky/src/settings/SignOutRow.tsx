import { RegistryContext, useAtomSet } from "@linky-fit/linkstr-react";
import { useOwnAddressClaimStore } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import { ownAddressClaimNudgeAtom } from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { Button, Dialog, ListRow, Spinner } from "@linky-fit/ui";
import { useContext, useState } from "react";
import { signOut } from "../signOut";

/** Logs out after the user confirms that their keys are backed up. */
export function SignOutRow({
  evoluConnected,
  onBackUpKeys,
}: {
  /** An unsynced device loses changes and funds that never reached a server. */
  readonly evoluConnected: boolean;
  /** Opens the recovery seed; null when there is none to show. */
  readonly onBackUpKeys: (() => void) | null;
}) {
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const registry = useContext(RegistryContext);
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // A paid address claim lives only on this device until the profile names it.
  const pendingClaim = useOwnAddressClaimStore().claim;
  const nudgeClaim = useAtomSet(ownAddressClaimNudgeAtom);
  return (
    <>
      <ListRow
        icon="LogOut"
        title={t("logout")}
        testID="logout"
        trailing={signingOut ? <Spinner /> : null}
        disabled={signingOut}
        onPress={() => setConfirming(true)}
      />
      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("logoutConfirmTitle")}
        description={
          pendingClaim === null
            ? t(
                evoluConnected
                  ? "logoutConfirmBody"
                  : "logoutConfirmUnsyncedBody",
              )
            : t("logoutPendingAddressClaim").replace(
                "{address}",
                pendingClaim.lightningAddress,
              )
        }
        actions={
          <>
            <Button
              variant="danger"
              icon="LogOut"
              testID="logout-confirm"
              onPress={() => {
                setConfirming(false);
                setSigningOut(true);
                signOut(registry).catch((cause: unknown) => {
                  setSigningOut(false);
                  pushToast(
                    `${t("errorPrefix")}: ${getUnknownErrorMessage(cause, "unknown")}`,
                  );
                });
              }}
            >
              {t("logoutConfirmBackedUp")}
            </Button>
            {pendingClaim === null ? null : (
              <Button
                variant="secondary"
                icon="RefreshCcw"
                testID="logout-retry-address-claim"
                onPress={() => nudgeClaim((count) => count + 1)}
              >
                {t("profileReadRetry")}
              </Button>
            )}
            {onBackUpKeys ? (
              <Button
                variant="secondary"
                icon="ShieldCheck"
                onPress={() => {
                  setConfirming(false);
                  onBackUpKeys();
                }}
              >
                {t("logoutConfirmBackUpFirst")}
              </Button>
            ) : null}
            <Button variant="secondary" onPress={() => setConfirming(false)}>
              {t("back")}
            </Button>
          </>
        }
      />
    </>
  );
}
